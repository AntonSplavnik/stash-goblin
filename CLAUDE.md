# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Stash Goblin is a local Mac app (Electron + three.js, vanilla TypeScript, no UI framework) for browsing game-asset
folders: models, animations, textures, sounds and videos. The window has three columns: a sidebar (asset types and the folder
tree), a virtual grid or list of thumbnails, and an interactive preview. It only ever reads the library folders. Its
own data lives in `~/Library/Application Support/Stash Goblin` (`library.db` and `thumbnails/`). The README lists the
features, formats and keys from a user's point of view.

## Commands

```sh
npx install-electron                  # once after npm install: Electron no longer downloads itself
npm run dev                           # electron-vite with hot reload
npm run typecheck                     # tsc 7, no emit
npm test                              # node --test test/*.test.ts (Node runs the TypeScript directly)
node --test test/library.test.ts                          # one file
node --test --test-name-pattern="remembers" test/*.test.ts  # one test by name
npm run smoke -- <folder> [<folder>…] # opens the real app on real folders with a throwaway library, previews each type, checks zoom
npm run package                       # dist/Stash Goblin-darwin-arm64/Stash Goblin.app, ad-hoc signed
npm run package -- dist/new           # build elsewhere if that copy is open
npm run icon                          # build/logo.png → build/icon.icns
npm run install-app                   # dist/new's build → /Applications, safely (scripts/install.sh)
```

The user runs the installed copy in `/Applications/Stash Goblin.app`. After a change worth shipping:
`npm run package -- dist/new`, then `npm run install-app`. The script refuses while the app is running, copies the
build to `~/Library/Caches` (same volume, already named `.app`), moves the old copy to `dist/previous-install-…`,
moves the new one in with a single rename, verifies the signature and points Launch Services at it. Then it deletes the
older `dist/previous-install-…` copies: only the latest is kept. Never copy into
`/Applications` directly, not even under a temporary name: the Dock's Applications stack notices a plain folder
appear, caches it as one, and keeps that after the rename, so clicking the app shows "Contents". That happened twice.
`killall Dock` clears it. Never quit the user's running copy; build to `dist/new` and tell them instead. The repo is
pushed to a private GitHub repo (`origin`, branch `main`). The user wants small, separate commits.

## Driving the app in tests

`scripts/smoke.mjs` shows the pattern: `playwright-core`'s `_electron.launch` with these environment variables, so a
test never touches the user's library or collides with a running copy (the app holds a single-instance lock per data
folder):

- `STASH_GOBLIN_DATA=<temp dir>`: a separate data folder.
- `STASH_GOBLIN_ROOTS=<path>:<path>`: library folders to add on start.
- Pass `--mute-audio`. Sounds play as soon as they're selected.

Electron's own `dialog`, `clipboard` and `webContents.startDrag` can be stubbed through `app.evaluate` to test adding
folders, Copy path and dragging out. Copy path writes to the user's real clipboard unless it's stubbed.

## Architecture

### Processes

- **Main** (`src/main`). `index.ts` wires everything and handles IPC. Every handler checks that the sender is the main
  window. Handlers take ids, never paths, except where the path is checked against the library. Undo endpoints take
  no arguments at all.
- **Preload** (`src/preload/index.ts`) exposes `window.stash`. The windows are sandboxed, so the preload is built as
  CommonJS (`index.cjs`, see `electron.vite.config.ts`).
- **Renderer pages**: `index.html` is the interface. `thumb.html` runs in two hidden windows that draw thumbnails, one
  for models and one for images, sounds and videos, so a slow model never holds up a folder of sounds.

### Library (`src/main/library.ts`)

SQLite (`node:sqlite`) stores `roots`, `assets` and `looks`. An in-memory copy answers every query: filtering, sorting
and the folder tree are plain JavaScript over cached sorted arrays. Scanning skips hidden folders, `node_modules`,
`.app` bundles, Unity `Library/Temp/…` (next to `ProjectSettings`) and Unreal `Intermediate/Saved/Binaries` (next to a
`.uproject`). `fs.watch` with `recursive` keeps it live.

