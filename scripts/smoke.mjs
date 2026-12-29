// Opens the app on real folders with a throwaway library, previews one asset of each
// type and saves screenshots. Usage: npm run smoke -- <folder> [<folder>…]
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
import electron from 'electron';

const folders = process.argv.slice(2).map((f) => resolve(f));
if (!folders.length) {
  console.error('Usage: npm run smoke -- <folder> [<folder>…]');
  process.exit(2);
}
const data = await mkdtemp(join(tmpdir(), 'stash-goblin-smoke-'));
const shots = process.env.SMOKE_SHOTS ?? data;
const app = await _electron.launch({
  executablePath: electron,
  args: ['.', '--mute-audio'],
  env: { ...process.env, STASH_GOBLIN_DATA: data, STASH_GOBLIN_ROOTS: folders.join(':') },
});
const problems = [];
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.locator('.card').first().waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector('.scanning'), null, { timeout: 300_000 });
  for (const kind of ['model', 'animation', 'texture', 'audio', 'video']) {
    const row = page.locator(`nav .row[data-kind=${kind}]`);
    const count = await row.locator('.count').textContent();
    await row.click();
    if (count === '0') {
      console.log(`${kind}: none in these folders`);
      continue;
    }
    // Some packs hold empty files. Those have nothing to preview, so pick one with a thumbnail (sounds show theirs as a .wave).
    const card = page.locator('.card:has(img, .wave)').first();
    await card.waitFor({ timeout: 30_000 });
    await card.click();
    await page.locator('#viewer .details dd').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    // Some videos have to be converted before they play.
    await page.locator('.message.busy').waitFor({ state: 'hidden', timeout: 30_000 });
    const message = await page.locator('.message').textContent();
    if (message) problems.push(`${kind}: ${message}`);
    const details = await page.locator('#viewer .details > div').allInnerTexts();
    console.log(`${kind}: ${count} found, showing ${await page.locator('#viewer h1').textContent()} (${details.map((d) => d.replace('\n', ' ')).join(', ')})`);
    await page.screenshot({ path: join(shots, `smoke-${kind}.png`) });
    if (kind === 'audio' || kind === 'video') continue;
    if (kind === 'animation') await page.keyboard.press('Space');
    const screen = page.locator('.screen');
    await page.waitForTimeout(300);
    const before = await screen.screenshot();
    await screen.hover();
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(500);
    if (before.equals(await screen.screenshot())) problems.push(`${kind}: scrolling doesn't zoom`);
  }
} finally {
  await app.close();
  if (shots !== data) await rm(data, { recursive: true, force: true });
}
console.log(problems.length ? `Problems:\n${problems.join('\n')}` : `No problems. Screenshots are in ${shots}`);
process.exit(problems.length ? 1 : 0);
