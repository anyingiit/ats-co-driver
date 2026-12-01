# macOS port — build report

Status: **done — built and verified end-to-end**. `node build/build-macos.mjs` produces a self-contained
`dist/ATS Co-Driver.app` (double-clickable, bundled Node.js 24 arm64), plus
`dist/Uninstall ATS Co-Driver.command`, `dist/README-macOS.txt` and
`dist/ATS-Co-Driver-1.0.4-macOS.zip`.
The launcher/server inside the bundle were smoke-tested from the built app (see "Verification") and
the lead's full integration test against the real game passed (launcher → plugin installed →
map up to date → voice ready → server loaded map → plugin connected, `/api/connect` `plugin:true`,
dashboard + tiles working).

## Build environment (this machine)

| | |
| --- | --- |
| macOS | 27.2.1, arm64 (Apple Silicon) |
| Node.js | 24.23.0, `~/.local/node24` (system node 23.9 is not enough) |
| Xcode CLT | clang 21 (`sips`, `iconutil`, `codesign`, `ditto`, `plutil` are macOS tools) |
| maps workspace | `src/` (truckermudgeon/maps, `npm install` done, native addons built) |
| game plugin | `build/out/ats_codriver.dylib` — x86_64 Mach-O, sha256 `c332d677769987f8128882367ad4d563c831c0c05f038fcc5d891edb4eb70612` |
| Piper runtime | `build/tools/piper-mac/` (built once by `build/macos/build-piper.sh`, gitignored) |

## Build

```sh
export PATH="$HOME/.local/node24/bin:$PATH"
node build/build-macos.mjs
```

Full first build (everything except the one-time Piper source build): **8.7 s**.

Options: `--deps <dir>` (maps checkout with node_modules, default `src`),
`--node <dir>` (Node.js distribution to bundle, default `~/.local/node24`),
`--piper <dir>`, `--out <dir>` (default `dist`), `--no-piper`,
`--no-piper-build`, `--allow-missing-plugin`, `--no-zip`.

Build result (evidence from the build log):

```
ATS Co-Driver 1.0.4 - macOS build
== Bundling TypeScript entry points
   bundled launcher: 0.0 MB        (launcher.mjs        49,992 bytes)
   bundled server: 0.9 MB          (server.mjs         924,552 bytes)
   bundled parser: 1.5 MB          (tools/parser.mjs 1,458,636 bytes)
   bundled generator: 2.6 MB       (tools/generator.mjs 2,571,567 bytes)
== Copying assets
   plugin: Mach-O 64-bit dynamically linked shared library x86_64
   using cached Piper: .../build/tools/piper-mac
   piper: Mach-O 64-bit executable arm64
   node: Mach-O 64-bit executable arm64
== Writing app bundle
   icon: 0.1 MB
== Signing (ad-hoc) and verifying
   signed 8 Mach-O files
   codesign -v --deep --strict: OK
   Info.plist: OK
   bundled piper: runs
== Zipping
   zip: dist/ATS-Co-Driver-1.0.4-macOS.zip (56.5 MB)
== Done
   dist/ATS Co-Driver.app  178.6 MB (node 122.2 MB, app 55.9 MB, piper 40.7 MB, web 0.2 MB)
   built in 8.7 s
```

The build writes through `build/macos/` templates:

| file | role |
| --- | --- |
| `build/macos/Info.plist` | bundle plist, `__VERSION__` substituted at build time |
| `build/macos/launcher.sh` | becomes `Contents/MacOS/ATS Co-Driver` |
| `build/macos/uninstall.command` | becomes `dist/Uninstall ATS Co-Driver.command` |
| `build/macos/README-macOS.txt` | becomes `dist/README-macOS.txt` |
| `build/macos/build-piper.sh` | one-time Piper source build, output cached in `build/tools/piper-mac` |
| `build/macos/patches/` | multi-codepoint-phoneme backports for Piper / piper-phonemize |

## Bundle layout (as required by launcher.ts → PROGRAM_DIR = Resources/app)