A library folder that disappears is either **offline** (under `/Volumes` with its drive gone: files stay listed) or
was moved. The `roots` table keeps each folder's `dev`/`ino`. `Library.search` finds the folder through
`/.vol/<dev>/<ino>` (resolved by running `/bin/pwd -P` there), then among its old neighbours by contents. Either way,
some of the files it had must be at the same relative paths. `relocate` rewrites asset paths, looks and the image
paths inside looks, and emits `moved` so `thumbs.ts` renames thumbnails instead of drawing them again. A folder it
can't find is **missing**: its files are hidden from queries but kept, for `locate-root`. `check()` runs every 5 s
and on window focus to notice drives and folders coming and going. Tests pass `{ volumes }` to fake a drive.

`sniff.ts` sorts models from animations at scan time by reading file headers only. For FBX that's the `Definitions`
block in the first 64 KB: `Geometry` means it has a mesh, `AnimationCurveNode` means it has motion. An asset can be
both, and appears under Models and under Animations.

### Thumbnails

The grid asks for the thumbnails it shows (`wantThumbs`). A new request replaces the old one, and the texture panel
has its own queue that goes first. `thumbs.ts` sends a job to a hidden window, which renders with the same view code as
the big preview and sends back a WebP, saved as `thumbnails/<key>.webp`. The key is a hash of path, size, mtime,
`THUMB_VERSION` and the model's look, and `stash://thumb/<key>` is cached as immutable. **Anything that changes a
thumbnail's picture must change its key.** Raising `THUMB_VERSION` discards every thumbnail. A missing file heals
itself: the protocol reports it, and the asset is queued again.

### The `stash://` protocol (`src/main/protocol.ts`)

- `app/…` serves the interface with a strict CSP. Nothing inside an asset can reach the network.
- `asset/<path>` serves a library file, with range requests so audio can seek. If a model asks for a texture that
  isn't where it says, `Library.findTexture` finds the closest file with the same name (or stem) in the same library
  folder.
- `picture/<path>` turns PSD and HEIC into PNG with macOS Quick Look. For `.blend` it uses the preview Blender embeds
  in the file (`blend.ts`).
- `converted/<path>` serves a copy of a video that Chromium can't play, made by macOS's `avconvert` (`convert.ts`). With
  `?sample` it's only the first two seconds, for a thumbnail. Whole copies are kept for the videos on show (the page
  tells with `keepVideos`), in `converted/` in the data folder, which is emptied on start and on quit.
- `thumb/<key>` serves cached thumbnails.

### Previews (`src/renderer/view`)

Each kind of preview implements `View` (`view.ts`): `ModelView`, `TextureView`, `SoundView` and `VideoView`. The
last two draw on an element of their own (`surface`) and play through `Playback` (`media.ts`). `Frames` (`frames.ts`)
steps videos: the browser never says the frame rate, so it aims for the middle of the next frame from when the one on show
started (`requestVideoFrameCallback`), and learns how long frames are. The others share one WebGL
renderer. `Previews` (`previews.ts`) is one of each with their renderer, for one place on the page, and picks the one for a file.
`ui/viewer.ts` handles loading turns and errors (`ui/problem.ts`) and keyboard control
(`ui/steer.ts`). Only a comparison has more renderers. Rendering is on demand through a `dirty` flag.

Models:

- **`load.ts`** picks the loader, waits for textures, turns Phong/Lambert materials into standard ones and marks
  animated plain nodes as joints (some mocap has no bones). `collision.ts` takes out meshes that engines only use for
  physics, going by their names (Godot's `-colonly`, Unreal's `UCX_`). It throws `EmptyModel` for files with nothing in them.
- **`godot.ts`** gives a model the materials Godot would: the `.import` file next to it links material names to `.tres`
  files. `res://` is guessed by trying every folder above the model. A later edit to a `.tres` doesn't redraw thumbnails.
- **`rig.ts`** wraps a loaded model. It plays clips with a manual clock (`pose(time)`) and turns the model through an
  inner `stand` group. Its bounds follow the joints across the whole clip, plus a margin measured once from the mesh.
  "In place" applies only to skeletons with hips: it cancels a separate root bone exactly, but removes only a smoothed
  route from the hips, so their sway stays. The camera follows big vertical travel (`rise`).
