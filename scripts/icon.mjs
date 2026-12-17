// Turns build/icon.svg into build/icon.icns. Run it after changing the drawing: npm run icon
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BrowserWindow, nativeImage } from 'electron';

app.setPath('userData', mkdtempSync(join(tmpdir(), 'goblin-icon-')));
// Electron only gets ready once this file has finished loading, so don't wait for it at the top level.
app.whenReady().then(draw);

async function draw() {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('data:text/html,');
  const svg = readFileSync('build/icon.svg', 'utf8');
  const png = await window.webContents.executeJavaScript(`new Promise((done, fail) => {
    const image = new Image(1024, 1024);
    image.onerror = fail;
    image.onload = () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 });
      canvas.getContext('2d').drawImage(image, 0, 0, 1024, 1024);
      done(canvas.toDataURL());
    };
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(${JSON.stringify(svg)});
  })`);
  const image = nativeImage.createFromDataURL(png);
  const set = join(mkdtempSync(join(tmpdir(), 'goblin-')), 'icon.iconset');
  execFileSync('mkdir', ['-p', set]);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
      writeFileSync(join(set, name), image.resize({ width: size * scale, quality: 'best' }).toPNG());
    }
  }
  execFileSync('iconutil', ['-c', 'icns', '-o', 'build/icon.icns', set]);
  rmSync(set, { recursive: true });
  app.quit();
}
