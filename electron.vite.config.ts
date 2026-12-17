import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/**
 * three's FBX loader crashes on curves that don't drive a bone, such as the extra float
 * curves Unreal adds to every animation it exports. This makes it skip them.
 */
function skipUnknownFbxCurves(): Plugin {
  const line = /const animationCurveID = relationships\.parents\[ 0 \]\.ID;/;
  return {
    name: 'skip-unknown-fbx-curves',
    transform(code, id) {
      if (!id.split('?')[0].endsWith('/FBXLoader.js')) return;
      if (!line.test(code)) this.error('FBXLoader has changed. Check whether it still needs this patch.');
      return { code: code.replace(line, '$& if ( ! curveNodesMap.has( animationCurveID ) ) continue;'), map: null };
    },
  };
}

export default defineConfig({
  main: {},
  // A sandboxed preload script has to be CommonJS.
  preload: {
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } },
  },
  renderer: {
    plugins: [skipUnknownFbxCurves()],
    optimizeDeps: { exclude: ['three'] },
    build: {
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/renderer/index.html'),
          thumb: resolve(import.meta.dirname, 'src/renderer/thumb.html'),
        },
      },
    },
  },
});
