# macOS port report — SCS telemetry + input plugin (`src/plugin/codriver.cpp`)

**Status: PASS** — `make -C src/plugin clean mac test` succeeds on this machine;
the game-free self-test harness reports **77/77 checks passed**.
Artifact: `build/out/ats_codriver.dylib` (Mach-O 64-bit x86_64 dylib, ad-hoc signed).
Generated: 2026-12-02 (Asia/Singapore).

| Item | Value |
| --- | --- |
| Host | macOS 27.2.1, Apple Silicon (arm64), Rosetta installed |
| Toolchain | Apple clang 21.0.0 (Xcode), system `clang++` |
| Target | `x86_64` Mach-O dylib (the native macOS ATS game binary is x86_64 and runs under Rosetta) |
| Plugin artifact | `build/out/ats_codriver.dylib` (34 160 bytes) |
| SHA-256 | `c332d677769987f8128882367ad4d563c831c0c05f038fcc5d891edb4eb70612` |
| Harness | `build/out/codriver_harness` (x86_64, runs under Rosetta) |
| SDK | Official SCS SDK 1.17 headers vendored in `src/plugin/sdk/include` (+ `sdk/sdk_license.txt`, MIT-style) |

## Files

| File | Status | Notes |
| --- | --- | --- |
| `src/plugin/codriver.cpp` | rewritten (was Windows-only) | 889 lines; Windows path kept under `#ifdef _WIN32`, POSIX/macOS implementation added |
| `src/plugin/Makefile` | new | targets `mac`, `test`, `clean` (plus `all` = `mac`) |
| `src/plugin/sdk/include/**` | vendored | 20 headers from the official SCS SDK 1.17 zip |
| `src/plugin/sdk/sdk_license.txt` | vendored | SCS SDK license |
| `src/plugin/test/harness.cpp` | new | 914-line game-free self-test (fake SCS SDK + HTTP/WS client) |
| `build/out/ats_codriver.dylib` | build output (gitignored) | the deliverable for the in-game test |
| `build/out/codriver_harness` | build output (gitignored) | self-test binary |

## Build & test (canonical command)

```
$ make -C src/plugin clean mac test
```

