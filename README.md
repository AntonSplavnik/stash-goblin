# Stash Goblin

A local browser for game assets. Point it at any folders on your Mac and look through the models,
animations, textures, sounds and videos inside, with a large interactive preview on the right. It only reads your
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
| Videos | MP4, M4V, MOV, WebM, MKV, MPG, and some AVI |

- Motion-only files play on a default character, shaped to fit the skeleton in the file. Switch between Mannequin,
  Bones and both under the preview, in Show as. Blue is the character's left, orange is the right. Skeletons that
  aren't a person with two arms and two legs show as bones.
- Animations can play on your own characters. Open a rigged character and turn on Use for animations. From then on
  every animation of a person plays on it, whatever its skeleton is called, and Show as switches between your
  characters and the file's own body. The character is sized to the animation, so its feet stay on the floor.
- `.blend` files show the small picture Blender saved inside them, not a 3D view.
- Models that came without textures can wear any image from your library: press Choose images under the preview, click
  a part and choose one. The image on the whole model can be copied to every model in the same folder, with Undo.
- Two to four files of any kind can be shown side by side: models, animations, images, sounds and videos, in any mix. Turning,
  zooming and shading go for all models, panning, zooming and channels for all images, and playback for everything that plays.
  Their details stand next to each other with the ones that differ in bold.
- Models exported for Godot get the materials Godot would give them, from the `.import` file next to the model and the
  `.tres` materials it names. Shader materials aren't supported.
- Stand upright turns a model that was saved lying down, 90° more with each click. Turn whole folder does the same to
  every model in that folder at once, with Undo. Turns and images are kept in the app's own library, per file: the
  model files themselves are never changed.
- Moved or renamed library folders are followed, along with everything the app remembers about their files. If a
  folder can't be found, it's marked missing and its files are hidden until you locate it or remove it. Folders
  on an unplugged drive stay listed and come back when it's plugged in again.
- Scroll over a video to step through it frame by frame, or use the buttons next to its timeline. Moving the timeline pauses
  it, and it stays there until you press Play.
- Videos play and loop as soon as they're selected, and see-through ones keep their transparency. ProRes, Motion JPEG and MPEG
  videos play from a temporary copy that macOS converts first, so they take a few seconds to open.
- AIFF and WMV files are listed but can't be played, and neither can most AVI files (Xvid, DivX, H.264) or OGV files in
  Theora. They can still be dragged out or opened in another app.
- Unreal `.uasset` and Unity `.mat` files aren't supported yet.

## Keys

| Key | Does |
|---|---|
| Arrows, Page Up/Down, Home, End | Move through the grid |
| Space | Play or pause |
| , and . | Step a video back or on by a frame |
| F | Fit the preview in view |
| L | Change the lighting |
| Cmd+F | Search |
| Cmd+1, Cmd+2 | Show files as a grid or a list |
| Cmd+[, Cmd+] | Go back to what was listed before, or forward again |
| Ctrl+Cmd+S | Hide or show the sidebar |
| Shift+Cmd+C | Compare files, or go back to one |
| Cmd+click a file | Add it to the comparison, or take it off |
| Ctrl+Cmd+T, Ctrl+Cmd+W | Add a file to the comparison, close the highlighted one |
| X, Esc | While comparing: swap the highlighted file with the one before it, go back to one preview |
| Cmd+O, or double-click | Open the file in its default app |
| Shift+Cmd+R | Show the file in Finder |
| Cmd+R | Show the other files in its folder |
| Option+Cmd+C | Copy the file's path |
| Shift+Cmd+O | Add folders |
| ? | Show all shortcuts |

With the preview focused (click it or press Tab), the arrow keys turn a model, move an image, skip through a
sound or step a video by a frame (up and down skip further), and plus and minus zoom.

The buttons next to the search box sort the files and switch between the grid and a list with full names. In the
list, clicking Name, Folder or Size sorts by it too, and clicking it again reverses the order. The slider sets the
thumbnail size. The row under them narrows the files to some formats, and says how many match.

Found one file of a pack and want the rest? Click its path at the top of the preview, or right-click it and choose Show in Enclosing
Folder. Everything in that folder is listed, with the file in view.

Back and Forward, left of the search box, go through the searches, types and folders you've been at. Each comes back scrolled to
where it was. Changing the formats isn't a step.

The app opens where you left off: the same window size and place, file type and folder, with the sidebar shown or hidden.
Drag the sidebar's right edge to make room for long folder names. It stays as wide as you leave it.

The app follows macOS between light and dark. To keep it one way, use View, Appearance in the menu bar, or the
button next to Add folders. Its colours are picked in `design/palette-picker.html`, one combination from Sanzo Wada's
*A Dictionary of Color Combinations* for each theme. It needs the universal style picker in `../style-picker`.

The preview works like other 3D viewers. The buttons over its top right corner change how it's shown (textured,
clay or wireframe, the lighting, the floor grid, bones, spin, fit in view). Playback sits under it, then settings such as Show as,
In place and Stand upright, then what's in the file.

The light bulb chooses what a model is lit by, to check how rough and shiny its materials are: Studio, Daylight, Overcast,
Sunset, Dark room (one lamp) or Strip lights (long lamps, whose reflections are sharp on polish and smeared on rough parts).
L goes to the next one. The choice stays until you change it, and thumbnails are always in Studio. Roughness maps show for
glTF, GLB and Godot materials. FBX files get one roughness for the whole material, because three.js doesn't read their maps.

To compare files, press the button with two panes at the top of the preview, then select another file of any kind. Add file makes
room for more, up to four. The highlighted name is the one that the next file you select replaces, and the others stay. Click
another name to replace that one, or swap them. The cross next to a name closes that file, and with one left you're back to a
single preview. Drag the lines between them to resize them, and double-click one to make them all equally wide. Link views
makes all models turn and zoom together, and all images move and zoom together. Same scale shows models at their real sizes, as
far as the files say what unit they're in, and images at the same zoom, so one with more pixels is bigger. Done goes back to
one preview, with the highlighted file.

Videos next to each other all play, and the last one you started is the one you hear. Starting a sound stops the other sounds,
but not the videos, so you can try a sound with a video or an animation. Space plays or pauses everything.

Right-click a file in the list to compare it, add it to the comparison or take it off again, without selecting it first.
Right-click a preview for what can be done with that one. Dragging with the right button still moves the camera.

Drag a file into Finder, Blender or Unity to use it there. The buttons at the top of the preview open it in its
default app, show it in Finder or copy its path.

## How it's built

- `src/main`: the Electron side. `library.ts` scans, watches and searches folders, `sniff.ts` tells models from
  animations by reading file headers, `thumbs.ts` draws thumbnails in hidden windows, `convert.ts` converts videos the
  pages can't play, and `protocol.ts` serves files to the pages over `stash://`.
- `src/renderer/view`: loading and drawing assets with three.js. The big preview and the thumbnails share this code.
- `src/renderer/view/humanoid.ts` works out which joint is which body part, and `mannequin.ts` builds the default
  character around them. To support a rig it doesn't recognise, start with the names in `humanoid.ts`.
- `src/renderer/view/retarget.ts` plays one skeleton's animation on another, and `view/cast.ts` loads your characters for it.
- `src/renderer/view/paint.ts` puts chosen images on models, and `ui/painter.ts` is the panel for choosing them.
- `src/renderer/ui`: the sidebar, grid and viewer panel. `compare.ts` shows files side by side.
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
