# UX research: what to borrow, and from whom

2 January 2027. The code was read at commit `7bf7f0e`, so this includes the comparison of any kind of file. Line numbers
are from that commit.

**How far to trust this.** The app was audited by reading its code. It wasn't run, so anything about how something looks or
feels should be checked on screen first. Contrast figures are calculated from the tokens in `style.css`. Effort is a guess:
small is one sitting, medium is a few changes across files, large touches the library, the grid and the interface. Sources
I couldn't confirm, or didn't check myself, are marked as such in section 5.

## 1. Summary

The app is already closer to Apple's guidelines than most Electron apps. What's missing is mostly what comes after
finding a file: keeping it, taking several at once, and seeing what else is around it. The five most valuable changes:

1. **Favourites** ([R1](#r1-favourites)). Nothing can be marked as worth keeping, so every search starts from zero. Nearly
   every browser I looked at has this.
2. **Select several files** ([R2](#r2-select-several-files)). Dragging a set of textures into Blender takes one drag per file
   today. This changes what Command-click does, so it needs your decision.
3. **Show a file in its folder, and go back** ([R3](#r3-show-a-file-in-its-folder), [R4](#r4-back-and-forward)). A search result
   usually comes from a pack, and there's no way from the file to the rest of it. Small effort.
4. **A large preview on Return** ([R5](#r5-a-large-preview-on-return)). The preview can take at most 70% of the window.
5. **A complete menu bar, with Command-Z** ([R6](#r6-put-the-missing-commands-in-the-menu-bar), [R7](#r7-make-command-z-undo-what-the-app-did)).
   Sorting, playback and most view buttons aren't in it, although `CLAUDE.md` says every command belongs there.

One defect is worth fixing before any of these: in dark mode a selected sidebar row has almost the same colour as a hovered
one ([R8](#r8-make-the-selected-row-stand-out)). It's a one-line change.

## 2. What the app already does well

- **Right-click menus follow the conventions.** Unavailable items are left out, menus are short, and everything in them is also in the
  interface. That's what Apple asks of [context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus).
- **It explains itself when empty or broken.** A missing folder, an unplugged drive, an empty search and an unreadable file each say what
  happened and offer a next step, as Apple's [writing](https://developer.apple.com/design/human-interface-guidelines/writing)
  guidance and NN/g's [empty states](https://www.nngroup.com/articles/empty-state-interface-design/) advise.
- **The search scope is always visible.** The folder chip shows that a search is limited and removes the limit with one
  click ([Searching](https://developer.apple.com/design/human-interface-guidelines/searching)).
- **Format filters show counts** and apply at once. NN/g finds that this suits exploring, and that counts
  help people avoid empty results ([filters](https://www.nngroup.com/articles/applying-filters/)).
- **Motion is restrained.** Frequent actions don't animate, which is Apple's own rule for
  [motion](https://developer.apple.com/design/human-interface-guidelines/motion).
- **Undo messages wait to be dismissed.** Apple warns against controls that vanish on a timer
  ([Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)).
- **Text is readable.** 13 px body text matches the macOS default, and 12 px is above its 10 pt minimum. `--faint` keeps at least
  4.99:1 on hovered and selected rows in both themes.
- **The lighting choices match Apple's.** Preview offers Studio, Overcast, Sunny, Dusk and Night for
  [3D files](https://support.apple.com/guide/preview/view-3d-files-prvw11474/mac).
- **The comparison follows the best examples.** One side takes the next file and the others stay, as in
  [Aperture](https://help.apple.com/aperture/mac/3.6/en.lproj/apr52676391.html). Any kinds can be mixed, as in
  [Frame.io](https://help.frame.io/en/articles/9952618-comparison-viewer). Only files of a kind are linked, and only one sound
  is heard. The limit of four fits NN/g's advice on
  [comparison tables](https://www.nngroup.com/articles/comparison-tables/).

### Deliberate choices to keep, even where a guideline differs

| Choice | What the guideline says | Why to keep it |
|---|---|---|
| A folder tree of any depth in the sidebar | [At most two levels](https://developer.apple.com/design/human-interface-guidelines/sidebars) in general | The folders are real. Apple's own answer for file hierarchies is an [outline view](https://developer.apple.com/design/human-interface-guidelines/outline-views), which this is. |
| Fixed colours on the type icons | [Sparingly, and with a purpose](https://developer.apple.com/design/human-interface-guidelines/sidebars) | They have one: the same colours mark the types in the grid. |
| No Settings window | [A Settings item in the app menu](https://developer.apple.com/design/human-interface-guidelines/settings) | The same page prefers settings next to what they affect, and few of them. That's what the app does. |
| Space plays and pauses | In Finder, Space is Quick Look | Apple also expects [Space to play media](https://developer.apple.com/design/human-interface-guidelines/playing-video), and its Preview app does that for 3D animations. R5 uses Return instead. |
| No Liquid Glass | It's the current design language, for [controls and navigation](https://developer.apple.com/design/human-interface-guidelines/materials) | Apple advises against [imitating system windows](https://developer.apple.com/design/human-interface-guidelines/windows) imperfectly. An imitation in CSS would also look foreign on this Mac, which runs macOS 15. |

## 3. Recommendations

### Finding and keeping files

#### R1. Favourites

- **Change:** a heart on the card and in the preview header, a menu command with Command-D, and a Favourites row under the asset
  types in the sidebar. It combines with the type, folder, format and search filters like everything else.
- **Why:** Photos marks a [favourite with one key](https://support.apple.com/guide/photos/keyboard-shortcuts-and-gestures-pht9b4411b24/mac),
  Final Cut Pro [favourites and rejects](https://support.apple.com/guide/final-cut-pro/rate-clips-ver30ccd91f/mac) without
  touching the file, and Logic has a [favourites filter](https://support.apple.com/guide/logicpro/search-for-sounds-in-the-browser-lgcp2f2c0c15/mac).
  Lightroom has a one-key
  [Quick Collection](https://jkost.com/blog/2024/06/organizing-photos-using-collections-in-lightroom-classic.html), and Unreal has
  [collections](https://dev.epicgames.com/documentation/en-us/unreal-engine/filters-and-collections-in-unreal-engine).
- **Where:** a `favourites` table next to `looks` in `src/main/library.ts:91`. Like looks, it's keyed by path, so `relocate` (`:154`)
  and the clean-up at `:541` must carry it along. Then `Query` in `shared/types.ts`, `query()` at `library.ts:250`, `sidebar.ts`, `grid.ts` and `buildMenu`.
- **Notes:** keep the files read-only and store this in the app. The obvious single keys are taken: F is Fit, and the full stop steps a video.
  Start with favourites alone. Named collections can follow if one list gets too long.
- **Impact: high. Effort: medium.**

#### R2. Select several files

- **Change:** Command-click adds a file to the selection, Shift-click and Shift-arrows select a range, and Command-A
  selects all. Dragging takes every selected file. With two to four selected, Compare opens them side by side.
- **Why:** Apple recommends [dragging several items at once](https://developer.apple.com/design/human-interface-guidelines/drag-and-drop),
  with a count on the drag image. Lightroom builds
  [Compare and Survey](https://jkost.com/blog/2024/06/using-compare-and-survey-view-in-lightroom-classic.html) from the
  selection. By [Jakob's law](https://lawsofux.com/jakobs-law/), people bring Finder's Command-click with them.
- **The conflict:** Command-click now starts a comparison, which the code explains as being like a selection in Finder
  (`main.ts:49`). In Finder it selects and opens nothing. I'd change it only while no comparison is open: inside one,
  Command-click would keep adding and removing files. The price is one extra key press to start a comparison.
- **Where:** `grid.ts:233` (clicks), `:305` (keys), `:93` (one selected index becomes a set); `grid.onAdd` in `main.ts:50`;
  the `drag` handler in `main/index.ts:327`. Electron's `startDrag` already takes a `files` list. The grid also needs `aria-multiselectable`.
- **Impact: high. Effort: large.**

#### R3. Show a file in its folder

- **Change:** clicking the path in the preview header selects that folder in the sidebar, clears the search and keeps the
  file selected. Add "Show in Its Folder" to the right-click menu and the File menu.
- **Why:** models, textures and animations come in packs, so a good result points to its neighbours. Without this you must read
  the path and open the tree by hand, which is [recall instead of recognition](https://www.nngroup.com/articles/recognition-and-recall/).
  Unreal shows the location as a [clickable trail](https://dev.epicgames.com/documentation/en-us/unreal-engine/content-browser-interface-in-unreal-engine).
- **Where:** `title()` in `viewer.ts` (the path is a plain `p`), `sidebar.setFolder` in `sidebar.ts:59`, which must also open the
  branches above the folder, and `grid.onMenu` in `main.ts`.
- **Impact: high. Effort: small.**

#### R4. Back and Forward

- **Change:** remember each combination of type, folder and search. Command-[ and Command-] step through them, with two
  buttons at the left of the toolbar and items in the View menu.
- **Why:** these are [Finder's keys](https://support.apple.com/en-us/102650), and Apple puts navigation at the
  [leading edge of the toolbar](https://developer.apple.com/design/human-interface-guidelines/toolbars). A way back is also NN/g's
  third heuristic, [user control and freedom](https://www.nngroup.com/articles/ten-usability-heuristics/). R3 needs it, since it clears the search.
- **Where:** `update()` in `main.ts:189` is the single place where the query changes. Keep the history in memory, and treat
  continuous typing as one step.
- **Impact: medium. Effort: small to medium.**

#### R9. Exclude words, and put name matches first

- **Change:** `wood -normal` leaves out everything with "normal". While searching, list files whose own name matches before those
  where only a folder does.
- **Why:** Finder, [Eagle](https://en.eagle.cool/support/article/6-search-bar-and-smart-folder) and
  [Unreal](https://dev.epicgames.com/documentation/en-us/unreal-engine/advanced-search-syntax-in-unreal-engine) all exclude with a minus. Apple asks for the
  [most relevant results first](https://developer.apple.com/design/human-interface-guidelines/search-fields). Today "wood" returns every file inside any folder called "wood", in folder order.
- **Where:** `library.ts:251` and `:261`. `row.lowerName` is already there for the ranking. Apply it to the folder sort only, so
  that a chosen order such as Largest first stays exact. Mention the minus in the field's tooltip.
- **Impact: medium. Effort: small.**

#### R10. Filter by what's inside the file

- **Change:** offer filters that fit the type: rigged or not, triangle count, image size, length. Show only those that apply, with counts.
- **Why:** Unreal searches by [triangle count](https://dev.epicgames.com/documentation/en-us/unreal-engine/advanced-search-syntax-in-unreal-engine),
  [Fab](https://dev.epicgames.com/documentation/fab/purchasing-and-downloading-assets-in-fab?lang=en-US) changes its filters with the category, and
  [Eagle](https://en.eagle.cool/support/article/interface-filter) filters by size and shape. Logic hides tags with no matches.
- **Where:** the details are only known once a thumbnail is drawn, and are kept as one line of text (`assets.info`, from `thumb.ts`). They'd
  need columns of their own, and files without a thumbnail yet would have to count as unknown.
- **Impact: medium. Effort: large.** Do this after R1 to R4.

#### R11. Folder headings in the grid

- **Change:** when sorted by folder, put a small heading with the folder's name above each group.
- **Why:** the grid's cards don't show their folder, so the default order has no visible boundaries. Finder and
  [Final Cut Pro](https://support.apple.com/guide/final-cut-pro/sort-and-group-items-in-the-browser-ver53cadfb73/mac) both offer grouping next to sorting.
- **Where:** `grid.ts:132` to `:192`. The layout assumes that all rows are equally high, which is why this isn't small.
- **Impact: medium. Effort: medium.**

### The preview

#### R5. A large preview on Return

- **Change:** Return, or a button in the preview header, lets the preview fill the window. Return or Esc goes back. The arrow keys still move to
  the next file unless the preview itself has the focus, as they do now.
- **Why:** [Photos](https://support.apple.com/guide/photos/keyboard-shortcuts-and-gestures-pht9b4411b24/mac) and
  [Finder](https://support.apple.com/guide/mac-help/mh14119/mac) give one key to a closer look, and
  [Eagle](https://en.eagle.cool/support/article/4-browsing-images) uses Return for its detailed view. Apple suggests letting people
  [hide panes](https://developer.apple.com/design/human-interface-guidelines/split-views) to make room, with several ways to get them back.
- **Where:** a class on `body` next to `no-sidebar` (`style.css:98`), a key in `grid.ts:305`, a `Command` and a View menu item. The
  list must stay in the page, hidden only visually, or it loses the focus and the arrow keys. In a comparison, Esc already means Done, so the
  first Esc should leave the large view.
- **Impact: high. Effort: medium.**

#### R12. Volume next to Play

- **Change:** move the volume slider from the settings into the playback bar, and add a mute button.
- **Why:** sounds play as soon as they're selected, so the way to quieten them should be in sight. Apple wants playback controls to be
  [discoverable and easy to act on](https://developer.apple.com/design/human-interface-guidelines/accessibility), and WCAG asks for a way to
  [stop or turn down](https://www.w3.org/WAI/WCAG22/Understanding/audio-control.html) sound that starts by itself. The comparison
  already has the slider in its toolbar.
- **Where:** `media.ts` (`volumeSlider()` is already shared) and `transport.ts`. Hide the slider when the bar is narrow.
- **Impact: medium. Effort: small.**

#### R13. Don't start videos when motion is reduced

- **Change:** with Reduce Motion on, a selected video waits for Play.
- **Why:** animations already do this (`model.ts:564`), so this is an inconsistency. Apple asks apps to
  [reduce automatic and repetitive movement](https://developer.apple.com/design/human-interface-guidelines/accessibility) then.
- **Where:** `start()` in `media.ts:87`, for videos only.
- **Impact: low. Effort: small.**

#### R14. Hover to skim

- **Change:** moving the pointer across a video's thumbnail shows that moment of it, without sound. Animations could follow.
- **Why:** [Final Cut Pro](https://support.apple.com/guide/final-cut-pro/skim-media-vere9ba3609/mac) calls this skimming, and
  [Eagle](https://en.eagle.cool/support/article/hover-preview) does the same. Final Cut also lets people turn it off, because it can distract.
- **Where:** `grid.ts:223`, with a handful of stills per video made by `thumb.ts`. It fits the motion rules in `CLAUDE.md` if the
  picture only follows the pointer and never plays by itself.
- **Impact: medium. Effort: large.**

### Comparing

The new version already settles most of what I'd have advised. What's left:

#### R15. Show which side is heard

- **Change:** a small speaker on the side you hear, and a muted one on the other videos. Clicking a muted one switches the sound to it.
- **Why:** `mix()` chooses well but silently. Nuke Studio
  [marks the clip that supplies the sound](https://learn.foundry.com/nuke/content/timeline_environment/managetimelines/comparing_media.html).
  [Visible status](https://www.nngroup.com/articles/ten-usability-heuristics/) is NN/g's first heuristic.
- **Where:** `mix()` in `compare.ts:567` and the side's `head`.
- **Impact: medium. Effort: small.**

#### R16. Play together from the start

- **Change:** a "Start together" button that takes every video and animation back to its beginning and plays them at once. Later,
  link the timelines, so moving one moves the others.
- **Why:** Space starts each from wherever it stands, so two takes of the same move drift apart. For clips of
  different lengths, [Kinovea](https://kinovea.readthedocs.io/en/latest/comparison/synchronization.html) has the clearest rule: the shorter one waits, then
  both restart together. Frame.io links playback too.
- **Where:** `togglePlay()` in `compare.ts:550`, `Playback` in `media.ts` and the player in `model.ts`.
- **Impact: medium. Effort: small for the button, medium for linked timelines.**

#### R17. Speed and looping in the comparison

- **Change:** put both in the comparison's toolbar when something there plays.
- **Why:** the style sheet hides them in every pane (the `.pane .transport` rule in `style.css`), so you have to leave the comparison to
  slow an animation down. That's when slow motion helps most.
- **Where:** `drawTools()` in `compare.ts`, next to the volume.
- **Impact: medium. Effort: small to medium.**

#### R18. Flip between two images

- **Change:** with two images on show, hold a key to see the second one in the place of the first. A wipe could follow.
- **Why:** small differences, such as between two versions of a normal map, are easier to see in one place than side by side.
  [Kaleidoscope](https://kaleidoscope.app/help/docs/image-comparison-views) and
  [DJV](https://grizzlypeak3d.github.io/DJV/compare.html) offer both, next to side by side.
- **Where:** `compare.ts` and `TextureView`. Images already share a `Spot`, so they line up at any resolution.
- **Impact: medium. Effort: medium.**

#### R19. Show only the differences

- **Change:** a switch above the table that hides rows with equal values, and rows that only one kind of file has.
- **Why:** NN/g suggests [hiding what's the same](https://www.nngroup.com/articles/comparison-tables/), and says that attributes missing for some
  items weaken a table. A model next to a sound gives many rows with a dash on one side.
- **Where:** `compareDetails()` in `differences.ts` already knows `differs`; `drawTable()` in `compare.ts:769`.
- **Impact: low. Effort: small.**

### Menus, undo and dragging

#### R6. Put the missing commands in the menu bar

- **Change:** add Sort By to the View menu, along with the six asset types. Add a Preview menu before Window for Play, Loop, the frame steps, shading,
  lighting, floor grid, bones, spin, Fit and the comparison commands.
- **Why:** Apple says [every toolbar item](https://developer.apple.com/design/human-interface-guidelines/toolbars) needs a menu command and that leaving out
  [even rarely used commands](https://developer.apple.com/design/human-interface-guidelines/the-menu-bar) makes them hard to find. They also make the
  app easier to use with Full Keyboard Access. `CLAUDE.md` has the same rule, and these commands break it.
- **Where:** `buildMenu` and `updateMenu` in `main/index.ts`, `Command` and `MenuState` in `shared/types.ts`, `COMMANDS` in `main.ts:389`.
  Show dimmed items rather than hiding them. The View menu is already long, so moving the preview's commands out shortens it.
- **Impact: high. Effort: medium.**

#### R7. Make Command-Z undo what the app did

- **Change:** Command-Z undoes the last folder removal, folder turn or copied image, and the Edit menu names it: "Undo Remove Folder".
- **Why:** Mac users expect [undo in the Edit menu](https://developer.apple.com/design/human-interface-guidelines/undo-and-redo) with Command-Z, and a label that says
  what will happen. Today Undo only exists in the message. Once that's dismissed or replaced by another, it's gone, and the menu's Undo only works on text.
- **Where:** `role: 'undo'` in `main/index.ts:144` becomes a command that falls back to text editing when a text field has the focus. The actions
  behind it exist: `undo-spread` and `undo-remove-root`. One step is enough to begin with, though Apple recommends several.
- **Impact: medium. Effort: small to medium.**

#### R20. Right-click menus on folders

- **Change:** Show in Finder, and for library folders also Remove from Library, or Locate Folder when one is missing.
- **Why:** files, previews and comparison sides have menus, but sidebar folders don't. Apple warns that
  [uneven support](https://developer.apple.com/design/human-interface-guidelines/context-menus) makes people think something is broken. Removing a folder
  now depends on a cross that appears on hover. Apple recommends a
  [menu as the dependable way](https://developer.apple.com/design/human-interface-guidelines/pointing-devices) to such controls, which matters more since its guidance now covers Macs with touch screens.
- **Where:** `branch()` in `sidebar.ts:106`. The `menu` handler takes a file id, so folders need one that checks the path against the library, as `locate-root` does.
- **Impact: medium. Effort: small.**

#### R21. Drop folders on the window to add them

- **Change:** dropping folders from Finder on the sidebar, or on the empty first screen, adds them to the library.
- **Why:** people [try dragging everywhere](https://developer.apple.com/design/human-interface-guidelines/drag-and-drop), and Logic Pro adds
  [sample folders](https://support.apple.com/en-us/109503) this way. Nothing handles a drop today. Highlight the target only when a folder is over it.
- **Where:** `sidebar.ts` and `drawBlank()` in `main.ts`. This would be the first time the page sends a new path, so the preload should take it from the
  dropped file itself with `webUtils.getPathForFile`, and main should check that it's a folder.
- **Impact: medium. Effort: small to medium.**

### Visual clarity and accessibility

#### R8. Make the selected row stand out

- **Change:** give selected rows in the sidebar the outline that pressed buttons already have. In the list, keep it when the focus is elsewhere, perhaps thinner.
- **Why:** the fill alone is faint:

  | | Dark | Light |
  |---|---|---|
  | Selected row against the sidebar | 1.25:1 | 1.11:1 |
  | Selected row against a hovered one | 1.01:1 | 1.01:1 |
  | `--select-line` against the sidebar | 3.77:1 | 3.43:1 |

  In dark mode the two fills are `#282928` and `#282828`, so only slightly bolder text tells them apart. WCAG asks for
  [3:1](https://www.w3.org/TR/WCAG22/#non-text-contrast) for what shows a control's state, and Apple wants the selection
  [clearly highlighted in each pane](https://developer.apple.com/design/human-interface-guidelines/split-views). Commit `f5278bd` fixed the same problem for the preview's buttons.
- **Where:** `style.css:148` and `:265`, with the existing `--select-line`. The generated colour block stays as it is.
- **Impact: high. Effort: small.**

#### R22. Full keyboard control of the folder tree

- **Change:** make the tree one Tab stop. The right arrow on an open folder goes to its first child, the left arrow on a closed one goes to its parent,
  Home and End go to the ends, and typing letters jumps to a name. Option-clicking an arrow opens everything inside.
- **Why:** this is the standard [tree pattern](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/). Now every visible folder is a Tab stop, so a long tree
  stands between the sidebar and the files. Option-click is Apple's rule for [outline views](https://developer.apple.com/design/human-interface-guidelines/outline-views).
- **Where:** `sidebar.ts:97` and `:144`.
- **Not for the file grid:** typing a letter there would clash with F, L and X. Command-F does that job.
- **Impact: medium. Effort: small.**

#### R23. Tell screen readers the truth about the grid

- **Change:** give each card `aria-setsize` and `aria-posinset`; drop `aria-activedescendant` while the selected card isn't in the page; say the sort
  order in the name of the column buttons instead of with `aria-sort`; give the two main dividers `aria-valuenow`.
- **Why:** only the cards on screen exist, so VoiceOver can't know the real count. The ARIA standard allows
  [`aria-sort`](https://www.w3.org/TR/wai-aria-1.2/#aria-sort) only on table headers, and expects a
  [splitter](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/) to report its position. The dividers in the comparison already do.
- **Where:** `grid.ts:181`, `:102` and `:88`; `main.ts:126`; the separators in `index.html`.
- **Impact: medium for VoiceOver users. Effort: small.**

#### R24. Follow Increase Contrast and Reduce Transparency

- **Change:** under `prefers-contrast: more`, use `--track` for lines, `--soft` for faint text and `--select-line` around every selection. Under
  `prefers-reduced-transparency`, make the floating toolbar solid.
- **Why:** Apple expects colours to work in [light, dark and increased contrast](https://developer.apple.com/design/human-interface-guidelines/color).
  The app follows Reduce Motion but neither of these.
- **Where:** new rules under "Everything that isn't colour" in `style.css`, not in the generated block. I haven't tested whether Electron passes both settings on. If
  not, `nativeTheme` has them and can send them along with the theme.
- **Impact: low. Effort: small.**

#### R25. Bigger targets for switches

- **Change:** make the whole setting row clickable, including its name.
- **Why:** the switch is 32 × 18 px. Apple's minimum on a Mac is
  [20 × 20 pt](https://developer.apple.com/design/human-interface-guidelines/accessibility), and WCAG asks for
  [24 × 24 px](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) or enough space around it. By
  [Fitts's law](https://lawsofux.com/fittss-law/), the larger target is also quicker for everyone.
- **Where:** `option()` and `onOff()` in `dom.ts`. The name is a plain `span` and could be a `label`.
- **Impact: low. Effort: small.**

### The list view

#### R26. Keep the ends of long names

- **Change:** shorten long names in the list in the middle, not at the end. Add a Modified column.
- **Why:** asset names often differ only at the end, such as `_Normal` and `_Roughness`. Apple recommends a
  [middle ellipsis](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables) for that reason. "Newest first" is
  a sort order, but no column shows the date it sorts by.
- **Where:** `style.css:272` and `fill()` in `grid.ts:257`. CSS can't shorten in the middle, so split the name into a part that shrinks and a short
  end that doesn't. `COLUMNS` in `main.ts` takes the new column.
- **Impact: medium. Effort: small.**

### Considered, and not recommended now

- **Star ratings, colour labels and tags.** Useful in Lightroom and Eagle, but each is another system to maintain. See whether favourites are enough.
- **Saved searches in the sidebar.** Common in Apple's apps, but they're worth it once there are more filters (R10).
- **Finding duplicates or similar sounds.** Eagle and Logic have it. It's a feature of its own, not an improvement to the interface.
- **Changing F, L, X and the other single keys.** WCAG wants a way to [turn off or change them](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html),
  mainly for people who use speech input. Creative tools use them widely. Revisit this if you share the app with others.

## 4. Suggested order of commits

Each can ship by itself. The quick fixes come first, and R4 comes before R3 because R3 relies on it.

1. Outline the selected row in the sidebar and the list (R8).
2. Keep the folder tree to one Tab stop, with the standard keys (R22).
3. Correct the grid's count, sort order and dividers for VoiceOver (R23).
4. Shorten long names in the middle, then add a Modified column (R26, two commits).
5. Put the volume next to Play, and don't start videos with Reduce Motion on (R12, R13, two commits).
6. Put sorting and types in the View menu, then add a Preview menu (R6, two commits).
7. Undo folder removals and turns with Command-Z (R7).
8. Go back and forward with Command-[ and Command-] (R4).
9. Show a file in its folder (R3).
10. Right-click menus on folders, then dropping folders to add them (R20, R21, two commits).
11. Exclude words with a minus, then rank name matches first (R9, two commits).
12. Favourites: storage and moving with folders, then the heart and the sidebar row (R1, two commits).
13. Fill the window with the preview on Return (R5).
14. In the comparison: mark the side that's heard, start together, speed and looping (R15, R16, R17, three commits).
15. Select several files: the selection, then dragging, then comparing (R2, three commits).
16. As wanted: R11, R18, R19, R24, R25, then R10 and R14.

**Your decision before step 15:** should Command-click select files, as in Finder, or go on adding them to a comparison?

## 5. Sources

Online on 2 January 2027. Everything is paraphrased.

**Read directly for this report**

- Apple, *Human Interface Guidelines*, from the text behind [developer.apple.com/design/human-interface-guidelines](https://developer.apple.com/design/human-interface-guidelines):
  designing for macOS, windows, sidebars, toolbars, split views, panels, menus, the menu bar, context menus, keyboards, focus and selection, drag and drop, search fields, searching,
  lists and tables, outline views, collections, settings, feedback, loading, undo and redo, playing audio, playing video, accessibility, colour, materials, motion, pointing devices, gestures, toggles,
  sliders, segmented controls, offering help, writing. Some long paragraphs were read only in part.
- Apple user guides: [Mac shortcuts](https://support.apple.com/en-us/102650), [Quick Look](https://support.apple.com/guide/mac-help/mh14119/mac),
  [Finder sorting](https://support.apple.com/guide/mac-help/mchlp1745/mac), [Photos shortcuts](https://support.apple.com/guide/photos/keyboard-shortcuts-and-gestures-pht9b4411b24/mac),
  Final Cut Pro [ratings](https://support.apple.com/guide/final-cut-pro/rate-clips-ver30ccd91f/mac) and [skimming](https://support.apple.com/guide/final-cut-pro/skim-media-vere9ba3609/mac),
  Logic Pro [search](https://support.apple.com/guide/logicpro/search-for-sounds-in-the-browser-lgcp2f2c0c15/mac) and [release notes](https://support.apple.com/en-us/109503),
  [Aperture's comparison](https://help.apple.com/aperture/mac/3.6/en.lproj/apr52676391.html), [3D files in Preview](https://support.apple.com/guide/preview/view-3d-files-prvw11474/mac).
- W3C: [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and its explanations of target size, audio control and character keys; [WAI-ARIA 1.2](https://www.w3.org/TR/wai-aria-1.2/); the
  ARIA Authoring Practices for [trees](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/), [list boxes](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/) and [splitters](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/).
- Nielsen Norman Group: [ten heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), [recognition and recall](https://www.nngroup.com/articles/recognition-and-recall/),
  [filters](https://www.nngroup.com/articles/applying-filters/), [comparison tables](https://www.nngroup.com/articles/comparison-tables/), [empty states](https://www.nngroup.com/articles/empty-state-interface-design/).
- Laws of UX: [Fitts](https://lawsofux.com/fittss-law/), [Hick](https://lawsofux.com/hicks-law/), [Jakob](https://lawsofux.com/jakobs-law/). Hick's law, that more choices take longer, supports keeping favourites to one mark.
- Products: [Frame.io](https://help.frame.io/en/articles/9952618-comparison-viewer), [DJV](https://grizzlypeak3d.github.io/DJV/compare.html),
  [Kinovea](https://kinovea.readthedocs.io/en/latest/comparison/synchronization.html), [Nuke Studio](https://learn.foundry.com/nuke/content/timeline_environment/managetimelines/comparing_media.html),
  [Kaleidoscope](https://kaleidoscope.app/help/docs/image-comparison-views), Unreal's [Content Browser](https://dev.epicgames.com/documentation/en-us/unreal-engine/content-browser-interface-in-unreal-engine),
  Eagle's [browsing](https://en.eagle.cool/support/article/4-browsing-images) and [hover preview](https://en.eagle.cool/support/article/hover-preview).

**Read by a research assistant, not checked again by me**

- Lightroom, from Adobe evangelist Julieanne Kost: [Compare and Survey](https://jkost.com/blog/2024/06/using-compare-and-survey-view-in-lightroom-classic.html),
  [collections](https://jkost.com/blog/2024/06/organizing-photos-using-collections-in-lightroom-classic.html). Both pages refused my own check.
- Unreal: [collections](https://dev.epicgames.com/documentation/en-us/unreal-engine/filters-and-collections-in-unreal-engine), [search syntax](https://dev.epicgames.com/documentation/en-us/unreal-engine/advanced-search-syntax-in-unreal-engine).
  [Fab's filters](https://dev.epicgames.com/documentation/fab/purchasing-and-downloading-assets-in-fab?lang=en-US).
- Eagle: [search](https://en.eagle.cool/support/article/6-search-bar-and-smart-folder), [filters](https://en.eagle.cool/support/article/interface-filter).
  Final Cut Pro: [sorting and grouping](https://support.apple.com/guide/final-cut-pro/sort-and-group-items-in-the-browser-ver53cadfb73/mac).
- Background that no recommendation depends on: the [Blender asset browser](https://projects.blender.org/blender/blender-manual/raw/branch/main/manual/editors/asset_browser.rst),
  [Sketchfab's viewer](https://sketchfab.com/blogs/community/discover-new-viewer/), [Quixel Bridge](https://dev.epicgames.com/documentation/en-us/unreal-engine/quixel-bridge-plugin-for-unreal-engine),
  [Ableton Live's browser](https://www.ableton.com/en/live-manual/12/working-with-the-browser/), [Xcode's window](https://developer.apple.com/documentation/xcode/configuring-the-xcode-project-window).

**Could not be verified**

- Adobe's own help pages refused automated reading, so Adobe Bridge was only seen in search results. Nothing above relies on it.
- I found no Apple page that describes type-to-select in Finder, or a Quick Look window following the selection when one file is selected. Both are from memory.
- Nobody documents what Frame.io does with clips of different lengths. That's why R16 follows Kinovea.
- I found no source for animated thumbnails on Sketchfab.
