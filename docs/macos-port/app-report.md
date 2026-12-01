# macOS port report — Co-Driver server + launcher

Status: **done and verified on this machine** for the server/launcher platform layer (task-2). The server and launcher run natively on
macOS against the real ATS 1.62.2.2 install and the real map data built from it; Windows code paths are
kept behind the same module.

Files touched (all inside the task write scope):

| file | change |
|---|---|
| `src/packages/apps/codriver/platform.ts` | **new** (471 lines): every OS-specific operation (folders, game discovery, plugin install + signing, game-running check, controls files, browser/finder, Piper path, PC voice engines) |
| `src/packages/apps/codriver/server.ts` | uses platform.ts for HOME / game docs / PC voice; the ~130 lines of PowerShell/Piper voice code moved into platform.ts; everything else (telemetry relay, tiles, routing, settings, dashboards) untouched |
| `src/packages/apps/codriver/launcher.ts` | mac paths + Steam discovery, .app bundle plugin install with xattr/codesign, controls_osx.sii profiles, pgrep game check, `open`, Piper path, platform voice label; Windows branches keep the old behaviour |
| `src/packages/apps/codriver/simulate-plugin.ts` | reads `CODRIVER_HOME/map/parser` through platform.userDataDir() instead of `~/Documents/ATS_Dashboard/mapdata/parser`; slight heading sway so the dashboard position feed can be exercised |
| `docs/macos-port/app-report.md` | this report |

## The platform layer (platform.ts)

Windows behaviour is the old code, moved verbatim; macOS gets native equivalents.

