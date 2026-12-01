# macOS port — shared working notes (lead)

Goal: port **ATS Co-Driver** (upstream is Windows-only) to **macOS (Apple Silicon)** on this real
machine, to 100% feature coverage and 100% usability, verified against the real installed ATS.

## Environment facts (verified)

- macOS 27.2.1, **arm64** Mac; Xcode/clang 21 installed (`xcode-select -p` = /Applications/Xcode.app/...).
  Rosetta is installed (the game is x86_64 and runs under it).
- **Node 24.23.0** at `~/.local/node24/bin/node` (npm 11.21.3). Use:
  `export PATH="$HOME/.local/node24/bin:$PATH"`. System node 23.9 is NOT enough.
- `src/` is the truckermudgeon/maps workspace; `npm install` has already been run
  (node_modules present; native addons built at
  `src/packages/clis/parser/build/Release/{cityhash,gdeflate}.node`).
- **ATS is installed and Steam is running**: game dir
  `~/Library/Application Support/Steam/steamapps/common/American Truck Simulator`
  → `American Truck Simulator.app/Contents/MacOS/amtrucks` (Mach-O x86_64, version 1.62.2.2, native mac build).
- Game plugin directory (does not exist yet, writable):
  `<gameDir>/American Truck Simulator.app/Contents/MacOS/plugins/`.
  The mac game loads **every loadable file** in it regardless of suffix (verified by the
  ets2-g29-ffb-macos project: only one copy per plugin or it loads twice).
- Game binary entitlements include `com.apple.security.cs.disable-library-validation`, so an
  ad-hoc signed dylib loads. Still: `xattr -d com.apple.quarantine` + `codesign -f -s -` the plugin.
- Game user data: `~/Library/Application Support/American Truck Simulator` (game.log.txt,
  `steam_profiles/<id>/controls_osx.sii` — note the **osx** controls file, not controls.sii).
- SCS SDK **1.17** official headers: `/tmp/dsh-research/sdk117/include` (MIT-style license,
  see sdk_license.txt). Vendor them into `src/plugin/sdk/`.
- Piper has official macOS binaries (2023.11.14-2):
  `https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_macos_aarch64.tar.gz`
  (and `_x64`). Network access works.
- The game's own log: `~/Library/Application Support/American Truck Simulator/game.log.txt`.
- The game **must not be launched by subagents**; the lead owns in-game testing.

## Chosen conventions (do not deviate without messaging lead)

- User data (HOME): `~/Library/Application Support/ATS Co-Driver`
  (override: env `CODRIVER_HOME`). Contains `map/{parser,gen,sprites}`, `logs`, `voice`, `data`.
- Plugin: source `src/plugin/codriver.cpp` (cross-platform, `#ifdef _WIN32` + POSIX path),
  vendored SDK in `src/plugin/sdk/include`, built by `src/plugin/Makefile`
  → artifact `build/out/ats_codriver.dylib` (**x86_64**, Mach-O dylib, ad-hoc signed).
  Install target: `<gameDir>/American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib`.
- Server/launcher: TypeScript in `src/packages/apps/codriver/`; mac-specific code in a new
  `platform.ts` module. Keep Windows code paths working.
- PC voice on mac: Piper (`<program>/piper/piper`) if present, else macOS `say` + `afplay`
  fallback. Device voice (browser speechSynthesis) unchanged.
- Distribution: `node build/build-macos.mjs` → `dist/ATS Co-Driver.app` (real .app bundle:
  `Contents/MacOS/ATS Co-Driver` shell launcher → bundled node → `Resources/app/launcher.mjs`),
  plus `dist/Uninstall ATS Co-Driver.command` and `dist/README-macOS.txt`.
  Windows `build/build.mjs` stays as is.
- Version string stays `1.0.4` unless lead says otherwise (in launcher.ts).

## Verification targets (whole project)

1. Plugin dylib builds x86_64, exports `scs_telemetry_init/shutdown` + `scs_input_init/shutdown`;
   self-test harness (no game) exercises telemetry JSON over HTTP+WS and input press/release.
2. Real in-game test: plugin loads in ATS (game.log), ws://127.0.0.1:25555/ws streams telemetry,
   /state returns live game data, dashboard shows the truck moving, voices speak.
3. Server: map built from the user's own game files, dashboard web UI loads, route planning works.
4. Launcher: finds game, installs plugin, builds map, downloads voice, starts server, opens browser.
5. Build: one command produces a working `dist/ATS Co-Driver.app` from source.

## Team protocol

- Lead: `lead`. Report milestones with `send_message({agent:"lead", ...})`; final answer is the report.
- Claim your shared task with team_task_update (action claim, expected_revision from team_task_get)
  before starting; complete it when acceptance criteria are met.
- Stay inside your write scope. Do not `git add/commit` (lead commits).
- Use the read/grep/glob tools for inspection; keep outputs small.
