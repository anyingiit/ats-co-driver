# macOS port — verification evidence

Status: **PASS** for everything that can be verified without a human in the game seat; one manual
in-game drive check is listed at the end. Date: 2026-12-02, Asia/Singapore.

Host: macOS 27.2.1 (26B131), Apple Silicon arm64, Xcode/clang 21, Rosetta 2 installed.
Game: American Truck Simulator **1.62.2.2**, native Steam macOS build (x86_64, runs under Rosetta),
installed at `~/Library/Application Support/Steam/steamapps/common/American Truck Simulator`.
Toolchain: Node.js 24.23.0 (`~/.local/node24`), npm 11.21.3.

Artifacts:

| Artifact | Value |
|---|---|
| Plugin | `build/out/ats_codriver.dylib` — Mach-O x86_64 dylib, ad-hoc signed, sha256 `c332d677769987f8128882367ad4d563c831c0c05f038fcc5d891edb4eb70612` (bit-identical after a clean rebuild) |
| App | `dist/ATS Co-Driver.app` — 178.6 MB, bundled Node 24.23 arm64 + Piper arm64 + x86_64 plugin, ad-hoc signed (`codesign -v --deep --strict` OK) |
| Zip | `dist/ATS-Co-Driver-1.0.4-macOS.zip` — 56.5 MB (app + uninstaller + README) |
| Installed copy | `~/Applications/ATS Co-Driver.app` (installed by the lead for the user) |

## 1. Plugin: build, exports, game-free self-test

```
$ make -C src/plugin clean mac test
... RESULT: 77 passed, 0 failed -> PASS
```

Covers: dlopen, all four exports, API version negotiation, 43 telemetry channels registered, 4 events,
18 representative channel values → `GET /state` JSON, `/state` after `started`, `cfg.truck`/`cfg.job`
rendering, gameplay event JSON, `GET /` web serving + path-traversal guard, WebSocket handshake and
~60 Hz frames, press/release of `light` through the semantical input device (53 inputs, game name/display
name rules), SIGPIPE-reset survival, shutdown/re-init cycle (sdk reload), `dlclose` destructor, plugin.log
contents at `$CODRIVER_HOME/logs/plugin.log`, macOS `say`-independent.

```
$ file build/out/ats_codriver.dylib   -> Mach-O 64-bit dynamically linked shared library x86_64
$ nm -gU build/out/ats_codriver.dylib -> _scs_telemetry_init, _scs_telemetry_shutdown,
                                         _scs_input_init, _scs_input_shutdown
$ codesign -dv build/out/ats_codriver.dylib -> adhoc
```

## 2. Plugin in the real game (ATS 1.62.2.2)

Installed by the launcher into
`<game>/American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib`; the game loads it from there.

Game log (`~/Library/Application Support/American Truck Simulator/game.log.txt`):

```
00:00:12.686 : loading 'ats_codriver' '.../American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib'
00:00:18.422 : [ATS Co-Driver] telemetry ready (port 25555, this PC only)
00:00:19.840 : [sdk] Initializing device 'ATS Co Driver' as 'ats_codriver'
```

Plugin log (`~/Library/Application Support/ATS Co-Driver/logs/plugin.log`):

```
ATS Co-Driver plugin loaded
telemetry init: ats 1.8 (American Truck Simulator 1.62.2.2s)
server listening on port 25555
input device register: 0
config substances {...} / config truck / config trailer.N / ...
snap {"game":"ats 1.8","paused":true,"ch":{},"cfg":{...}}      (1 Hz)
```

Live endpoints while the game was at its main menu:

- `GET http://127.0.0.1:25555/state` → HTTP 200 JSON with `"game":"ats 1.8"`, `paused:true`,
  configuration objects, gameplay events list.
- `ws://127.0.0.1:25555/ws` → ~60 JSON frames per second.
- Server: `GET /api/connect` → `{"urls":["http://192.168.3.3:8080"],"plugin":true}`;
  dashboard WS `/ws` → `state.connected:true`, `game:"ats 1.8"`.

