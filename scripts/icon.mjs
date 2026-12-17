// Turns build/logo.png into build/icon.icns. Run it after changing the logo: npm run icon
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow, nativeImage } from 'electron';

// Where the rounded square sits in the logo. Around it the file is solid black, not transparent.
const ART = { x: 12, y: 18, size: 1223 };
// Cuts off the dark fringe where the square fades into the black.
const TRIM = 5;
// Apple's template: an 824 px rounded square in the middle of 1024 px.
const SHAPE = { x: 100, size: 824, radius: 186 };

const temp = mkdtempSync(join(tmpdir(), 'goblin-icon-'));
app.setPath('userData', join(temp, 'data'));
// Electron only gets ready once this file has finished loading, so don't wait for it at the top level.
app.whenReady().then(draw).catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => app.quit());

async function draw() {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('data:text/html,');
  const logo = `data:image/png;base64,${readFileSync('build/logo.png').toString('base64')}`;
  const png = await window.webContents.executeJavaScript(`(async () => {
    const image = new Image();
    image.src = ${JSON.stringify(logo)};
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 });
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.beginPath();
    ctx.roundRect(${SHAPE.x}, ${SHAPE.x}, ${SHAPE.size}, ${SHAPE.size}, ${SHAPE.radius});
    ctx.clip();
    ctx.drawImage(image, ${ART.x + TRIM}, ${ART.y + TRIM}, ${ART.size - TRIM * 2}, ${ART.size - TRIM * 2}, ${SHAPE.x}, ${SHAPE.x}, ${SHAPE.size}, ${SHAPE.size});
    return canvas.toDataURL();
  })()`);
  const icon = nativeImage.createFromDataURL(png);
  const set = join(temp, 'icon.iconset');
  mkdirSync(set);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      writeFileSync(join(set, name), icon.resize({ width: size * scale, quality: 'best' }).toPNG());
    }
  }
  execFileSync('iconutil', ['-c', 'icns', '-o', 'build/icon.icns', set]);
  rmSync(set, { recursive: true });
}