```text
rm -f ../../build/out/ats_codriver.dylib ../../build/out/codriver_harness
c++ -std=c++17 -O2 -Wall -Wextra -arch x86_64 -fvisibility=hidden -I sdk/include -arch x86_64 -dynamiclib -pthread -o ../../build/out/ats_codriver.dylib codriver.cpp
xattr -d com.apple.quarantine ../../build/out/ats_codriver.dylib 2>/dev/null || true
codesign -f -s - ../../build/out/ats_codriver.dylib
../../build/out/ats_codriver.dylib: Mach-O 64-bit dynamically linked shared library x86_64
c++ -std=c++17 -O2 -Wall -Wextra -arch x86_64 -I sdk/include -o ../../build/out/codriver_harness test/harness.cpp
codesign -f -s - ../../build/out/codriver_harness
../../build/out/codriver_harness ../../build/out/ats_codriver.dylib
== ATS Co-Driver plugin self-test (macOS x86_64) ==
plugin: ../../build/out/ats_codriver.dylib
CODRIVER_HOME=/tmp/ats-codriver-harness-pYU4EZ
[PASS] dlopen succeeded
[PASS] exports present: scs_telemetry_init/shutdown, scs_input_init/shutdown

-- phase 1: telemetry --
[PASS] scs_telemetry_init(9.9) returns SCS_RESULT_unsupported
[PASS] scs_input_init(9.9) returns SCS_RESULT_unsupported
  game.log: [ATS Co-Driver] telemetry ready (port 25555, this PC only)
[PASS] scs_telemetry_init(1.01) returns SCS_RESULT_ok
[PASS] telemetry: game log callback got the 'telemetry ready' message
[PASS] telemetry: registered 43 channels (expected 43)
[PASS] telemetry: registered 4 events (expected 4)
[PASS] telemetry: world_placement/speed/fuel/game_time/navigation/job channels registered
[PASS] telemetry: channel value types + FLAG_no_value registrations correct
[PASS] telemetry: paused/started/configuration/gameplay events registered
[PASS] telemetry: fed 18/18 representative channel values
[PASS] GET /state returns HTTP 200 JSON
[PASS] GET /state: application/json + correct Content-Length (587 bytes)
[PASS] state.game == "ats 1.8" (game_id + SDK game version)
[PASS] state.paused is true before any started event
[PASS] state.ch speed == 22.5
[PASS] state.ch fuel == 0.5
[PASS] state.ch game.time == 987654
[PASS] state.ch world_placement position+rotation rendered as JSON
[PASS] state.ch parking_brake == true
[PASS] GET /state after started event returns HTTP 200
[PASS] state.paused flips to false on the started event
[PASS] state.cfg.truck rendered from the configuration event
[PASS] state.cfg.job rendered from the configuration event
[PASS] state.events contains the gameplay event
[PASS] state.events gameplay attributes serialized (revenue/cargo.damage)
[PASS] GET / serves <CODRIVER_HOME>/web/index.html (41 bytes)
[PASS] GET / has text/html content type
[PASS] GET /../secret rejected with HTTP 403 (path traversal guarded)
[PASS] GET /missing.js returns HTTP 404
[PASS] WebSocket /ws handshake accepted (RFC 6455 accept key verified)
[PASS] WebSocket: received 5 text frames with JSON state
[PASS] WebSocket first frame is live state JSON (speed 22.5)
[PASS] WebSocket frame carries configuration + gameplay events
[PASS] WebSocket push rate ~60 Hz (5 frames in 79.3 ms)
[PASS] plugin survives abrupt WS client reset (no SIGPIPE process kill)

-- phase 2: input (semantical device) --
[PASS] scs_input_init(1.00) returns SCS_RESULT_ok
[PASS] input: register_device called
[PASS] input: device type is semantical
[PASS] input: device name "ats_codriver" uses [a-z0-9_] only
[PASS] input: display name "ATS Co Driver" uses allowed characters (no '-')
[PASS] input: 53 mixes registered (expected 53)
[PASS] input: every mix name/display_name valid, unique, bool-typed
[PASS] input: semantical mixes include light/activate/radioup
[PASS] input: WebSocket reconnected for press commands
[PASS] input: sent {"press":"bogus"} (unknown mix)
[PASS] input: stream still alive after unknown mix
[PASS] input: unknown mix produces no input event
[PASS] input: sent {"press":"light","hold":200} over WS
[PASS] input: press event delivered within 1.5 s
[PASS] input: pressed mix is 'light' (index 5, value true)
[PASS] input: no spurious events while light is held
[PASS] input: release (value false) delivered after hold
[PASS] input: hold lasted ~200 ms (201 ms between press and release)
[PASS] input: no repeated events after release

-- phase 3: shutdown / re-init cycle --
[PASS] scs_input_shutdown completed without crash
[PASS] port 25555 released after scs_telemetry_shutdown
  game.log: [ATS Co-Driver] telemetry ready (port 25555, this PC only)
[PASS] re-init (SDK reload cycle): scs_telemetry_init(1.00) returns SCS_RESULT_ok
[PASS] re-init: /state served again on the same port with retained telemetry
[PASS] re-init: channels registered again (86 total)
[PASS] re-init: port released after the second shutdown
[PASS] re-init: scs_input_init returns SCS_RESULT_ok after shutdown
[PASS] re-init: input device registered again
[PASS] re-init: scs_input_shutdown completed without crash

-- phase 4: unload / plugin.log --
[PASS] dlclose succeeded (POSIX destructor runs)
[PASS] plugin.log written at <CODRIVER_HOME>/logs/plugin.log (1734 bytes)
[PASS] plugin.log: load line
[PASS] plugin.log: telemetry init line with game id/version
[PASS] plugin.log: truck configuration event logged
[PASS] plugin.log: gameplay event logged
[PASS] plugin.log: 1 Hz state snapshot lines
[PASS] plugin.log: input device registration succeeded
[PASS] plugin.log: press command logged
[PASS] plugin.log: unknown mix ignored safely
[PASS] plugin.log: telemetry shutdown line
[PASS] plugin.log: unloaded line (POSIX destructor ran)

-- plugin.log (tail) --
  01:22:26.343 ws client connected
  01:22:26.400 press light (200 ms)
  01:22:26.721 ws client disconnected
  01:22:27.106 snap {"game":"ats 1.8","paused":false,"ch":{"game.time":987654,"rest.stop":1200,"truck.world.placement":{"pos":[1000.500,20.250,-300.750],"rot":[0.25000,0.01000,-0.02000]},"truck.speed":22.5,"truck.engine.rpm":1450,"truck.engine.gear":7,"truck.displayed.gear":7,"truck.brake.parking":true,"truck.fuel.amount":0.5,"truck.fuel.warning":false,"truck.electric.enabled":true,"truck.engine.enabled":true,"truck.light.beam.low":true,"truck.odometer":1234,"truck.navigation.distance":1234,"truck.navigation.time":3600,"truck.navigation.speed.limit":29.06,"job.cargo.damage":0.05}}
  01:22:27.913 input shutdown
  01:22:27.913 telemetry shutdown
  01:22:27.922 ws client disconnected
  01:22:27.938 telemetry init: ats 1.8 (American Truck Simulator)
  01:22:27.938 server listening on port 25555
  01:22:27.939 telemetry shutdown
  01:22:28.044 input device register: 0
  01:22:28.044 input shutdown
  01:22:28.044 unloaded
  

RESULT: 77 passed, 0 failed -> PASS
```

