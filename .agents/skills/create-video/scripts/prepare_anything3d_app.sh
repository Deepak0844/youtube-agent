#!/bin/sh
# Stage ./app/ inside an anything-3d film folder from engine-kit/anything-3d and engine-kit/cartoon-world.
# Usage: bash .agents/skills/create-video/scripts/prepare_anything3d_app.sh <filmDir>
set -eu

FILM_DIR="${1:-}"
[ -n "$FILM_DIR" ] || { echo "usage: bash $0 <filmDir>" >&2; exit 2; }

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../../../.." && pwd)
STARTER="$REPO_ROOT/engine-kit/anything-3d/starter"
KIT="$REPO_ROOT/engine-kit/anything-3d/kit"
WORLD="$REPO_ROOT/engine-kit/cartoon-world"

[ -f "$KIT/real.js" ] || { echo "missing $KIT/real.js" >&2; exit 1; }
[ -f "$WORLD/catalog.json" ] || { echo "missing $WORLD/catalog.json" >&2; exit 1; }

APP_DIR="$FILM_DIR/app"
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR/kit"

cp "$STARTER/captions.js" "$APP_DIR/captions.js"
cp "$KIT/real.js" "$APP_DIR/real.js"
cp "$KIT/sets.js" "$APP_DIR/sets.js"
cp -R "$KIT/assets" "$APP_DIR/kit/assets"
cp -R "$WORLD/models" "$APP_DIR/models"
cp "$WORLD/catalog.json" "$APP_DIR/catalog.json"

echo "Staged anything-3d app kit in $APP_DIR"
