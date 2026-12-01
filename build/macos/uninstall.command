#!/bin/sh
# ATS Co-Driver uninstaller for macOS.
# Removes the game plugin(s) the launcher installed, then asks about the map
# built from your game, the downloaded voice, your settings and the app itself.
# Run it with --yes for a non-interactive uninstall (keeps the user data).
set -u

HOME_DIR="$HOME"
DATA_DIR="$HOME_DIR/Library/Application Support/ATS Co-Driver"
HERE=$(cd "$(dirname "$0")" && pwd)
ASSUME_YES=0
case "$*" in *--yes*) ASSUME_YES=1 ;; esac

APP=""
for candidate in "$HERE/ATS Co-Driver.app" "/Applications/ATS Co-Driver.app" "$HOME_DIR/Applications/ATS Co-Driver.app"; do
  if [ -d "$candidate" ]; then APP="$candidate"; break; fi
done

echo ""
echo "ATS Co-Driver uninstaller"
echo "========================="
echo ""

# 1. Stop a running Co-Driver (only copies started from this app bundle).
if [ -n "$APP" ]; then
  NODE="$APP/Contents/Resources/node/node"
  if [ -x "$NODE" ] && pkill -f "$NODE" 2>/dev/null; then
    echo "Stopped the running Co-Driver."
    sleep 1
  fi
fi

# 2. Remove the game plugin(s) the launcher recorded.
removed=0
failed=""
remove_plugin() {
  candidate="$1"
  case "$(basename "$candidate")" in
    ats_codriver.dll|ats_codriver.dylib)
      if [ -f "$candidate" ]; then
        if rm -f "$candidate" 2>/dev/null; then
          echo "Removed game plugin: $candidate"
          removed=$((removed + 1))
        else
          failed="$failed
  $candidate"
        fi
      fi
      ;;
  esac
}
if [ -f "$DATA_DIR/plugin-paths.txt" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] && remove_plugin "$line"
  done < "$DATA_DIR/plugin-paths.txt"
fi
# Fallback: the usual game folder, in case plugin-paths.txt is missing.
GAME="$HOME_DIR/Library/Application Support/Steam/steamapps/common/American Truck Simulator"
for dir in "$GAME/American Truck Simulator.app/Contents/MacOS/plugins" "$GAME/bin/win_x64/plugins"; do
  remove_plugin "$dir/ats_codriver.dylib"
  remove_plugin "$dir/ats_codriver.dll"
done
if [ -n "$failed" ]; then
  echo ""
  echo "The game plugin could not be removed (is American Truck Simulator running?)."
  echo "Close the game and delete this file by hand:"
  echo "$failed"
elif [ "$removed" -eq 0 ]; then
  echo "No game plugin was found (nothing to remove)."
fi

# 3. Map, voice and settings (default: keep).
if [ -d "$DATA_DIR" ]; then
  do_remove=no
  if [ "$ASSUME_YES" = 1 ]; then
    echo "Keeping the map, voice and settings (run without --yes to be asked)."
  else
    printf "Also delete the map built from your game, the downloaded voice and your settings? [y/N] "
    read -r answer
    case "$answer" in y|Y|yes|YES) do_remove=yes ;; esac
  fi
  if [ "$do_remove" = yes ]; then
    rm -rf "$DATA_DIR" && echo "Deleted $DATA_DIR"
  else
    echo "Kept $DATA_DIR (delete it by hand if you no longer want it)."
  fi
fi

# 4. Move the app to the Trash (default: yes).
if [ -n "$APP" ]; then
  do_trash=no
  if [ "$ASSUME_YES" = 1 ]; then
    do_trash=yes
  else
    printf "Move %s to the Trash? [Y/n] " "$APP"
    read -r answer
    case "$answer" in n|N|no|NO) ;; *) do_trash=yes ;; esac
  fi
  if [ "$do_trash" = yes ]; then
    moved=no
    if osascript -e "tell application \"Finder\" to delete POSIX file \"$APP\"" >/dev/null 2>&1; then
      moved=yes
      sleep 1
    fi
    if [ -d "$APP" ]; then
      # Finder sometimes reports success before it finishes, or is not allowed to
      # touch the folder: try once more, then tell the user what to do.
      if [ "$moved" = yes ] && osascript -e "tell application \"Finder\" to delete POSIX file \"$APP\"" >/dev/null 2>&1; then
        sleep 1
      fi
    fi
    if [ -d "$APP" ]; then
      echo "Could not move the app automatically. Drag it to the Trash: $APP"
    else
      echo "Moved the app to the Trash."
    fi
  fi
else
  echo "The app was not found next to this uninstaller (looked in /Applications too)."
fi

echo ""
echo "Logs are in $HOME_DIR/Library/Logs/ATS-Co-Driver.out.log (delete them if you like)."
echo "Done."
