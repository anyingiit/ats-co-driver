# ATS Co-Driver for macOS

Your tablet becomes the GPS and dashboard of your truck in American Truck Simulator.
Free and open source. This is the macOS (Apple Silicon) build.

## Requirements

- macOS 12 or newer on an Apple Silicon Mac (M1/M2/M3/M4...). Intel Macs are not supported by this build.
- American Truck Simulator from Steam (the **native macOS** build; the game runs as x86_64 under Rosetta 2).
- About 2 GB of free disk space: the map is built on your Mac from your own game files.

## Install

1. Unzip `ATS-Co-Driver-<version>-macOS.zip`. Inside: `ATS Co-Driver.app`, `Uninstall ATS Co-Driver.command`, `README-macOS.txt`.
2. Drag **ATS Co-Driver.app** into `/Applications` (or anywhere you like).
3. Open the app. macOS may warn that it is from an unidentified developer (this free app is not
   notarized by Apple): right-click the app and choose **Open** once, or run
   `xattr -dr com.apple.quarantine "/Applications/ATS Co-Driver.app"`.
4. The first start builds the map from your game files (a few minutes, once) and downloads the
   voice (about 60 MB). Progress is shown in your browser. Keep the app running while you play;
   closing it stops Co-Driver.
5. Start American Truck Simulator. The first time it asks about **advanced SDK features**: choose **OK**.
6. On your phone or tablet (same Wi-Fi), scan the QR code or open the address shown, then
   **Add to Home screen**. If macOS asks whether "node" may accept incoming network connections,
   allow it.

## Voice

- The bundled Piper voice engine speaks with the natural offline voice **Amy**.
- If Piper is not bundled, Co-Driver falls back to the macOS system voice
  (System Settings > Accessibility > Spoken Content). Dashboard devices keep their own voice.

## Uninstall

Quit ATS Co-Driver, then double-click **Uninstall ATS Co-Driver.command**. It:

- stops a running Co-Driver,
- removes the game plugin(s) the launcher installed (paths recorded in
  `~/Library/Application Support/ATS Co-Driver/plugin-paths.txt`),
- asks whether to delete the map, voice and settings (`~/Library/Application Support/ATS Co-Driver`),
- asks whether to move the app to the Trash.

Run it with `--yes` for a non-interactive uninstall that keeps the user data.

## Build from source

Requirements: Node.js 24, Xcode command line tools, a `npm install`ed copy of the
truckermudgeon/maps workspace in `src/`, the built native addons in
`src/packages/clis/parser/build/Release/`, the game plugin dylib in
`build/out/ats_codriver.dylib`, and a Node.js 24 distribution to bundle
(default `~/.local/node24`).

```sh
export PATH="$HOME/.local/node24/bin:$PATH"
node build/build-macos.mjs
```

That produces:

| Path | What it is |
| --- | --- |
| `dist/ATS-Co-Driver-<version>-macOS.zip` | the distributable zip (app + uninstaller + readme) |
| `dist/ATS Co-Driver.app` | the self-contained app while building (bundled Node.js, app bundle, Piper, plugin, icon, ad-hoc signature). It is removed after zipping so it cannot show up as a second "ATS Co-Driver" in Launchpad/Spotlight; pass `--keep-app` to keep it for a test. |
| `dist/Uninstall ATS Co-Driver.command` | the uninstaller |
| `dist/README-macOS.txt` | the readme shipped in the zip |

Build options: `--deps <dir>` (maps checkout), `--node <dir>` (Node.js distribution),
`--piper <dir>`, `--out <dir>`, `--no-piper`, `--no-piper-build`,
`--allow-missing-plugin`, `--no-zip`, `--keep-app`.

The macOS app icon is generated from `build/icon/icon-1024.png` (a full-bleed raster of
`site/assets/icon.svg`). Do not use `build/icon/raw.png` for macOS: it is a 600 px canvas with the
real 256 px Windows icon in its top-left corner.

### Piper voice engine

The official Piper macOS archives of release 2023.11.14-2 are unusable: the "aarch64" archive
contains x86_64 binaries and **neither** macOS archive ships the `.dylib` files Piper needs.
`build/macos/build-piper.sh` therefore builds Piper 1.2.0 from source for arm64 and assembles
a self-contained `build/tools/piper-mac/` (cached; `build/tools/` is gitignored). The script
also applies `build/macos/patches/`, a small backport that lets Piper load the current
`rhasspy/piper-voices` models, which now use multi-codepoint phonemes ("aɪ", "aʊ", ...).

```sh
bash build/macos/build-piper.sh        # one time; needs cmake (brew install cmake) + internet
node build/build-macos.mjs             # picks up build/tools/piper-mac automatically
```

If Piper is missing the build still succeeds and the app uses the macOS `say` voice.

## Layout of the bundle

```
dist/ATS Co-Driver.app/Contents/
  Info.plist                          com.maxvel.codriver, CFBundleExecutable "ATS Co-Driver"
  MacOS/ATS Co-Driver                 POSIX sh: execs Resources/node/node on Resources/app/launcher.mjs,
                                      stdout/stderr -> ~/Library/Logs/ATS-Co-Driver.out.log
  Resources/
    node/node                         bundled Node.js 24.23.0 (arm64) + LICENSE
    app/launcher.mjs                  first-start setup + starts the server
    app/server.mjs                    the Co-Driver server
    app/tools/{parser,generator}.mjs  map builder (runs once from the player's own game)
    app/native/{cityhash,gdeflate}.node
    app/web/                          dashboard web app
    app/maplibre/                     MapLibre GL JS
    app/plugin/ats_codriver.dylib     game plugin (x86_64, installed into ATS by the launcher)
    app/piper/                        Piper + espeak-ng-data + libespeak-ng/libpiper_phonemize/libonnxruntime
    app/resources/                    map-builder reference data
    icon.icns                         generated from build/icon/raw.png
    LICENSE.txt, THIRD-PARTY-NOTICES.txt
```

The app is ad-hoc signed (`codesign --force --deep --sign -`); there is no Apple Developer ID,
so the first launch needs right-click > Open (or the `xattr` command above).

## Troubleshooting

- **Logs:** `~/Library/Logs/ATS-Co-Driver.out.log` (stdout/stderr of Finder launches) and
  `~/Library/Application Support/ATS Co-Driver/logs/` (`launcher.log`, `server.log`,
  `map-*.log`, `plugin.log`).
- **"ATS Co-Driver is damaged and cannot be opened"**: Gatekeeper quarantine. Right-click > Open,
  or remove the quarantine attribute.
- **Tablet cannot connect**: both devices on the same Wi-Fi, and allow incoming connections for
  the app when the macOS firewall asks.
- **Game does not see the plugin**: the plugin lives in
  `American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib` and is loaded at
  game start; the game asks once about "advanced SDK features" (choose OK).

Not affiliated with or endorsed by SCS Software. American Truck Simulator is a trademark of
SCS Software. No game data is included: the map is built from your own copy of the game.