```
dist/ATS Co-Driver.app/Contents/
  Info.plist                 com.maxvel.codriver, CFBundleExecutable "ATS Co-Driver",
                             LSUIElement false, NSHighResolutionCapable true, LSMinimumSystemVersion 12.0
  PkgInfo                    APPL????
  MacOS/ATS Co-Driver        #!/bin/sh; execs Resources/node/node Resources/app/launcher.mjs,
                             stdout/stderr -> ~/Library/Logs/ATS-Co-Driver.out.log (previous run -> .log.old)
  Resources/
    app/launcher.mjs         49,992 B
    app/server.mjs           924,552 B
    app/tools/parser.mjs     1,458,636 B
    app/tools/generator.mjs  2,571,567 B
    app/native/{cityhash,gdeflate}.node   arm64 Mach-O
    app/web/                  dashboard (app.js, css, html, widgets, manifest, icon.svg)
    app/maplibre/             maplibre-gl.js + maplibre-gl.css
    app/plugin/ats_codriver.dylib         x86_64 Mach-O, sha256 c332d677...
    app/piper/                piper (arm64) + libespeak-ng.1.dylib + libpiper_phonemize.1.dylib
                              + libonnxruntime.1.14.1.dylib + espeak-ng-data/ + LICENSE.md
    app/resources/            8.4 MB map-builder reference data
    node/node                 Node.js v24.23.0 arm64 (117 MB) + LICENSE
    icon.icns                 generated from build/icon/raw.png with sips + iconutil
    LICENSE.txt (GPL-3.0), THIRD-PARTY-NOTICES.txt (generated)
```

Everything the launcher spawns uses `process.execPath`, which is the **bundled** Node.js
because the shell start script `exec`s it — verified with `ps` while running:

```
dist/..."/Contents/Resources/node/node .../Resources/app/launcher.mjs
dist/..."/Contents/Resources/node/node --max-old-space-size=12288 .../Resources/app/server.mjs
```

## Verification

### Types and signature

```sh
$ file "dist/ATS Co-Driver.app/Contents/Resources/node/node"
  Mach-O 64-bit executable arm64
$ file "dist/ATS Co-Driver.app/Contents/Resources/app/plugin/ats_codriver.dylib"
  Mach-O 64-bit dynamically linked shared library x86_64
$ file "dist/ATS Co-Driver.app/Contents/Resources/app/piper/piper"
  Mach-O 64-bit executable arm64
$ codesign -v --deep --strict "dist/ATS Co-Driver.app" && echo OK
  OK
$ codesign -dv "dist/ATS Co-Driver.app"
  Identifier=com.maxvel.codriver
  CodeDirectory ... flags=0x2(adhoc)
  Signature=adhoc
$ plutil -lint "dist/ATS Co-Driver.app/Contents/Info.plist"
  ...: OK
```

### Isolated app smoke test (bundled node → launcher → server)

Run on `127.0.0.1:8092` with a separate `CODRIVER_HOME=/tmp/ats-smoke-home`
(`map/` and `voice/` symlinked to the real user data), `CODRIVER_NO_PLUGIN=1`
`CODRIVER_NO_BROWSER=1` so it cannot disturb the installed game/plugin:

```
launcher PID=95607
real server ready after 8 s
--- GET /api/connect ---
{"urls":["http://192.168.3.3:8092"],"plugin":true}
status=200 type=application/json
--- GET / ---
status=200 bytes=7595 type=text/html; charset=utf-8
<title>ATS Co-Driver</title>
--- static + api ---
manifest=200   app.js=200   map.css=200   voices=200
--- launcher/home logs ---
17:38:09 [game] ok /Users/.../Steam/steamapps/common/American Truck Simulator
17:38:09 [plugin] skip Skipped (test run)
17:38:09 [map] ok Up to date
17:38:09 [voice] ok Amy is ready
17:38:15 [server] ok Running
--- ~/Library/Logs/ATS-Co-Driver.out.log (the Finder-launch log) ---
17:38:15 ATS Co-Driver ready: open http://192.168.3.3:8092 on your phone/tablet
17:38:15 [server] ok Running
```

The same app was then run by the lead against the real game: plugin installed into
`American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib`, map skipped
(up to date), server loaded the map in 3–4 s, the game plugin connected ~2 s after game start,
`/api/connect` returned `plugin:true`, dashboard HTML + map tiles served.

### Piper voice engine

`build/tools/piper-mac/piper` (arm64, self-contained) synthesises the current
`en_US-amy-medium` voice model:

```sh
$ printf 'In 500 feet, turn right onto Interstate 5 North.\n' | \
    build/tools/piper-mac/piper --model /tmp/voice/en_US-amy-medium.onnx \
      --output_dir /tmp/piper-out --length_scale 1 --quiet
/tmp/piper-out/....wav
$ afinfo /tmp/piper-out/*.wav | head -5
  File type ID: WAVE   Data format: 1 ch, 22050 Hz, Int16   estimated duration: 4.70 sec
```

### Uninstaller

Tested in an isolated fake `HOME` (`/tmp/ats-uninstall-test2`) so it could not
touch the real install: it removed the recorded plugin and the game-folder plugin, kept the user
data with `--yes`, and moved the app bundle to the Trash. The real game plugin was
untouched (sha256 still `c332d677…`). Interactive mode asks `[y/N]` for the data and
`[Y/n]` for trashing the app.

### Zip

```
$ unzip -l dist/ATS-Co-Driver-1.0.4-macOS.zip | head
  ATS Co-Driver 1.0.4/Uninstall ATS Co-Driver.command
  ATS Co-Driver 1.0.4/README-macOS.txt
  ATS Co-Driver 1.0.4/ATS Co-Driver.app/...
  (970 entries, 178.7 MB uncompressed, 56.5 MB zip)
$ shasum -a 256 dist/ATS-Co-Driver-1.0.4-macOS.zip
  e5bef254d522517a5d58ac3633e5fb9add671127d8260d40e13a75586c6353df
```

## Final clean rebuild (from the final source tree)

Done by the lead after all port changes landed:

```sh
make -C src/plugin clean mac      # plugin dylib -> build/out/ats_codriver.dylib (x86_64)
rm -rf dist
node build/build-macos.mjs        # -> dist/ATS Co-Driver.app etc.
```

- build succeeded, `codesign -v --deep --strict` OK, app bundle launched from
  `~/Applications/ATS Co-Driver.app` via Finder (`open`): server up in 7 s, `GET /` 200,
  `/api/connect` OK, game plugin connected.
- `Uninstall ATS Co-Driver.command --yes`: stopped the app, removed the game plugin, kept the user
  data, moved the app to the Trash.
- Reinstalled app + plugin: plugin sha256 `c332d677…` in the game's
  `American Truck Simulator.app/Contents/MacOS/plugins/`.
- Current `dist/`: `ATS Co-Driver.app` (172 MB on disk), `ATS-Co-Driver-1.0.4-macOS.zip`
  (56,520,952 bytes, sha256 `e5bef254d522517a5d58ac3633e5fb9add671127d8260d40e13a75586c6353df`),
  `Uninstall ATS Co-Driver.command` (755), `README-macOS.txt`.

## The Piper problem (important finding)

The task's original plan was to take the official macOS Piper binary from
`https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_macos_aarch64.tar.gz`.
That artifact is **broken for this use** (verified here):

1. `file piper` on the "aarch64" archive says `Mach-O 64-bit executable x86_64` —
   the archive contains x86_64 binaries (both macOS archives are the same x86_64 build).
2. Neither macOS archive ships the required dylibs. Running it fails immediately:

```
dyld[...]: Library not loaded: @rpath/libespeak-ng.1.dylib
  Referenced from: .../build/tools/piper-mac/piper
  Reason: tried: '/usr/local/lib/libespeak-ng.1.dylib' (no such file), '/usr/lib/...' (no such file)
```

   The tarball only contains a `libonnxruntime.dylib.dSYM` debug-symbol bundle, not the dylib
   itself (the release packaging only copies `*.dll` / `*.so*` dependencies, not `*.dylib`).

**Fix:** `build/macos/build-piper.sh` builds Piper 1.2.0 from source for arm64:

- Piper tag `2023.11.14-2` (the CLI the server expects: `--model`, `--output_dir`,
  `--length_scale`, `--quiet`; lines of text on stdin, .wav paths on stdout).
- piper-phonemize `master` (builds its pinned eSpeak NG), ONNX Runtime **1.14.1** from the
  `Microsoft.ML.OnnxRuntime` NuGet package (the official GitHub release URLs for
  ORT 1.14.x macOS binaries returned 404 from this network; the NuGet package contains both the
  headers in `build/native/include/` and the arm64 `libonnxruntime.dylib`).
- assembles `build/tools/piper-mac/{piper,libespeak-ng.1.dylib,libpiper_phonemize.1.dylib,libonnxruntime.1.14.1.dylib,espeak-ng-data/,LICENSE.md}`,
  rewrites install names to `@rpath/...` with `@loader_path` and ad-hoc signs everything.