- **Motion-only files**: `joints.ts` decides which joints form the body. `humanoid.ts` maps them to body parts by
  name and skeleton structure. `mannequin.ts` builds a `SkinnedMesh` around those joints in the resting pose, so it
  must be created before any clip plays. Files that aren't humanoid fall back to `bones.ts`.
- **`lighting.ts`** has the lightings (`LIGHTINGS` in `shared/types.ts`) and the one setting that every view, toolbar and the
  menu bar share. Each is a `Setup`: what the surroundings look like in every direction (`around`, drawn into a panorama that
  shiny surfaces mirror), one light with a shadow, and its own backdrop and line colours, which belong to the scene and not to
  the theme. `Stage.light()` applies it. Studio stays in `stage.ts`, and thumbnails never leave it, so changing Studio needs a
  new `THUMB_VERSION` and changing the others doesn't. Keep the lights on the side the camera starts on (+x, +z), or the model
  opens dark.
- **`paint.ts`** applies a `Look`: images per part (`'*'` is the whole model) and an upright turn.
- **Your own characters** (`retarget.ts`, `cast.ts`): `Rig` keeps every joint's resting matrix in `stand` space,
  taken before any clip plays, and finds the `Humanoid` in any rigged model. `Retarget` pairs two humanoids by body
  part (spine chains of different lengths are shared out, and fingers are matched by name). Per joint it applies the
  source's rotation away from its rest to the character's rest, after bending that rest so each limb points where
  the source's limb points at rest. The character's holder sits in `stand`, sized to the same leg length, so turns
  and "In place" carry it. Character ids live in localStorage (`characters`, `playOn`), and `Cast` keeps the chosen
  one loaded between files. Thumbnails always use the mannequin.

Thumbnails (`thumb.ts`) reuse this code, so they match the preview.

### Comparing files (`ui/compare.ts`)

`Comparison` takes the place of the single preview's elements in `#viewer` while it's open. It has two to four `Side`s, each with
its own `Previews`, since a renderer draws to one canvas, so each takes any kind of file. The `primary` side borrows the viewer's
own `Previews`, so the file on show doesn't load again. The others are made when they're needed, and closed ones
wait in `spare`, since a `ModelView` listens for theme and lighting changes for good. `handOver()` marks the views changing
hands, both ways.

- It follows Aperture and Lightroom: the selected file goes to one side (`target`, the highlighted name) and the others
  stay (`held`). Turning a model never changes the target. `swap` keeps the target in the same place.
- Closing the second to last side goes back to the single preview (`onDone`). An empty side is always filled first.
- `widths` are shares of the row, equal again whenever a side comes or goes. Dividers stop at `NARROWEST`, and another side
  is only offered if all would still be that wide. `layout()` resizes the canvases, fits the models again from the same
  angle and draws, in that order and at once, because resizing clears a canvas.
- The side touched last is the `leader`. With linked views, `tick` gives its `Place` to the others: camera offset and pan
  divided by the distance at which the model fits, so models of any size line up. Nothing is drawn while all are still.
- Same scale sets `ModelView.room`, the space in metres that all models fit in, standing on the floor, and the narrowest
  side's shape. It only holds if the pictures are equally high, so the panes share their rows through `subgrid`.
  `metresPerUnit` in `load.ts` knows the unit of FBX, glTF, DAE and USDZ. For other formats a unit counts as a metre, and a note says so.
- Only files of a kind are linked. Images have a `Spot`: zoom divided by the zoom at which the image fits, and the centre as a
  share of its size, so images of any resolution line up. Same scale gives all of them one fitting zoom (`TextureView.most`).
- `mix()` decides what's heard: a sound that starts stops other sounds, and of several videos only the last one started isn't
  muted. A sound and a video play together. Moving a `<video>` on the page within one task doesn't pause it.
- One toolbar works on all views, with the buttons for the kinds of files that are there. Settings for a single file (Stand upright, Show as, images, exposure, speed, looping) stay in the single preview.
- `differences.ts` lines up the details. A `ModelView` only reports `Shown.size` for this; the single preview doesn't show it.
- The panel has its own remembered width while comparing (`compareWidth`). `Grid.mark` outlines the held files.

### Right-click menus