Exit code `0`. No compiler warnings (`-Wall -Wextra`, `-fvisibility=hidden`).

> Note: `make test` needs `127.0.0.1:25555` free — that is the production port the plugin always
> binds, and the harness drives its own fake-SDK plugin instance on it. If the real game (or a
> stale instance) is already listening there, the harness now fails fast with an explicit message
> ("port 25555 is already in use … Quit the game and re-run 'make test'") instead of confusing
> per-check failures. The run above was captured with the game closed.

## Artifact inspection

### `file` / `lipo -info`

```text
build/out/ats_codriver.dylib: Mach-O 64-bit dynamically linked shared library x86_64
Non-fat file: build/out/ats_codriver.dylib is architecture: x86_64
```

### `nm -gU` — exported symbols (exactly the four SCS entry points)

```text
00000000000013d0 T _scs_input_init
0000000000001570 T _scs_input_shutdown
0000000000000650 T _scs_telemetry_init
0000000000001230 T _scs_telemetry_shutdown
```

`-fvisibility=hidden` plus `extern "C" __attribute__((visibility("default")))` keeps the
rest of the plugin's globals/callbacks private. `otool -hv` reports `NOUNDEFS` (no unresolved
symbols) and `otool -L` lists only system libraries:

```text
build/out/ats_codriver.dylib:
	../../build/out/ats_codriver.dylib (compatibility version 0.0.0, current version 0.0.0)
	/usr/lib/libc++.1.dylib (compatibility version 1.0.0, current version 2200.32.0)
	/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.40.3)
```

### `codesign -dv` + verification

```text
Executable=/Users/user_laptop/Workspace/ats-co-driver/build/out/ats_codriver.dylib
Identifier=ats_codriver-55554944cacb289ddb343e19a37d4c3eeda77c52
Format=Mach-O thin (x86_64)
CodeDirectory v=20400 size=494 flags=0x2(adhoc) hashes=9+2 location=embedded
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
Internal requirements count=0 size=12
codesign --verify --strict: OK
```

## Self-test harness (`src/plugin/test/harness.cpp`)

