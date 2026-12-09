#!/bin/bash
# Installs the render helper for the person running it. No sudo. Safe to run again.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd -P)
PLIST="$HOME/Library/LaunchAgents/com.aistudio.render.plist"
fail() { echo "✗ $*" >&2; exit 1; }
[ "$(uname)" = Darwin ] || fail "this installer is for macOS"
command -v node >/dev/null || fail "Node 22 is needed"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || fail "Node 22 is needed (found $(node -v))"
command -v ffmpeg >/dev/null || fail "ffmpeg 7+ is needed (brew install ffmpeg)"
[ "$(ffmpeg -version | sed -n '1s/^ffmpeg version n\{0,1\}\([0-9]*\).*/\1/p')" -ge 7 ] || fail "ffmpeg 7+ is needed"
[ -f "$REPO/.env" ] || fail "no .env in $REPO: start the studio once with npm run compose:up"
grep -q '^RENDER_HELPER_TOKEN=' "$REPO/.env" || fail "no RENDER_HELPER_TOKEN in .env: run npm run compose:up again"

echo "→ drawing tools and headless Chrome"
(cd "$REPO" && npm ci --no-audit --no-fund && npm run mango:setup)
node "$REPO/engine-kit/mango/node_modules/playwright-core/cli.js" install chromium-headless-shell

echo "→ service"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
rm -f "$HOME/Library/LaunchAgents/com.ytstudio.render.plist"
sed -e "s|@NODE@|$(command -v node)|g" -e "s|@REPO@|$REPO|g" -e "s|@PATH@|$(dirname "$(command -v ffmpeg)"):$(dirname "$(command -v node)"):/usr/bin:/bin|g" -e "s|@LOG@|$HOME/Library/Logs/aistudio-render.log|g" "$REPO/helper/mac/com.aistudio.render.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)/com.aistudio.render" 2>/dev/null || true
launchctl bootout "gui/$(id -u)/com.ytstudio.render" 2>/dev/null || true
# bootout returns before launchd has let the old service go, and a start in that gap fails (error 5): try again for a while.
tries=0
until launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 30 ] || fail "the helper did not start. Run npm run helper:install again; if it still fails, restart the Mac."
  sleep 1
done
echo "render helper installed. Remove it with: npm run helper:uninstall"