They're native. The page asks for one with `stash.menu(id, groups)`: main puts the file's own commands first, then the
page's groups, and answers with the id of the page's command that was chosen. As Apple advises, they're short, leave out
what can't be used, and hold nothing that isn't also in the interface or the menu bar. Right-clicking a file doesn't select it
(`.aimed` outlines it meanwhile). On a preview use `onRightClick` (`steer.ts`), not `contextmenu`: a right-drag moves the
camera, and macOS sends `contextmenu` before it's clear which of the two it is. In tests, stub `Menu.prototype.popup`.

### Looks

A `Look` (`src/shared/types.ts`) is stored per file path in the `looks` table, never in the file. `Library.checkLook`
cleans anything a page sends. `turnFolder` turns every model in a folder (the one asked from too) a quarter turn
further, like Stand upright does for one. `spreadPaint` copies the whole-model image to the other models in the same
folder. Both remember the previous looks for `undoSpread`.

### Interface (`src/renderer/ui`, `main.ts`)

The UI is plain DOM built with `h()` from `ui/dom.ts`, which only ever sets text, never HTML. `grid.ts` only builds
the cards on screen and works as a grid or a list (`setList`). Settings persist through
`remembered()` in localStorage. Colours and sizes are tokens at the top of `style.css`. Text contrast was measured to
reach at least 4.5:1, and nothing is smaller than 12px.

Every command also belongs in the menu bar (`buildMenu` in `src/main/index.ts`). The ones the page carries out are sent
as a `Command`, and run the same code as its buttons. The page reports what's on show with `setMenu`, which ticks and
dims them. The type, folder and open branches of the last session are in localStorage, and the window's place is in
`settings.json`.

### Getting around (`main.ts`, `ui/trail.ts`)

A `Place` is what's listed: search, type, folder and formats, and how far it's scrolled. `Trail` keeps the visited ones in memory.
Every change to the query goes through `update()` (one change, from a control), `visit()` (several at once, as one step) or
`step()` (Back and Forward), never straight to `query`. Formats and sorting aren't steps, and typing in the search box is one until it
loses the focus. `goal` is the place that's on its way into the list, so a background refresh keeps the scroll position but
doesn't lose one that was asked for. `Sidebar.show()` marks a type and folder without reporting them.
`showFolder()` visits the folder of a file (`sought`), which is then brought into view, and selected unless a comparison is open.

### Light and dark

Every colour is a token in the first block of `style.css`, dark in `:root` and light in `:root[data-theme='light']`.
That block is generated, never hand-edited, or the light and dark versions drift apart.

`design/palette-picker.html` generates it. It has no colour maths of its own: it loads the engine (`palette.js`) and
Sanzo Wada's combinations (`wada.js`) from the user's universal style picker, which must sit next to this repo in
`../style-picker` (github.com/AntonSplavnik/style-picker; its AGENTS.md explains the engine). The user picks one
combination for the light theme and one for the dark, since one combination rarely makes both. The picker maps the
universal tokens onto this app's names (`appTokens()`), shows the app as a mock-up in both themes with contrast checks,
and "Copy for style.css" gives the block. From the command line, `node ../style-picker/cli.cjs --light N --dark N
--format json` gives the same universal tokens.

How the roles map. A bigger combination reaches further, so 2, 3 and 4 colours look different:
- Greys (`--ground`, `--panel`, `--raised`, `--line`, `--track`, `--hover`, text): tinted by each theme's base colour.
- `--nav`: the sidebar's background. The second colour's tinted surface with 3 or 4 colours, the panel grey with 2.
- `--select`, `--select-ink`, `--select-line`: the second colour, for everything selected or pressed (sidebar rows,
  format chips, segmented controls, pressed tool buttons, the selected card or list row). One colour means
  "selected". A 2-colour combination has no second colour, so these are a quiet accent, as macOS does.
- `--screen-1`, `--screen-2`, `--floor-*`: the preview's backdrop and floor grid. The third colour's scale in a
  4-colour combination, the greys otherwise.
- `--accent` and friends: only actions (primary buttons, switches, focus rings, progress, links like Undo).
- `--model`, `--animation`, `--texture`, `--audio`: steady category colours (green, blue, purple, amber) from the
  engine's `--cat-1..4`, not the palette's colours, so file types never look like actions. The engine has only four, so
  `appTokens()` makes `--video` (teal) with the engine's `readable()`. `--warning` stays clear of
  the accent.