The harness dlopens the dylib and fakes the SCS SDK from the vendored headers, so it exercises
the real plugin code with no game present (x86_64 binary, runs under Rosetta — same execution
mode as the game). Every socket operation has a deadline/timeout, the run is capped by a
120 s `alarm()`, and the harness exits non-zero on any failed check. It uses an isolated
`CODRIVER_HOME` in `/tmp` (a caller-pinned `CODRIVER_HOME` is honoured instead, which is how
the real default location was verified).

What it covers:

* **Phase 0 — environment check**
  * exits with a clear message if port 25555 is already taken (e.g. the real game is running);
  * isolates the user-data root in `/tmp` unless the caller pins `CODRIVER_HOME`;
* **Phase 1 — telemetry**
  * version gates: `scs_telemetry_init(9.9)` / `scs_input_init(9.9)` return `SCS_RESULT_unsupported`;
    `1.01`/`1.00` return `SCS_RESULT_ok`;
  * registers exactly **43 channels** with the right value types (e.g. `truck.world.placement` as
    `dplacement`, `truck.speed` as float) and `SCS_TELEMETRY_CHANNEL_FLAG_no_value`, and exactly
    **4 events** (paused, started, configuration, gameplay);
  * feeds 18 representative channel values (world placement with position+rotation, speed, fuel,
    gear, parking brake, odometer, navigation, job cargo damage, game time…);
  * configuration events for `truck` and `job`, a `job.delivered` gameplay event with attributes,
    and paused/started events;
  * `GET /state` returns HTTP 200, `application/json`, correct `Content-Length`, and the JSON body
    contains the fed channel values (`"truck.speed":22.5`, `"truck.world.placement":{"pos":[1000.500,20.250,-300.750],…}`,
    …), `"game":"ats 1.8"`, `"paused":false`, the `cfg.truck`/`cfg.job` objects and the
    `events` array; paused state flips correctly on paused/started;
  * static file serving: `GET /` serves `<CODRIVER_HOME>/web/index.html` with `text/html`
    (proves POSIX path joining in `serve_file`), `/../secret` → 403 (traversal guarded),
    `/missing.js` → 404;
  * WebSocket: handshake verified against the RFC 6455 accept value
    (plugin's SHA-1 + base64), 5 text frames received, first frame is live state JSON with the
    simulated speed, frames carry configuration + gameplay events, measured push rate ≈ 60 Hz
    (5 frames in ~79 ms ≈ 16 ms/frame);
  * abrupt WS client reset (RST, with `SIGPIPE` restored to its default disposition) — the host
    process survives and `/state` still works, proving `SO_NOSIGPIPE` on accepted sockets.
* **Phase 2 — input**
  * `scs_input_init(1.00)` registers the semantical device: name `ats_codriver` (only
    `[a-z0-9_]`), display name `ATS Co Driver` (allowed characters, no `-`), type
    `SCS_INPUT_DEVICE_TYPE_semantical`, **53 mixes**, every input bool-typed, names unique and
    valid, includes `light`/`activate`/`radioup`;
  * reconnects the WebSocket and sends `{"press":"bogus","hold":100}` → ignored, stream alive,
    no input event; then `{"press":"light","hold":200}` → the captured
    `input_event_callback` reports `light` pressed (`value_bool = 1`) and then released
    (`0`) **197–201 ms** later, with no spurious events while held or after release.
* **Phase 3 — shutdown / re-init**
  * `scs_input_shutdown()` / `scs_telemetry_shutdown()` do not crash, port 25555 is released;
  * a second `scs_telemetry_init(1.00)` (SDK reload/init cycle) restarts the server on the same
    port and serves retained telemetry again; a second shutdown releases the port again;
  * a second `scs_input_init`/`scs_input_shutdown` cycle also succeeds — no leaked
    sockets/threads/port.
* **Phase 4 — unload / log**
  * `dlclose()` runs the POSIX destructor cleanly (`unloaded` in the log);
  * plugin log written to `<CODRIVER_HOME>/logs/plugin.log` and contains: load line, telemetry
    init (game id/version), truck config, gameplay event, 1 Hz `snap` line, input device
    registration (`0`), the `press light (200 ms)` / `press unknown mix 'bogus'` lines,
    telemetry shutdown and `unloaded`.

## User data root and plugin log (verified)

The macOS port follows the project convention:

* `CODRIVER_HOME` if set (same override the server/launcher use), otherwise
  `~/Library/Application Support/ATS Co-Driver`;
* plugin log: `<root>/logs/plugin.log`; directories are created recursively (`mkdir -p`),
  including nested `CODRIVER_HOME` values;
* served web root: `<root>/web` (POSIX `/` separators; the Windows build keeps `\\web`).

Verified with a temporary probe (not part of the repo build) using the real default location and
a nested non-existent `CODRIVER_HOME`:

```text
=== default path (CODRIVER_HOME unset) ===
scs_telemetry_init -> 0
LOG FOUND: /Users/user_laptop/Library/Application Support/ATS Co-Driver/logs/plugin.log
  01:21:51.245 ATS Co-Driver plugin loaded
  01:21:51.245 telemetry init: ats 1.8 (American Truck Simulator)
  01:21:51.246 server listening on port 25555

=== nested CODRIVER_HOME (dirs do not exist: mkdir -p) ===
scs_telemetry_init -> 0
LOG FOUND: /tmp/ats-cd-probe/deep/nested/ATS Co-Driver/logs/plugin.log
  01:21:51.473 ATS Co-Driver plugin loaded
  01:21:51.474 telemetry init: ats 1.8 (American Truck Simulator)
  01:21:51.474 server listening on port 25555
```

(On Windows the original behaviour is unchanged: `SHGetFolderPathA(CSIDL_LOCAL_APPDATA)` +
`%LOCALAPPDATA%\\ATS Co-Driver\\logs\\plugin.log`.)

## Live in-game cross-check (observed read-only during the lead's in-game run)

While this report was being finalised, the lead had already installed the artifact into the real
game and launched ATS. The following was observed read-only from this machine (no game bundle
changes, no game process interaction), confirming the port in the real environment:

```text
# game.log.txt
00:00:28.502 : loading 'ats_codriver' '.../American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib'
00:02:56.819 : [ATS Co-Driver] telemetry ready (port 25555, this PC only)
00:02:58.132 : [sdk] Initializing device 'ATS Co Driver' as 'ats_codriver'

# GET http://127.0.0.1:25555/state  (served by the plugin inside the running amtrucks process)
{"game":"ats 1.8","paused":true,"ch":{},"cfg":{"substances":{"id":"static"},"job":{},"bus_job":{},
 "car_job":{},"controls":{},"hshifter":{},"truck":{},"trailer":{},"trailer.0":{},...},"events":[]}

# ~/Library/Application Support/ATS Co-Driver/logs/plugin.log
01:25:01.776 snap {"game":"ats 1.8","paused":true,"ch":{}}
01:25:02.815 snap {"game":"ats 1.8","paused":true,"ch":{}}
...
```

i.e. the real game loads the dylib, calls `scs_telemetry_init` (HTTP server up on 25555), registers
the semantical input device ("ATS Co Driver"), delivers configuration events (substances, job,
controls, hshifter, truck, trailer…) and the plugin writes its 1 Hz snapshots to the default macOS
user-data path. At the moment of observation the game was paused (`"paused":true`, no channel
values yet), which is expected before driving.

> Version note: the copy the lead installed for that run is an earlier build of the same source
> (`sha256 b01b15ef…`); the final artifact produced and tested below is
> `sha256 c332d677…` (`build/out/ats_codriver.dylib`). The only difference between the two builds is
> minor POSIX `EINTR`-retry hardening in socket reads; both were built from the same ported source.
> Reinstall `build/out/ats_codriver.dylib` for the final in-game sign-off so the running game
> carries the exact final artifact.

## Windows API → macOS/POSIX replacement (complete list)

Every Windows-only call is confined to a `#ifdef _WIN32` block (audited with grep); the POSIX
column is what this build uses. Behaviour of the Windows path is preserved.

| Windows API / construct | macOS/POSIX replacement |
| --- | --- |
| `#include <winsock2.h>`, `<ws2tcpip.h>` | `<sys/types.h>`, `<sys/socket.h>`, `<sys/select.h>`, `<netinet/in.h>`, `<arpa/inet.h>`, `<unistd.h>` |
| `SOCKET` | `int` (`socket_t`) |
| `INVALID_SOCKET` | `-1` |
| `closesocket()` | `close()` |
| `WSAStartup()` / `WSACleanup()` | no-ops on POSIX (`net_init`/`net_cleanup`) |
| `WSAGetLastError()` | `errno` |
| `select(0, …)` (nfds ignored) | `select((int)s + 1, …)` (BSD/macOS: highest fd + 1) |
| `MSG_WAITALL` recv of WS frames/headers | explicit `recv_all()` loop with `EINTR` retry |
| `CRITICAL_SECTION` + `Initialize/Enter/LeaveCriticalSection` | `pthread_mutex_t` + `pthread_mutex_init/lock/unlock` |
| `CreateThread()` / `CloseHandle()` | `pthread_create()` + `pthread_detach()` (trampoline + live-thread counter) |
| `volatile LONG64` + `InterlockedExchange64` (hold timers) | `volatile int64_t` + `__atomic_exchange_n` |
| `volatile LONG` + `InterlockedExchange`/`CompareExchange`/`ExchangeAdd` | `volatile int` + `__atomic_exchange_n`/`compare_exchange_n`/`add_fetch` |
| `SYSTEMTIME` + `GetLocalTime()` | `clock_gettime(CLOCK_REALTIME)` + `localtime_r()` |
| `GetTickCount64()` | `clock_gettime(CLOCK_MONOTONIC)` (`now_ms()`; monotonic ms) |
| `Sleep(ms)` | `nanosleep()` loop retrying `EINTR` |
| `MAX_PATH` | `ROOT_CAP = 2048` path buffers |
| `_strdup()` | `strdup()` |
| `_stricmp()` | `strcasecmp()` |
| `SHGetFolderPathA(CSIDL_LOCAL_APPDATA)` + `CreateDirectoryA` | `$CODRIVER_HOME` or `~/Library/Application Support/ATS Co-Driver` + recursive `mkdir` |
| hard-coded `\\` separators in `serve_file` | POSIX `/` (`<root>/web` + URL path; traversal/index/404 logic identical) |
| `__declspec(dllexport)` | `extern "C" __attribute__((visibility("default")))` with `-fvisibility=hidden` |
| `DllMain(DLL_PROCESS_DETACH)` log close | `__attribute__((destructor))` function (no-op-safe when never initialised) |
| Windows `accept` error handling | `EINTR`/`EAGAIN`/`EWOULDBLOCK`/`ECONNABORTED` retry loop with a 200 ms listen-socket receive timeout |
| (no Windows equivalent) | `SO_NOSIGPIPE` on every accepted socket — a client reset can never raise SIGPIPE and kill the game process |

## macOS-specific robustness added (transparent to the protocol)

Required by the porting brief ("survive init/shutdown cycles, never terminate the game"):

* accepted sockets get `SO_NOSIGPIPE` + 5 s send/receive timeouts;
* live client sockets are tracked and `shutdown()` on server stop, so worker threads blocked in
  `recv`/`send` wake immediately;
* the listener has a 200 ms `SO_RCVTIMEO`, so the accept thread observes `g_running == 0` even on
  BSD `close()` semantics;
* detached workers are counted; `stop_server()` waits up to 1.5 s for them to drain (no leaked
  threads/sockets across SDK reloads; `dlclose` is safe);
* the 1 Hz snapshot thread sleeps in 100 ms slices instead of one `Sleep(1000)` (same 1 Hz log
  cadence, prompt shutdown).

Protocol/behaviour is otherwise byte-for-byte equivalent to the Windows plugin: same 43 telemetry
channels, generic configuration JSON (including the "first element only" rule for indexed
attributes), 20-event cap, same 53 semantical mixes / hold clamp (120 ms default, 6000 ms max),
same JSON shape of `/state`, same WebSocket handshake/sha1/base64, same `<root>/web` file server
and the same plugin.log line format.

## Acceptance checklist (shared task)

* [x] Vendored official SCS SDK 1.17 headers in `src/plugin/sdk/{include,sdk_license.txt}`.
* [x] Cross-platform `src/plugin/codriver.cpp`; Windows behaviour kept under `#ifdef _WIN32`;
      macOS user-data root `$CODRIVER_HOME` / `~/Library/Application Support/ATS Co-Driver`,
      log at `<root>/logs/plugin.log`.
* [x] `src/plugin/Makefile`: `make mac` → x86_64 ad-hoc-signed `build/out/ats_codriver.dylib`
      (quarantine xattr removed, `codesign -f -s -`); `make test` builds/runs the x86_64 harness;
      `make clean`.
* [x] `src/plugin/test/harness.cpp`: fake telemetry/input init params, channel/event callbacks,
      HTTP `/state`, WebSocket JSON streaming, `{"press":"light"}` press+release via the captured
      semantical device, shutdowns/re-init; PASS/FAIL per check; non-zero exit on failure.
* [x] `make -C src/plugin clean mac test` passes on this Mac (77/77).
* [x] dylib exports `scs_telemetry_init/shutdown` + `scs_input_init/shutdown` (`nm -gU`).
* [x] `file` reports Mach-O 64-bit x86_64 dylib; ad-hoc signed and verifies.
* [x] No SIGPIPE process-kill risk (SO_NOSIGPIPE, demonstrated with SIGPIPE at default disposition).
* [x] Windows code path preserved behind `#ifdef` (not compiled on this Mac — no Windows toolchain).
* [x] Report `docs/macos-port/plugin-report.md` (this file).

## For the in-game test (lead)

The plugin artifact is final; nothing in the game bundle was touched.

* Install path: `<gameDir>/American Truck Simulator.app/Contents/MacOS/plugins/ats_codriver.dylib`
  (the mac game loads every loadable file in that folder; only one copy per plugin). Example
  (run from the repo root, game closed):

  ```bash
  GAME="$HOME/Library/Application Support/Steam/steamapps/common/American Truck Simulator"
  PLUGINS="$GAME/American Truck Simulator.app/Contents/MacOS/plugins"
  mkdir -p "$PLUGINS"
  cp build/out/ats_codriver.dylib "$PLUGINS/"
  xattr -d com.apple.quarantine "$PLUGINS/ats_codriver.dylib" 2>/dev/null || true
  codesign -f -s - "$PLUGINS/ats_codriver.dylib"
  shasum -a 256 build/out/ats_codriver.dylib "$PLUGINS/ats_codriver.dylib"   # must match
  ```
* Expected `game.log.txt`: `[ATS Co-Driver] telemetry ready (port 25555, this PC only)`.
* Expected `~/Library/Application Support/ATS Co-Driver/logs/plugin.log`: load line, telemetry
  init, configuration events, gameplay events, 1 Hz `snap` lines, input device register.
* Expected endpoints: `http://127.0.0.1:25555/state` (JSON) and `ws://127.0.0.1:25555/ws`
  streaming ~60 JSON frames/s; phone buttons arrive as `{"press":"light","hold":200}` and drive
  the semantical mixes.
* The dylib is x86_64-only by design (game binary is x86_64 under Rosetta); it is ad-hoc signed,
  which the game's `com.apple.security.cs.disable-library-validation` entitlement permits.
