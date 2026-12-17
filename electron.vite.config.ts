import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {},
  // A sandboxed preload script has to be CommonJS.
  preload: {
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } },
  },
  renderer: {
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