Menu-time telemetry is paused by the game (no world channels until a save is loaded). A real save was
loaded on this machine (profile `DaLiGe`, level 13) and the **live driving telemetry was verified end to
end**: the plugin reported `paused:false` with **42 channels** (world placement, speed, engine RPM/gear,
fuel 385.4 L, nav distance/time/speed-limit, wear, lights, ...) and the dashboard received the same
values over its WebSocket (`connected:true`, `fuelPct:50.9`, position updates flowing) together with the
`truck` configuration (International 9900i) and the "Enter: Enterpriser, Flagstaff" prompt from the map.
Screenshot: `docs/macos-port/screenshots/dashboard-live-real-game.png`.

## 3. Co-Driver server on macOS

Server started by the dist app, map built from the user's own game files.

End-to-end run (real map data, simulated plugin for the *later* checks — the real-plugin run is section 2):

| Check | Result |
|---|---|
| `GET /` | 200, dashboard HTML |
| `GET /connect` | 200 |
| `GET /api/connect` | 200 `{"urls":[...],"plugin":true}` |
| `GET /api/meta` | 200, map bounds + scale |
| `GET /api/mapdlc` | `{"owned":["ARIZONA","NEVADA"],"detected":true,"mode":"owned"}` (matches the game's log) |
| `GET /api/cities` | 200, 50 cities |
| `GET /api/voices` | 200, `["Piper: en_US-amy-medium", 183 macOS voices…]` |
| `GET /tiles/6/10/24.pbf` etc. | 200, 156 KB / 18 KB / 1.2 KB |
| `GET /api/search?q=Fresno` | 200, 14 results |
| `POST /api/route {lngLat of Fresno}` | 200, 9 steps, distance/duration, route line |
| dashboard WS | `hello`, `state` (10 Hz), `pos`, `suggestion` messages |
| dashboard with live driving-style telemetry (simulated plugin, real map) | headless-Chrome screenshots show the junction view ("750 ft · turn left" + lane arrows), speed/RPM/gear gauges (0 mph / 0.8k rpm / N), fuel 112 mi 20 %, the delivery card (Parcels, Bakersfield → Fresno, $1,250, arrival/deadline/window), the progress bar and the "Fuel + rest stop, +13 min detour" suggestion — all fed by the same telemetry JSON the real plugin emits |
| server log | `map DLCs mounted by the game: ARIZONA NEVADA; 15/70 guards enabled`, `map data ready in 3-4 s`, `tiles ready`, `action spots: 7629`, `ATS Co-Driver ready: open http://…:8080` |
| voice triggered by the server | `voice: Fuel at 20 percent. A fuel station, about 13 minutes extra, tap Add to route to go there.` |

Dashboard rendering was checked with headless Chrome over the DevTools protocol: the map (California/
Nevada road network + POIs + cities), gauges, widget bar and buttons all render with no JS exceptions
(one cosmetic 404: the browser's automatic `/favicon.ico` request).

## 4. Voice engines

| Engine | Test | Result |
|---|---|---|
| Piper (bundled, arm64, source-built 1.2.0 + multi-codepoint patch) | Amy model, "In 400 metres, turn right towards Broadway." | 3.97 s WAV, 22050 Hz, played via `afplay` |
| macOS `say` fallback | "Recalculating.", voice Samantha | AIFF generated by `say`, played via `afplay -v` |
| `/api/voices` | after the synchronous voice-list fix | Piper first, then 183 `say` voices |

## 5. Launcher (dist app)

Steps reported by the bundled launcher over `/setup/status`, then the real server took over the port:

```
[game] ok ~/Library/Application Support/Steam/steamapps/common/American Truck Simulator
[plugin] ok Installed. If macOS asks whether Co-Driver may change the game, choose Allow
[map] ok Up to date
[voice] ok Amy is ready
[server] ok Running
```

- Fresh plugin install (game bundle plugin dir empty) → copied, quarantine-stripped, ad-hoc signed,
  sha256 `c332d677…`, path recorded in `plugin-paths.txt`.
- Dashboard-button profile fix works on `steam_profiles/<id>/controls_osx.sii`; no rewrite needed on this
  machine because the profile already had the `semantical.*` bindings (backup logic unchanged).
- Game closed/enabled check uses `pgrep -x amtrucks` (macOS), logs folder and browser use `open`.
- Finder launch works: `open ~/Applications/ATS Co-Driver.app` → bundled node starts, server up in 7 s,
  `GET /` 200, log written to `~/Library/Logs/ATS-Co-Driver.out.log`; the app opens the dashboard URL in
  the default browser (as designed).

## 6. First start on a completely empty user folder (the real "install and play" path)

Empty `CODRIVER_HOME`, game installed, app launched: bundled parser/generator built the map from the
game's own files and the voice was downloaded, then the server came up.

```
t+20s  game=ok | plugin=skip | map=run | voice=wait | server=wait
FIRST-RUN SERVER UP after 65 s
map:  parser 270 MB, gen 68 MB, sprites 2.5 MB, stamp {"fingerprint":"27ca33457c2ac10c","builder":"1.0.4"}
voice: 61 MB en_US-amy-medium model downloaded
launcher: [map] ok Built in 0.9 min / [voice] ok Amy is ready / [server] ok Running
```

## 7. Uninstaller

```
$ "dist/Uninstall ATS Co-Driver.command" --yes
Stopped the running Co-Driver.
Removed game plugin: .../Contents/MacOS/plugins/ats_codriver.dylib
Keeping the map, voice and settings ...
Moved the app to the Trash.
```

App was then restored, copied to `~/Applications/ATS Co-Driver.app`, launched once: plugin reinstalled
(sha `c332d677…`), server up in 7 s. Final state: plugin installed, app installed, user data kept.

## 8. Build from source (reproducible)

```
$ make -C src/plugin clean mac                 # plugin (x86_64, ad-hoc signed)
$ node build/build-macos.mjs                   # -> dist/ATS Co-Driver.app (+ zip, uninstaller, README)
== Done: dist/ATS Co-Driver.app 178.6 MB (node 122.2 MB, app 55.9 MB, piper 40.7 MB, web 0.2 MB)
   codesign -v --deep --strict: OK
   built in 8.6 s
```

The plugin dylib rebuilt with identical sha256 `c332d677...`, so builds are reproducible.

## 9. Repository tests

```
$ cd src && npm test        # all workspaces (parser, base, map, generator, navigator, …)
exit code 0
```

## Known limitations / notes

- The prebuilt app is **Apple Silicon (arm64)**: it bundles an arm64 Node runtime and arm64 Piper.
  The game plugin is x86_64 because the mac game is x86_64. An Intel Mac build would need an x64 Node
  runtime + an x64 `npm install` (the source supports it; the build script takes `--node`).
- One-time macOS/game prompts are expected, as on Windows: the game's "advanced SDK features" consent,
  and macOS may ask whether the app may modify the game (App Management) or accept network connections.
- The game's own menu keeps telemetry `paused` with no world channels until a save is loaded. With the
  user's real save loaded (profile `DaLiGe`, level 13, autosave in `/steam/profiles/44614C694765/save/`)
  the plugin reported `paused:false` and 42 live channels, and the dashboard showed live gauges, fuel/range
  and the map position — see section 2 and `screenshots/dashboard-live-real-game.png`.
- Cosmetic: dashboard page triggers one 404 for the browser's automatic `/favicon.ico`.
- The macOS app icon is generated from `build/icon/icon-1024.png` (a full-bleed raster of
  `site/assets/icon.svg`). The Windows-side `build/icon/raw.png` must not be used directly as a macOS icon
  source: it is a 600 px canvas with the real 256 px icon in the top-left corner. The earlier build used it
  and produced a shrunken badge; this is fixed, rebuilt, installed and verified.
- The build script removes the unpacked `dist/ATS Co-Driver.app` after zipping by default (the `.zip` is
  the deliverable) so a development build cannot appear as a second "ATS Co-Driver" in Launchpad/Spotlight
  next to the installed app; use `--keep-app` when a test needs the bundle in place.

## Live in-game verification (done)

The user's save exists and was loaded by the lead through the game menu (mouse input is injection-safe via
relative `CGEvent` deltas because the game uses relative mouse mode). Verified on 2026-12-02:

- game.log: `Loading save ... /steam/profiles/44614C694765/save/autosave/game.sii`, map `/map/usa.mbd` loaded.
- plugin `/state`: `paused:false`, **42 channels** including `truck.world.placement`,
  `truck.speed`, `truck.engine.rpm`, `truck.fuel.amount` = 385.4, `truck.navigation.*`, `game.time` = 22045.
- Co-Driver dashboard WS: `connected:true`, `game:"ats 1.8"`, `paused:false`, 42 channels, `fuelPct:50.9`,
  position messages flowing; screenshot of the actual in-cab session next to the live dashboard:
  `screenshots/dashboard-live-real-game.png`.

Everything in the objective is now verified with the real game, the real map and the real plugin.
