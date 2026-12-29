#!/bin/sh
# Installs a packaged build into /Applications so that Finder and the Dock never see a half-made bundle.
# Usage: npm run install-app [-- <built .app>]   (default: dist/new/Stash Goblin-darwin-arm64/Stash Goblin.app)
#
# The copy is made outside /Applications, already named .app and on the same volume, then moved in with one rename.
# Copying into /Applications under a temporary name doesn't work: the Dock's Applications stack sees a plain folder
# appear, remembers it as one, and keeps that after the rename, so clicking the app shows "Contents".
set -eu
cd "$(dirname "$0")/.."
NEW="${1:-dist/new/Stash Goblin-darwin-arm64/Stash Goblin.app}"
DEST="/Applications/Stash Goblin.app"
STAGE="$HOME/Library/Caches/stash-goblin-install"
LSR=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

[ -d "$NEW" ] || { echo "No build at $NEW. Run: npm run package -- dist/new"; exit 1; }
if pgrep -f "Stash Goblin.app/Contents/MacOS/Stash Goblin" >/dev/null; then
  echo "Stash Goblin is running. Quit it first; this never quits it for you."
  exit 1
fi
codesign --verify --deep "$NEW"

rm -rf "$STAGE"
mkdir -p "$STAGE"
ditto "$NEW" "$STAGE/Stash Goblin.app"
KEEP=""
if [ -e "$DEST" ]; then
  KEEP="dist/previous-install-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$KEEP"
  mv "$DEST" "$KEEP/"
  echo "The previous copy is in $KEEP"
fi
mv "$STAGE/Stash Goblin.app" "$DEST"
rmdir "$STAGE"
codesign --verify --deep "$DEST"

# Every build shares the bundle id. Forget the ones in dist, so Spotlight and Launch Services open the installed one.
for app in dist/*/"Stash Goblin.app" dist/*/*/"Stash Goblin.app"; do
  [ -d "$app" ] && "$LSR" -u "$PWD/$app" 2>/dev/null || true
done
"$LSR" -f "$DEST"

# Only now that the new copy is in and verified: of the replaced copies, the latest is enough to go back to.
if [ -n "$KEEP" ]; then
  for old in dist/previous-install-*; do
    [ "$old" = "$KEEP" ] || rm -rf "$old"
  done
fi
echo "Installed $DEST. If the Dock still shows a folder, run: killall Dock"