**Applied (2026-12-18): light No. 209, dark No. 238, neutral greys.** To change them, pick a new pair in the picker
and replace the block with "Copy for style.css". The rest of `style.css` already uses `--nav`, `--select*` and the
accent tokens in their roles, so nothing else changes. Canvas colours follow the same roles: the selected part's
outline is `select-line`, and the wireframe is `soft` in Studio (the accent is only for actions). Check both themes after a
change: `npm run build`, then screenshot with the app in each appearance.

The main process owns the setting (`settings.json` in the data folder, View, Appearance, and the sidebar menu). It
sets `nativeTheme.themeSource` for native menus, but Electron 45 doesn't pass a forced choice on to the page's
`prefers-color-scheme`, even after a reload. So the page is told instead: `--stash-dark=` in `additionalArguments`
before the first paint (`window.stash.startsDark`), then `theme` events, and `setTheme()` sets `data-theme`. Canvas
and three.js colours come from `themeColor('name')`, redrawn in `onTheme()` (floor grid, outline, wireframe,
waveform). Sound thumbnails are only a shape, so the grid paints them with a CSS mask in `--audio` instead of showing
the picture.

The preview panel follows 3D viewers such as Sketchfab and Fab: each `View` puts icon buttons for how it's shown in
`tools`, which float over the top right of the preview; playback in `transport`, docked under it; and settings in
`options`, one labelled line each, made with `option()`. The viewer adds a grid of details from `Shown.details`, and
the file actions sit in its header. Use `tool`/`toolToggle` for icon buttons (their name is the tooltip and the
accessible name), `onOff` for switches and `choice` for segmented controls.

### Motion

The rules sit above the last block of `style.css`. Animate only what appears, goes away or is pressed: toasts, the
help sheet and thumbnails that finish while on screen fade in for 200ms and out for 150ms, with `--ease-out`, using
`@starting-style` (and `allow-discrete` for the dialog). Compact buttons press to 0.97; wide rows don't. Hover,
selection, sorting and anything the keyboard repeats change at once, as in Finder. Only `transform` and `opacity` move.
With reduced motion things still fade but nothing moves. A thumbnail that's already made appears at once: only
`Grid.thumb()` passes `arrived`, so scrolling never fades.

## Gotchas that cost time

- **three's FBX loader** crashes on some real files. `electron.vite.config.ts` patches it at build time, for Unreal's
  extra float curves and for Rokoko face captures (missing UV indexes, unnamed shapes). The build stops if three
  changes the patched code.
- **Kenney's text FBX** has a misplaced brace, and three parses text FBX by indentation. `fbxtext.ts` reindents by
  counting braces.
- **three renames nodes**: it strips dots and colons, so `hand.l` becomes `handl`. Use `jointName()`, which reads
  `userData.originalName`.
- **Skinned bounding boxes** are cached after the first measure. Call `computeBoundingBox()` after posing.
- **OrbitControls** moves the camera on wheel events outside `tick()`. Its `change` event sets `dirty`, so still
  models redraw.
- **glTF texture rows** start at the top and other formats start at the bottom. `Paint` accounts for this.
- **Videos Chromium can't decode** don't always fail: with a sound track it can read, it loads them without a picture. Check
  `videoWidth`, as `openVideo()` does.
- **`avconvert`'s presets with alpha** refuse videos without transparency, so `convert.ts` tries a plain preset next.
- **A paused video with `loop` on** still jumps to the start when it reaches its end, so `Playback.pause()` turns `loop` off.
- **Drawing a `<video>` on a canvas** taints it unless `crossOrigin` is set, since `stash://asset` isn't `stash://app`.
- **Mocap** often opens with one stray T-pose frame somewhere else. `Rig.moment()` skips the first 0.1 s when
  measuring.
- **Electron ESM entry files** must not `await app.whenReady()` at the top level. Electron only becomes ready after the
  file has loaded, so this deadlocks (`scripts/icon.mjs` shows the pattern).

## Not supported yet

Unreal `.uasset` (about 3,800 of the user's files are saved by UE 5.6+), Unity `.mat` materials, playing AIFF, WMV, Theora and most AVI, a 3D
view for `.blend`, and retargeting skeletons that aren't a person (animals, creatures with extra limbs).
