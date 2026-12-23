# Stash Goblin

A local browser for game assets. Point it at any folders on your Mac and look through the models,
animations, textures and sounds inside, with a large interactive preview on the right. It only reads your
files: the index and thumbnails live in `~/Library/Application Support/Stash Goblin`.

## Run it

```sh
npm install
npx install-electron   # once, downloads Electron itself
npm run dev            # development, reloads as you edit
npm run package        # builds dist/Stash Goblin-darwin-arm64/Stash Goblin.app
```

## What it opens

| Type | Formats |
|---|---|
| Models and animations | FBX, GLB, glTF, VRM, OBJ, DAE, STL, PLY, 3DS, 3MF, USDZ, BVH |
| Textures | PNG, JPG, WebP, GIF, BMP, SVG, AVIF, ICO, TGA, TIFF, PSD, EXR, HDR, DDS, KTX2, HEIC |
| Sounds | WAV, OGG, MP3, FLAC, M4A, AAC, Opus |

- Motion-only files play on a default character, shaped to fit the skeleton in the file. Switch between Mannequin,
  Bones and both under the preview, in Show as. Blue is the character's left, orange is the right. Skeletons that
  aren't a person with two arms and two legs show as bones.
- Animations can play on your own characters. Open a rigged character and turn on Use for animations. From then on
  every animation of a person plays on it, whatever its skeleton is called, and Show as switches between your
  characters and the file's own body. The character is sized to the animation, so its feet stay on the floor.
- `.blend` files show the small picture Blender saved inside them, not a 3D view.
- Models that came without textures can wear any image from your library: press Choose images under the preview, click
  a part and choose one. The image on the whole model can be copied to every model in the same folder, with Undo.
- Models exported for Godot get the materials Godot would give them, from the `.import` file next to the model and the
  `.tres` materials it names. Shader materials aren't supported.
- Models with moving pieces can be tried out. Press the hand button over the preview, then click a door, lid, drawer, switch
  or wheel to work it, or drag it by hand. Interact with, under the preview, lists the pieces and has a slider for each.
  Objects saved with two states, such as a light that's on or off, switch between them. This works when a piece is an
  object of its own, named after what it is, with its pivot on the hinge. How far it goes is a guess, because model files
  don't say. Nothing is saved, and files never change.
- Stand upright turns a model that was saved lying down, 90° more with each click. Turn whole folder does the same to
  every model in that folder at once, with Undo. Turns and images are kept in the app's own library, per file: the
  model files themselves are never changed.
- Moved or renamed library folders are followed, along with everything the app remembers about their files. If a
  folder can't be found, it's marked missing and its files are hidden until you locate it or remove it. Folders
  on an unplugged drive stay listed and come back when it's plugged in again.
- AIFF files are listed but can't be played.
- Unreal `.uasset` and Unity `.mat` files aren't supported yet.

## Keys

| Key | Does |
|---|---|
| Arrows, Page Up/Down, Home, End | Move through the grid |
| Space | Play or pause |
| F | Fit the preview in view |
| Cmd+F | Search |
| ? | Show all shortcuts |

With the preview focused (click it or press Tab), the arrow keys turn a model, move an image or skip through a
sound, and plus and minus zoom.

The buttons next to the search box sort the files and switch between the grid and a list with full names. In the
list, clicking Name, Folder or Size sorts by it too. The slider sets the thumbnail size. The row under them narrows the
files to some formats, and says how many match.

The app follows macOS between light and dark. To keep it one way, use View, Appearance in the menu bar, or the
button next to Add folders. Its colours are picked in `design/palette-picker.html`, one combination from Sanzo Wada's
*A Dictionary of Color Combinations* for each theme. It needs the universal style picker in `../style-picker`.

The preview works like other 3D viewers. The buttons over its top right corner change how it's shown (textured,
clay or wireframe, the floor grid, bones, moving its pieces, spin, fit in view). Playback sits under it, then settings such as Show as,
In place and Stand upright, then what's in the file.

Drag a file into Finder, Blender or Unity to use it there. The buttons at the top of the preview open it in its
default app, show it in Finder or copy its path.

## How it's built

- `src/main`: the Electron side. `library.ts` scans, watches and searches folders, `sniff.ts` tells models from
  animations by reading file headers, `thumbs.ts` draws thumbnails in hidden windows, and `protocol.ts` serves files
  to the pages over `stash://`.
- `src/renderer/view`: loading and drawing assets with three.js. The big preview and the thumbnails share this code.
- `src/renderer/view/humanoid.ts` works out which joint is which body part, and `mannequin.ts` builds the default
  character around them. To support a rig it doesn't recognise, start with the names in `humanoid.ts`.
- `src/renderer/view/retarget.ts` plays one skeleton's animation on another, and `view/cast.ts` loads your characters for it.
- `src/renderer/view/paint.ts` puts chosen images on models, and `ui/painter.ts` is the panel for choosing them.
- `src/renderer/view/pieces.ts` finds the pieces of a model that move and works out how. To support another kind of piece,
  add its name there. `view/interact.ts` lets the pointer move them.
- `src/renderer/ui`: the sidebar, grid and viewer panel.
- `src/shared`: types and the list of formats. To add a format, list it in `formats.ts` and load it in
  `view/load.ts` (models) or `view/image.ts` (textures).
- `electron.vite.config.ts` also patches three's FBX loader for files it would otherwise crash on. The build
  stops with a message if a three update changes that code.

To redraw every thumbnail after changing how they look, raise `THUMB_VERSION` in `library.ts`.

## Checks

```sh
npm run typecheck
npm test
npm run smoke -- ~/Downloads/game-assets   # opens the app on real folders and saves screenshots
```