| export | Windows | macOS |
|---|---|---|
| `userDataDir()` | `%CODRIVER_HOME% ?? %LOCALAPPDATA%\ATS Co-Driver` | `$CODRIVER_HOME ?? ~/Library/Application Support/ATS Co-Driver` |
| `defaultGameDocs()` | `Documents\American Truck Simulator` (registry-redirected Documents honoured) | `~/Library/Application Support/American Truck Simulator` |
| `isAtsDir(d)` | base_map.scs + `bin/win_x64` | base_map.scs + `American Truck Simulator.app/Contents/MacOS/amtrucks` |
| `findGameDir(saved)` | saved → steam-locate → Program Files guesses | saved → steam-locate (verified working on mac; failures non-fatal) → `~/Library/Application Support/Steam/steamapps/common/American Truck Simulator` |
| `pluginArtifactName()` / `pluginInstallDir()` / `pluginInstallPath()` | `ats_codriver.dll` in `bin\win_x64\plugins` | `ats_codriver.dylib` in `American Truck Simulator.app/Contents/MacOS/plugins` |
| `finalizePluginInstall(dst)` | no-op | `xattr -d com.apple.quarantine` (ENOENT ignored) then `codesign -f -s -` |
| `pluginListNewline()` | `\r\n` | `\n` |
| `gameRunning()` | `tasklist /FI "IMAGENAME eq amtrucks.exe"` | `pgrep -x amtrucks` |
| `controlsFiles(gameDocs)` | profiles/steam_profiles `controls.sii` | both plus `controls_osx.sii` (the native game's file) |
| `openBrowser(url)` / `openFolder(dir)` | `cmd /c start` / `explorer.exe` | `open <url>` / `open <dir>` |
| `piperExePath(programDir)` | `<program>/piper/piper.exe` | `<program>/piper/piper` (both honour `CODRIVER_PIPER_EXE`) |
| `createPcTts()` | Piper + one long-running PowerShell System.Speech process (same script/protocol as before) | Piper + `afplay`, else `say` + `afplay` |

macOS PC voice details:

- **Piper** (<program>/piper/piper, or CODRIVER_PIPER_EXE): same CLI (`--model --output_dir --length_scale --quiet`),
  wav paths parsed from stdout, the existing `wavPrepare` volume scaling is unchanged, playback is `afplay` with
  the existing duration-based queue (a new urgent line kills the playing `afplay` and clears the queue, matching
  the Windows SoundPlayer behaviour).
- **say fallback** (no Piper executable / no Piper model): serialized queue, one `say -o <aiff>` then
  `afplay -v <volume/100>` at a time; settings rate 0 maps to 175 wpm via `160 + rate * 15`; urgent messages kill
  the current `say`/`afplay` process and clear the queue.
- **Voice list** (`/api/voices`): Piper models first ("Piper: en_US-amy-medium"), then the macOS voices parsed from
  `say -v ?` (183 unique voices on this machine). `say -v ?` runs synchronously at startup (lead's follow-up fix)
  so the first settings request already sees them.

## Required macOS behaviour — where it is implemented

- HOME for server + launcher + plugin log agree: `~/Library/Application Support/ATS Co-Driver`
  (override `CODRIVER_HOME`). The plugin itself writes `<HOME>/logs/plugin.log` and the server/launcher write
  into the same folder (observed).
- Game user data = `~/Library/Application Support/American Truck Simulator`; the game clock / mounted DLC
  detection reads `game.log.txt` from there (mac log format uses forward-slash absolute paths and is parsed).
- Game discovery: saved folder → steam-locate → mac Steam fallback; isAtsDir accepts the .app layout.
- Dashboard-button fix patches `steam_profiles/<id>/controls_osx.sii` (and `profiles/*/controls.sii` /
  `controls.sii`) with the same mix regex and keeps the `.codriver-backup` one-time backup; skipped when the
  game is running.
- Plugin install into the .app bundle, then xattr + ad-hoc codesign; `plugin-paths.txt` uses newline on POSIX;
  EPERM/EACCES tells the user about System Settings > Privacy & Security > App Management (no PowerShell
  elevation on mac); game-running uses pgrep.
- Browser / log folder use `open`.
- PC voice: all three `settings.voice.output` modes work ('pc' Piper→say fallback, 'device', 'off').
- Everything else in server.ts is platform-neutral and was exercised unchanged: telemetry relay
  ws://127.0.0.1:25555/ws, on-the-fly tiles, routing over the parsed graph, settings, dashboards.

## Verification environment

- macOS 27.2.1, arm64; Node v24.23.0 at `~/.local/node24/bin`; ATS 1.62.2.2 native mac build (x86_64 under Rosetta).
- Map data built by the lead from the real game files at
  `~/Library/Application Support/ATS Co-Driver/map/{parser,gen,sprites}` (270 MB parser / 68 MB gen / 2.5 MB sprites,
  stamp fingerprint 27ca33457c2ac10c, builder 1.0.4); DLCs mounted by the game: ARIZONA NEVADA (15/70 guards).
- Piper runtime built by build-dev at `build/tools/piper-mac/` (arm64 piper + libespeak-ng.1.dylib +
  libpiper_phonemize.1.dylib + libonnxruntime.1.14.1.dylib + espeak-ng-data); Amy model at
  `~/Library/Application Support/ATS Co-Driver/voice/en_US-amy-medium.onnx`.
- The real game plugin dylib: `build/out/ats_codriver.dylib` sha256 `c332d677769987f8128882367ad4d563c831c0c05f038fcc5d891edb4eb70612`.

## Verification

### 1. Compile / typecheck

~~~bash
cd src
node_modules/.bin/tsc -p packages/apps/codriver/tsconfig.json                     # server.ts + platform.ts
node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target esnext --module esnext \
  --moduleResolution node --esModuleInterop --allowSyntheticDefaultImports \
  packages/apps/codriver/launcher.ts packages/apps/codriver/platform.ts \
  packages/apps/codriver/simulate-plugin.ts
~~~

Result: no errors (the only project error is unrelated, in the team's in-progress navigation library:
`packages/apis/navigation/domain/auth/verify-reconnect.ts: Cannot find name 'CryptoKey'`).

### 2. Platform checks (direct)

~~~bash
cd src && node_modules/.bin/tsx /tmp/platform-probe.ts
~~~

~~~
userDataDir: /Users/user_laptop/Library/Application Support/ATS Co-Driver
defaultGameDocs: /Users/user_laptop/Library/Application Support/American Truck Simulator
isAtsDir(game): true
isAtsDir(/tmp): false
gameRunning(): false
controlsFiles: [ '.../steam_profiles/44614C694765/controls_osx.sii' ]
pluginArtifactName: ats_codriver.dylib
pluginListNewline: "\n"
piperExePath: /program/piper/piper
nativeVoiceLabel: macOS voice
findGameDir(): /Users/user_laptop/Library/Application Support/Steam/steamapps/common/American Truck Simulator
~~~

`findGameDir()` also finds the game with steam-locate removed (the non-fatal fallback path).

### 3. Server against the real map data (real game plugin)

~~~bash
cd src
CODRIVER_HOME="$HOME/Library/Application Support/ATS Co-Driver" CODRIVER_PORT=8091 \
  node_modules/.bin/tsx packages/apps/codriver/server.ts
~~~

Server log (real game plugin was running at the time; connected as a client to ws://127.0.0.1:25555/ws):

~~~
loading map + graph data (takes a minute)...
map DLCs mounted by the game: ARIZONA NEVADA; 15/70 guards enabled
map data ready in 3 s: 66656 graph nodes, 571 service areas
tiles ready
action spots: 7629 (company 5598, fuel 1299, service 108, sleep 624)
ATS Co-Driver ready: open http://192.168.3.3:8091 on your phone/tablet
connected to game plugin
~~~

HTTP checks against that server:

| request | result |
|---|---|
| `GET /` | 200, 7595 bytes dashboard HTML |
| `GET /connect` | 200 |
| `GET /api/connect` | 200 `{"urls":["http://192.168.3.3:8091"],"plugin":true}` |
| `GET /api/meta` | 200 bounds + mapMPerGameM 19.755 + laneM 4.5 |
| `GET /api/mapdlc` | 200 `{"owned":["ARIZONA","NEVADA"],"detected":true,"mode":"owned"}` |
| `GET /api/cities` | 200, 4516 bytes |
| `GET /tiles/6/12/25.pbf` | 200, 66560 bytes |
| `GET /sprites.json` / `/maplibre/maplibre-gl.js` | 200 (37721 / 1022148 bytes) |
| `GET /api/voices` | 200 — macOS say voices (Piper added when the Piper runtime is present) |
| dashboard WS `/ws` | received `hello` + `state` messages |

### 4. Server + simulated plugin (no game): dashboard WS, tiles, routing, suggestions

The fake plugin serves ws://127.0.0.1:25555/ws with a truck near Bakersfield, 20 % fuel and a job to
Fresno; the real server runs against the real map data.

~~~bash
cd src
export CODRIVER_HOME="$HOME/Library/Application Support/ATS Co-Driver"
export CODRIVER_PIPER_EXE=/Users/user_laptop/Workspace/ats-co-driver/build/tools/piper-mac/piper
CODRIVER_PORT=8093 node_modules/.bin/tsx packages/apps/codriver/simulate-plugin.ts &
CODRIVER_PORT=8093 node_modules/.bin/tsx packages/apps/codriver/server.ts
~~~

Measured with a websocket client and fetch:

~~~
WS types over 2.6 s: {"hello":1,"state":26,"pos":26}          # 10 Hz state + position feed
WS state: connected=true, game="ats 1.61 (simulated)", lngLat≈[-119.045,35.347], fuelPct=20,
          planStops=["Aron, Fresno"], nav.next=2, timing=true
GET /api/route      -> 200 {dest:"Aron, Fresno", stops:1, linePoints:308, steps:12,
                            distanceM:170399, durationS:6930}
POST /api/route (add "Bakersfield stop") -> 200 {stops:["Bakersfield stop","Aron, Fresno"], linePoints:401}
POST /api/route (replace, Fresno)        -> 200 {dest:"Fresno test destination", distanceM:170399, steps:12}
DELETE /api/route   -> 200 (back to the job route)
GET /api/search?q=fresno -> 200, 14 results (city FRESNO + companies)
POST /api/suggest (fuel) -> 200 {"name":"Fuel + rest stop","distance":55915}
GET /api/voices     -> 200, 184 entries, first = "Piper: en_US-amy-medium" (then the say voices)
GET /tiles/6/12/25.pbf -> 200, 66560 bytes
~~~

Server log excerpt:

~~~
route: 1.Aron, Fresno · 106 game mi, 12 steps, 4 fuel/rest stops along (24 ms)
suggest fuel: Fuel + rest stop 34.8 game mi, detour 23 min
voice: Fuel at 20 percent. A fuel station, about 23 minutes extra, tap Add to route to go there.
route: 1.Bakersfield stop → 2.Aron, Fresno · 120 game mi, 19 steps, 4 fuel/rest stops along (12 ms)
~~~

### 5. PC voice on macOS

**5.1 Piper CLI directly** (same invocation as platform.ts):

~~~bash
echo "In 400 feet, keep right towards I 5 North, Burlington." |
  build/tools/piper-mac/piper --model "$HOME/Library/Application Support/ATS Co-Driver/voice/en_US-amy-medium.onnx" \
    --output_dir /tmp/piper-test --length_scale 1.0 --quiet
# -> /tmp/piper-test/1796146279861763000.wav
file /tmp/piper-test/*.wav   # RIFF ... WAVE audio, Microsoft PCM, 16 bit, mono 22050 Hz
afplay -v 0.03 /tmp/piper-test/*.wav   # exit 0
~~~

**5.2 Piper through the server** (`POST /api/voice/test`, settings.voice.output='pc'):

~~~
POST /api/voice/test -> 200
piper process: .../build/tools/piper-mac/piper --model .../voice/en_US-amy-medium.onnx
               --output_dir /var/folders/.../T/ats-codriver-voice --length_scale 0.96 --quiet
wav synthesized during playback: /var/folders/.../T/ats-codriver-voice/1796146529042785000.wav
afplay process: afplay /var/folders/.../T/ats-codriver-voice/1796146529042785000.wav
afinfo: File type WAVE, 1 ch, 22050 Hz, Int16   (captured copy: /tmp/piper-voice-evidence.wav)
server log: voice: In a quarter mile, keep right towards I 5 North, Burlington. Use the two right lanes.
~~~

(macOS `os.tmpdir()` is `/var/folders/…/T`, not `/tmp` — the first check looked in `/tmp` and missed the
files; the corrected check is the one above.)

**5.3 say fallback** (Piper executable absent): `createPcTts` lists only the macOS voices, `speak()` runs
`/usr/bin/say -r 175 -o .../say-<pid>-<n>.aiff -- <text>` then `/usr/bin/afplay -v 0.90 <file>`; verified
directly (say exit 0, afplay exit 0) and by the lead's own test (say + Samantha produced an AIFF and played).

**5.4 Device mode**: with `voice.output='device'` (PUT /api/settings), `POST /api/voice/test` sends a
`{type:'say', text, urgent:true, rate, volume}` message to the dashboard websocket and plays nothing locally
(observed 1 say message, PC audio processes untouched); settings restored to 'pc'.

**5.5 Queue / urgent semantics**: the phrase/timing logic is unchanged (still in server.ts). The Piper player
keeps the duration-based queue (new lines queue until the current wav's duration + 250 ms) and an urgent line
clears the queue and replaces a playing wav; the say fallback has a serialized queue and kills the current
say/afplay process on urgent. The macOS players also stop the previous `afplay` when a new wav starts
(matching the Windows SoundPlayer behaviour).

### 6. Launcher

**6.1 Happy path with the real game folder** (real game closed; plugin was deleted first to exercise the install
path; a fake `open` in PATH recorded the browser/Finder calls; the source tree has no bundled `server.mjs`, so a
test-only shim in the temp program dir ran server.ts — the distributed app has the real bundled server.mjs):

~~~bash
node src/node_modules/tsx/dist/cli.mjs /tmp/cd-prog/launcher.ts   # CODRIVER_PORT=8092, real HOME
~~~

Setup page state transitions (this profile already has the plugin semantical bindings, so the controls patch is
a no-op; see 6.4 for the write path):

~~~
[game]   ok  /Users/.../steamapps/common/American Truck Simulator
[plugin] ok  Installed. If macOS asks whether Co-Driver may change the game, choose Allow
[map]    ok  Up to date
[voice]  ok  Amy is ready             (model already there: download skipped)
[server] run Loading the map (about a minute)…
~~~

Artifacts and follow-ups:

~~~
installed plugin:  .../American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib
installed sha:     c332d677769987f8128882367ad4d563c831c0c05f038fcc5d891edb4eb70612  (== build/out)
codesign:          Identifier=ats_codriver-… Format=Mach-O thin (x86_64)      (ad-hoc signature)
xattr -l:          com.apple.provenance (no com.apple.quarantine)
plugin-paths.txt:  one line, ends with "\n" (POSIX newline)
open calls:        open http://localhost:8092/
                   open /Users/.../ATS Co-Driver/logs
~~~

The launcher-started server then logged `loading map + graph data`; §6.5 shows a launcher-started server answering the dashboard/API requests.

**6.2 Game discovery**: with steam-locate unavailable (test program dir has no node_modules), `findGameDir` logged
the failure and found the same folder through the macOS Steam fallback — discovery failures are non-fatal.

**6.3 EPERM/EACCES message**: a fake game folder whose `plugins` directory is not writable produced exactly:

~~~
[plugin] fail macOS blocked access to the game folder. Allow Co-Driver under System Settings >
              Privacy & Security > App Management, then start Co-Driver again.
~~~

(no PowerShell/cmd elevation was attempted; the game folder was left untouched.)

**6.4 controls_osx.sii patch write path** (fixture game docs, game closed). The real profile already contains
`semantical.<control>?0` on its default bindings, so the launcher reports a no-op there. To exercise the write
path, two copies of the real controls file had the plugin hooks removed for engine / light / wipers (as if the
player had rebound those controls) and were pointed at with `CODRIVER_GAME_DOCS`:

~~~
before:  293 semantical entries in each file
[plugin] ok Already installed. Dashboard buttons enabled for 6 controls (2 profiles)
controls: enabled 3 dashboard buttons in /tmp/fake-gamedocs/profiles/LOCALPROFILE/controls.sii
controls: enabled 3 dashboard buttons in /tmp/fake-gamedocs/steam_profiles/TESTPROFILE/controls_osx.sii
after:   296 semantical entries, e.g. mix engine `... | semantical.engine?0`
backup:  <file>.codriver-backup created (44971 bytes, still 293 semantical = the untouched original)
~~~

**6.5 Voice download failure** (fresh `CODRIVER_HOME` whose `voice/` folder is not writable, so the 60 MB Amy
download fails the way it would with no internet or a full disk):

~~~
[voice]  run  Downloading from the Piper voice library (60 MB)…
[voice]  warn Couldn't download (EACCES: permission denied, open '…/en_US-amy-medium.onnx.json.part'),
              the macOS voice is used for now
[server] run  Loading the map (about a minute)…
[server] ok   Running
~~~

The launcher continued, the server came up on the same port and the voice test then used the macOS fallback:
~~~bash
say -r 175 -o /var/folders/…/T/ats-codriver-voice/say-3285-0.aiff -- In a quarter mile, keep right towards I 5 North, Burlington. …
~~~
(`GET /` -> 200, `/api/connect` -> JSON, `/api/voices` -> macOS voices only.) `download()` was also hardened
while testing so a write/network failure becomes this warning instead of a hang or a crash.

### 7. No Windows-only programs are spawned on macOS

`ps` showed no `powershell.exe`, `cmd.exe`, `tasklist`, `reg` or `explorer.exe` while server, launcher and
voice ran; the only child processes observed are `say`, `afplay`, `piper` and `open`. (Code review: those commands
only exist in `if (isWindows)` branches.)

## Notes / follow-ups

- The official rhasspy/piper macOS tarballs (2023.11.14-2) are broken: they do not contain
  libespeak-ng.1.dylib / libpiper_phonemize.1.dylib / libonnxruntime.1.14.1.dylib (and the "aarch64" tarball's
  binary is x86_64). build-dev source-built a working arm64 Piper 1.2.0 into `build/tools/piper-mac/`; the mac
  distribution ships that. macOS quality of voice: Piper (Amy) when the runtime+model are present, otherwise the
  built-in `say` voices — both paths verified.
- Lead's follow-up edits to platform.ts are included here: the `say -v ?` voice list is now filled synchronously
  at startup (first `/api/voices` includes the macOS voices) and the unused `execFile` import was removed.
- Launcher fixes made while testing: `download()` now reports write/network failures as a setup-page warning
  instead of hanging/crashing; the controls hint is not appended after a failed plugin step; the launcher also
  honours `CODRIVER_GAME_DOCS` (same testing hook the server has).
- Running the launcher from the source tree needs a `server.mjs` next to it (the packaged app has the bundled
  one). The test used a shim that runs server.ts through tsx; no product code depends on it.
- Independent cross-check: the lead's final in-game test with the packaged .app (port 8080, real ATS plugin,
  real game running) confirmed live telemetry and both mac voice engines (Piper WAV played via afplay,
  say + Samantha AIFF played via afplay).
- Source control: no commits made (lead commits); `src/plugin/**`, `build/**` and the game bundle were not edited.

## Reproduction quick reference

~~~bash
export PATH="$HOME/.local/node24/bin:$PATH"
cd src
# server (real map data, Piper voice)
CODRIVER_HOME="$HOME/Library/Application Support/ATS Co-Driver" \
CODRIVER_PIPER_EXE="$PWD/../build/tools/piper-mac/piper" CODRIVER_PORT=8093 \
  node_modules/.bin/tsx packages/apps/codriver/server.ts
# fake plugin, in another shell
CODRIVER_PORT=8093 node_modules/.bin/tsx packages/apps/codriver/simulate-plugin.ts
# open http://127.0.0.1:8093/ ; POST /api/voice/test ; GET /api/route
~~~