- applies `build/macos/patches/`: the 2023 Piper sources only accept single-codepoint phonemes,
  but the current `rhasspy/piper-voices` models (e.g. `en_US-amy-medium`, repo updated
  2026-12) use multi-codepoint phonemes (`aɪ`, `aʊ`, `ɔɪ`, `eɪ`, `oʊ`) in their
  `phoneme_id_map`, which the unpatched binary rejects with
  `Phonemes must be one codepoint (phoneme id map)`. The patch adds a multi-phoneme map to
  piper-phonemize and matches it longest-first when converting phonemes to ids (old voices keep
  working unchanged).

`build/build-macos.mjs` builds Piper automatically when `build/tools/piper-mac` is
missing (`--no-piper-build` to skip, `--no-piper` for no voice engine at all). If Piper
cannot be built the app still works and the server falls back to the macOS `say` voice.

## Notes / limitations

- The app is **ad-hoc signed** (`codesign --force --deep --sign -`), not notarized: on another
  Mac the first launch needs right-click → Open (or `xattr -dr com.apple.quarantine`).
  Documented in README-macOS.txt / README-macOS.md.
- Build is **arm64 only**: bundled Node.js and Piper are arm64; the game and the plugin are x86_64
  and run under Rosetta (the plugin is copied unchanged).
- `build/tools/` (Piper runtime + its sources/NuGet cache) and `dist/` are gitignored;
  `build/macos/` (templates, patches, build-piper.sh) is source.
- The Finder start script keeps the previous log as `ATS-Co-Driver.out.log.old` and writes
  the current launch to `~/Library/Logs/ATS-Co-Driver.out.log`.
- Reproducing from scratch: `bash build/macos/build-piper.sh` needs `cmake`
  (`brew install cmake`) and internet (Piper/piper-phonemize/ONNX Runtime downloads); everything
  else needs only Node.js 24 + Xcode CLT.

## Files added/changed for the port

| path | contents |
| --- | --- |
| `build/build-macos.mjs` | the macOS build script |
| `build/macos/{Info.plist,launcher.sh,uninstall.command,README-macOS.txt}` | app bundle templates |
| `build/macos/build-piper.sh` | reproducible Piper arm64 source build |
| `build/macos/patches/*.patch` | multi-codepoint phoneme backport |
| `docs/macos-port/build-report.md` | this report |
| `docs/macos-port/README-macOS.md` | macOS user/build documentation |
| `README.md` | new "macOS" section, macOS build line |
| `.gitignore` | ignore `build/tools/` |
| `dist/` (gitignored) | `ATS Co-Driver.app` (only while building / with `--keep-app`),
  `Uninstall ATS Co-Driver.command`, `README-macOS.txt`, `ATS-Co-Driver-1.0.4-macOS.zip` |

## Update 2026-12-02 (after the first report)

- **App icon fixed.** The first build generated `icon.icns` from `build/icon/raw.png`, which is a 600 px
  canvas with the real 256 px icon in the top-left corner — the mac app showed a small badge on a white
  tile. The icon is now generated from `build/icon/icon-1024.png`, a full-bleed raster of the original
  `site/assets/icon.svg`, and the build fails-over loudly if that source is missing. Rebuilt, reinstalled and
  verified (`iconutil` extraction matches the vector design).
- **No duplicate app in Launchpad/Spotlight.** There were two causes: (1) the unpacked build product
  `dist/ATS Co-Driver.app` was registered by the system; it is now removed after zipping by default
  (`--keep-app` keeps it) and the old copy was unregistered/deleted. (2) A stale LaunchServices record for
  `~/.Trash/ATS Co-Driver.app` (left by the earlier uninstaller test) kept showing the same icon; it was
  unregistered with `lsregister -u` and the installed app re-registered. `lsregister -dump` now has exactly
  one `ATS Co-Driver.app` registration and `mdfind` returns the installed path once.
- **Live driving verified** with the user's real save (profile DaLiGe, level 13): plugin `/state`
  `paused:false` with 42 channels, dashboard WebSocket `connected:true`, live gauges/fuel/map. See
  `VERIFICATION.md` section 2 and `screenshots/dashboard-live-real-game.png`.
- Rebuild after these changes: `node build/build-macos.mjs` -> zip 56.6 MB, codesign OK.
