#!/bin/sh
# ATS Co-Driver - macOS start script, run by Finder when the app is opened.
# It starts the bundled Node.js on the Co-Driver launcher. Everything the launcher
# and the server print is written to ~/Library/Logs/ATS-Co-Driver.out.log, so a
# Finder launch (no Terminal window) can still be debugged.
set -u

CONTENTS=$(cd "$(dirname "$0")/.." && pwd)
APP_DIR="$CONTENTS/Resources/app"
NODE="$CONTENTS/Resources/node/node"
LAUNCHER="$APP_DIR/launcher.mjs"
LOG_DIR="$HOME/Library/Logs"
LOG="$LOG_DIR/ATS-Co-Driver.out.log"

mkdir -p "$LOG_DIR" 2>/dev/null || true

if [ ! -x "$NODE" ] || [ ! -f "$LAUNCHER" ]; then
  MESSAGE="ATS Co-Driver is incomplete: the bundled Node.js runtime or the app files are missing. Please reinstall the app."
  echo "$MESSAGE" >> "$LOG" 2>&1
  /usr/bin/osascript -e "display alert \"ATS Co-Driver\" message \"$MESSAGE\"" >/dev/null 2>&1 || true
  exit 1
fi

# Keep the previous launch log, start a fresh one for this launch.
if [ -f "$LOG" ]; then mv -f "$LOG" "$LOG.old" 2>/dev/null || true; fi

cd "$APP_DIR" || exit 1
exec "$NODE" "$LAUNCHER" "$@" >> "$LOG" 2>&1
