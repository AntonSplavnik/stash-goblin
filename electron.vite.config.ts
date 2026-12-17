import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/** Files that real exporters write but three's FBX loader crashes on, and what to do instead. */
const FBX_FIXES: [find: string, replace: string][] = [
  // Unreal adds float curves that don't drive a bone to every animation. Skip them.
  [
    'const animationCurveID = relationships.parents[ 0 ].ID;',
    '$& if ( ! curveNodesMap.has( animationCurveID ) ) continue;',
  ],
  // Rokoko's face captures promise indexed UVs but leave out the index. Load them without UVs.
  [
    'if ( geoNode.LayerElementUV[ i ].UV ) {',
    "if ( geoNode.LayerElementUV[ i ].UV && ( geoNode.LayerElementUV[ i ].UVIndex || geoNode.LayerElementUV[ i ].ReferenceInformationType !== 'IndexToDirect' ) ) {",
  ],
  // They also leave the face shapes unnamed where the animation looks, so take the name from the shape itself.
  [
    'morphName: fbxTree.Objects.Deformer[ deformerID ].attrName,',
    'morphName: fbxTree.Objects.Deformer[ deformerID ].attrName || connections.get( deformerID ).children.map( ( c ) => fbxTree.Objects.Geometry[ c.ID ]?.attrName ).find( Boolean ),',
  ],
];

function fixFbxLoader(): Plugin {
  return {
    name: 'fix-fbx-loader',
    transform(code, id) {
      if (!id.split('?')[0].endsWith('/FBXLoader.js')) return;
      for (const [find, replace] of FBX_FIXES) {
        if (code.split(find).length !== 2) this.error(`FBXLoader has changed. Check whether it still needs this fix: ${find}`);
        code = code.replace(find, replace);
      }
      return { code, map: null };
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
    plugins: [fixFbxLoader()],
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
