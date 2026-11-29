#!/bin/bash
# Installs the Mac side of the Lemo tab for the person running it. No sudo. Safe to run again (the secret is kept).
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd -P)
FILMS="$HOME/ytstudio-films"
LIB="$FILMS/.lemo-opuscar"
LEMO_COMMIT=439b98af08b04400f8fd8a8dd19cd773c0c96532
MIN_CLAUDE=2.1.332
SUPPORT="$HOME/Library/Application Support/ytstudio-lemo"
PLIST="$HOME/Library/LaunchAgents/com.ytstudio.lemohelper.plist"
fail() { echo "✗ $*" >&2; exit 1; }
older() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | head -1)" = "$1" ]; }

[ "$(uname)" = Darwin ] || fail "this installer is for macOS"
command -v git >/dev/null || fail "git is needed"
command -v node >/dev/null || fail "Node 20+ is needed"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ] || fail "Node 20+ is needed (found $(node -v))"
command -v ffmpeg >/dev/null || fail "ffmpeg 7+ is needed (brew install ffmpeg)"
[ "$(ffmpeg -version | sed -n '1s/^ffmpeg version n\{0,1\}\([0-9]*\).*/\1/p')" -ge 7 ] || fail "ffmpeg 7+ is needed"
command -v uv >/dev/null || python3 -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null || fail "Python 3.11+ or uv is needed"
CLAUDE=$(command -v claude) || fail "Claude Code is not installed in the terminal"
VERSION=$("$CLAUDE" --version | awk '{print $1}')
! older "$VERSION" "$MIN_CLAUDE" || fail "Claude Code $VERSION is older than $MIN_CLAUDE. Run: claude update"
[ -f "$REPO/.env" ] || fail "no .env in $REPO: start the studio once with npm run compose:up"

echo "→ lemo-opuscar at the pinned version"
mkdir -p "$FILMS"
# Not marked lemo.managed on purpose: lemo's own setup script would otherwise move it to the newest version.
[ -d "$LIB/.git" ] || git clone --quiet https://github.com/lemomo-ai/lemo-opuscar.git "$LIB"
git -C "$LIB" cat-file -e "$LEMO_COMMIT^{commit}" 2>/dev/null || git -C "$LIB" fetch --quiet origin
git -C "$LIB" checkout --quiet --detach "$LEMO_COMMIT"
LEMO_OPUSCAR_HOME="$LIB" sh "$LIB/plugin/skills/lemo-opuscar/scripts/setup.sh" deps voice

echo "→ helper"
(cd "$REPO/helper" && npm ci --no-audit --no-fund)
mkdir -p "$SUPPORT" "$HOME/Library/LaunchAgents"
chmod 700 "$SUPPORT"
SECRET=$(node -e 'try { process.stdout.write(require(process.argv[1]).secret) } catch { process.stdout.write(require("crypto").randomBytes(32).toString("base64url")) }' "$SUPPORT/config.json")
(umask 077 && node -e '
const [file, films, claude, lib, projects, path, font, secret] = process.argv.slice(1);
require("fs").writeFileSync(file, JSON.stringify({ filmsRoot: films, claudePath: claude, libDir: lib, projectsDir: projects, path, fontFile: font, secret }, null, 2));
' "$SUPPORT/config.json" "$FILMS" "$CLAUDE" "$LIB" "$HOME/.claude/projects" "$PATH" "$REPO/remotion/kit/fonts/NotoSansTamil-Variable.ttf" "$SECRET")

# The app's .env: the two values the containers need. Other lines are left alone.
node -e '
const fs = require("fs");
const [file, secret, films] = process.argv.slice(1);
let text = fs.readFileSync(file, "utf8");
for (const [key, value] of [["LEMO_HELPER_TOKEN", secret], ["LEMO_FILMS_HOST_DIR", films]]) {
  const line = `${key}=${value}`;
  text = new RegExp(`^${key}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${key}=.*$`, "m"), () => line) : `${text.replace(/\n?$/, "\n")}${line}\n`;
}
fs.writeFileSync(file, text);
' "$REPO/.env" "$SECRET" "$FILMS"

sed -e "s|__NODE__|$(command -v node)|" -e "s|__REPO__|$REPO|" -e "s|__SUPPORT__|$SUPPORT|g" "$REPO/helper/mac/com.ytstudio.lemohelper.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)/com.ytstudio.lemohelper" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "✓ lemo helper installed. Log: $SUPPORT/helper.log"
echo "  Restart the studio (npm run compose:up) so it reads the new .env lines."
echo "  If the old skill helper (user ytskill) is still installed, remove it: it is no longer used."
