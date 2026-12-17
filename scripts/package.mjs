// Builds "Stash Goblin.app" into dist/. Run it with: npm run package
// If that copy is open, build the new one somewhere else: npm run package -- dist/new
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { packager } from '@electron/packager';

const why = 'Stash Goblin shows the assets in the folders you add to your library.';
const [folder] = await packager({
  dir: '.',
  out: process.argv[2] ?? 'dist',
  overwrite: true,
  platform: 'darwin',
  arch: process.arch,
  icon: 'build/icon.icns',
  appBundleId: 'local.stash-goblin',
  appCategoryType: 'public.app-category.developer-tools',
  // Everything the app needs is already bundled into out/.
  ignore: (path) => path !== '' && !/^\/(package\.json|out)(\/|$)/.test(path),
  extendInfo: {
    NSDocumentsFolderUsageDescription: why,
    NSDownloadsFolderUsageDescription: why,
    NSDesktopFolderUsageDescription: why,
    NSRemovableVolumesUsageDescription: why,
  },
});
const app = join(folder, 'Stash Goblin.app');
// Apple Silicon refuses to run unsigned code. This signature is only good on this Mac.
execFileSync('codesign', ['--force', '--deep', '--sign', '-', app]);
execFileSync('codesign', ['--verify', '--deep', app]);
console.log(`Built ${app}`);
