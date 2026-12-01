// ATS Co-Driver plugin self-test harness (game-free, macOS x86_64, runs under Rosetta).
//
// Loads build/out/ats_codriver.dylib, fakes the SCS telemetry + input SDK from the vendored
// headers, then verifies the full plugin contract:
//   phase 1  telemetry: version gates, channel/event registration, channel value + configuration
//            + gameplay + paused/started callbacks, GET /state JSON, static file serving
//            (index.html from <CODRIVER_HOME>/web, traversal rejected), WebSocket /ws handshake
//            (RFC 6455 accept value) and ~60 Hz JSON streaming, abrupt client reset (no SIGPIPE
//            can kill the host process).
//   phase 2  input: semantical device registration/name rules, {"press":"light","hold":200} over
//            the WebSocket, input_event_callback press + release timing, unknown mix ignored.
//   phase 3  shutdown: listener/port released, clean re-init (SDK reload cycle), dlclose/destructor
//            and plugin.log content.
//
// Usage: codriver_harness [path/to/ats_codriver.dylib]
// Prints PASS/FAIL per check, exits non-zero on any failure. Timeout-protected (120 s).

#include <dlfcn.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <errno.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#include <chrono>
#include <cstdarg>
#include <cstdint>
#include <filesystem>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include "scssdk_telemetry.h"
#include "scssdk_input.h"
#include "amtrucks/scssdk_ats.h"
#include "amtrucks/scssdk_telemetry_ats.h"
#include "amtrucks/scssdk_input_ats.h"
#include "common/scssdk_telemetry_common_configs.h"
#include "common/scssdk_telemetry_common_channels.h"
#include "common/scssdk_telemetry_truck_common_channels.h"
#include "common/scssdk_telemetry_common_gameplay_events.h"
#include "common/scssdk_telemetry_job_common_channels.h"

// Expectations derived from src/plugin/codriver.cpp (kept in sync with its tables).
static const size_t EXPECTED_CHANNELS = 43;
static const size_t EXPECTED_EVENTS = 4;      // paused, started, configuration, gameplay
static const size_t EXPECTED_MIXES = 53;

static const int PORT = 25555;
// RFC 6455 sample key and its expected accept value (verifies the plugin's SHA-1+base64).
static const char *WS_KEY = "dGhlIHNhbXBsZSBub25jZQ==";
static const char *WS_ACCEPT = "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=";

// ---------------------------------------------------------------- PASS/FAIL accounting

static int g_pass = 0;
static int g_fail = 0;

static bool check(bool ok, const char *fmt, ...)
{
    char msg[2048];
    va_list a; va_start(a, fmt); vsnprintf(msg, sizeof msg, fmt, a); va_end(a);
    printf("%s %s\n", ok ? "[PASS]" : "[FAIL]", msg);
    fflush(stdout);
    if (ok) ++g_pass; else ++g_fail;
    return ok;
}

static void on_alarm(int)
{
    fprintf(stderr, "\n[FAIL] harness timed out (120 s alarm)\n");
    _exit(2);
}

// ---------------------------------------------------------------- fake SCS SDK

struct ChanReg {
    std::string name;
    scs_value_type_t type = SCS_VALUE_TYPE_INVALID;
    scs_u32_t flags = 0;
    scs_telemetry_channel_callback_t cb = nullptr;
    scs_context_t ctx = nullptr;
};
struct EventReg {
    scs_event_t event = SCS_TELEMETRY_EVENT_invalid;
    scs_telemetry_event_callback_t cb = nullptr;
    scs_context_t ctx = nullptr;
};

static std::vector<ChanReg> g_channels;
static std::vector<EventReg> g_events;
static bool g_saw_game_log_ready = false;

// Captured semantical input device.
static scs_input_device_t g_device;
static std::vector<scs_input_device_input_t> g_device_inputs;
static scs_input_event_callback_t g_input_cb = nullptr;
static scs_context_t g_input_ctx = nullptr;
static bool g_device_captured = false;

static SCSAPI_VOID fake_game_log(const scs_log_type_t type, const scs_string_t message)
{
    (void)type;
    std::string m = message ? message : "(null)";
    if (m.find("[ATS Co-Driver] telemetry ready") != std::string::npos) g_saw_game_log_ready = true;
    printf("  game.log: %s\n", m.c_str());
}

static SCSAPI_RESULT fake_register_for_event(const scs_event_t event, const scs_telemetry_event_callback_t callback, const scs_context_t context)
{
    EventReg r; r.event = event; r.cb = callback; r.ctx = context;
    g_events.push_back(r);
    return SCS_RESULT_ok;
}
static SCSAPI_RESULT fake_unregister_from_event(const scs_event_t event)
{
    (void)event;
    return SCS_RESULT_ok;
}
static SCSAPI_RESULT fake_register_for_channel(const scs_string_t name, const scs_u32_t index, const scs_value_type_t type,
                                               const scs_u32_t flags, const scs_telemetry_channel_callback_t callback, const scs_context_t context)
{
    if (index != SCS_U32_NIL) return SCS_RESULT_invalid_parameter;
    ChanReg r; r.name = name ? name : ""; r.type = type; r.flags = flags; r.cb = callback; r.ctx = context;
    g_channels.push_back(r);
    return SCS_RESULT_ok;
}
static SCSAPI_RESULT fake_unregister_from_channel(const scs_string_t name, const scs_u32_t index, const scs_value_type_t type)
{
    (void)name; (void)index; (void)type;
    return SCS_RESULT_ok;
}
static SCSAPI_RESULT fake_register_device(const scs_input_device_t *const device_info)
{
    if (!device_info || !device_info->inputs || device_info->input_count == 0) return SCS_RESULT_invalid_parameter;
    g_device = *device_info;
    g_device_inputs.assign(device_info->inputs, device_info->inputs + device_info->input_count);
    g_input_cb = device_info->input_event_callback;
    g_input_ctx = device_info->callback_context;
    g_device_captured = true;
    return SCS_RESULT_ok;
}

static void set_common(scs_sdk_init_params_v100_t &c, const char *name, const char *id, scs_u32_t version)
{
    c.game_name = name;
    c.game_id = id;
    c.game_version = version;
    c.log = fake_game_log;
}

static scs_telemetry_init_params_v100_t make_telemetry_params()
{
    scs_telemetry_init_params_v100_t p{};
    set_common(p.common, "American Truck Simulator", "ats", SCS_TELEMETRY_ATS_GAME_VERSION_1_08);
    p.register_for_event = fake_register_for_event;
    p.unregister_from_event = fake_unregister_from_event;
    p.register_for_channel = fake_register_for_channel;
    p.unregister_from_channel = fake_unregister_from_channel;
    return p;
}

static scs_input_init_params_v100_t make_input_params()
{
    scs_input_init_params_v100_t p{};
    set_common(p.common, "American Truck Simulator", "ats", SCS_MAKE_VERSION(1, 0));
    p.register_device = fake_register_device;
    return p;
}

static bool feed_channel(const char *name, const scs_value_t &v)
{
    for (auto &r : g_channels) {
        if (r.name == name && r.cb) { r.cb(name, SCS_U32_NIL, &v, r.ctx); return true; }
    }
    return false;
}

static bool has_channel(const char *name)
{
    for (auto &r : g_channels) if (r.name == name) return true;
    return false;
}

static void fire_event(scs_event_t ev, const void *info)
{
    for (auto &r : g_events) if (r.event == ev && r.cb) { r.cb(ev, info, r.ctx); return; }
}

// ---------------------------------------------------------------- scs_value_t builders

static scs_value_t vbool(bool x) { scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_bool; v.value_bool.value = x ? 1 : 0; return v; }
static scs_value_t vs32(int32_t x) { scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_s32; v.value_s32.value = x; return v; }
static scs_value_t vu32(uint32_t x) { scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_u32; v.value_u32.value = x; return v; }
static scs_value_t vs64(int64_t x) { scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_s64; v.value_s64.value = x; return v; }
static scs_value_t vf(float x) { scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_float; v.value_float.value = x; return v; }
static scs_value_t vstr(const char *s) { scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_string; v.value_string.value = s; return v; }
static scs_value_t vdplacement(double x, double y, double z, float h, float p, float r)
{
    scs_value_t v; memset(&v, 0, sizeof v); v.type = SCS_VALUE_TYPE_dplacement;
    v.value_dplacement.position.x = x; v.value_dplacement.position.y = y; v.value_dplacement.position.z = z;
    v.value_dplacement.orientation.heading = h; v.value_dplacement.orientation.pitch = p; v.value_dplacement.orientation.roll = r;
    v.value_dplacement._padding = 0;
    return v;
}

static scs_named_value_t nv(const char *name, const scs_value_t &v)
{
    scs_named_value_t n; memset(&n, 0, sizeof n);
    n.name = name; n.index = SCS_U32_NIL; n.value = v;
    return n;
}

// ---------------------------------------------------------------- small utilities

static double ms_since(std::chrono::steady_clock::time_point t)
{
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count();
}

static bool contains(const std::string &haystack, const std::string &needle)
{
    return haystack.find(needle) != std::string::npos;
}

static std::string ch_needle(const char *channel, const char *json_value)
{
    return std::string("\"") + channel + "\":" + json_value;
}

static std::string read_text_file(const std::string &path)
{
    std::string out;
    FILE *f = fopen(path.c_str(), "rb");
    if (!f) return out;
    char buf[4096]; size_t k;
    while ((k = fread(buf, 1, sizeof buf, f)) > 0) out.append(buf, k);
    fclose(f);
    return out;
}

static void set_socket_timeouts(int fd)
{
    struct timeval tv; tv.tv_sec = 5; tv.tv_usec = 0;
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
}

static int connect_once(int port, int *out_errno)
{
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) { if (out_errno) *out_errno = errno; return -1; }
    sockaddr_in a; memset(&a, 0, sizeof a);
    a.sin_family = AF_INET; a.sin_port = htons((uint16_t)port);
    inet_pton(AF_INET, "127.0.0.1", &a.sin_addr);
    if (connect(fd, (sockaddr *)&a, sizeof a) != 0) {
        int e = errno;
        close(fd);
        if (out_errno) *out_errno = e;
        return -1;
    }
    set_socket_timeouts(fd);
    return fd;
}

// Retries until the plugin's listener is up (or the deadline expires).
// True if something already listens on the port (e.g. the real game running this plugin).
// The harness must own 127.0.0.1:25555 while it drives its fake SDK.
static bool port_in_use(int port)
{
    int e = 0;
    int fd = connect_once(port, &e);
    if (fd >= 0) { close(fd); return true; }
    return false;
}

static int connect_retry(int port, int timeout_ms)
{
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
    for (;;) {
        int e = 0;
        int fd = connect_once(port, &e);
        if (fd >= 0) return fd;
        if (std::chrono::steady_clock::now() >= deadline) return -1;
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
}

// True once connection attempts are refused (listener closed / port released).
static bool wait_port_closed(int port, int window_ms)
{
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(window_ms);
    for (;;) {
        int e = 0;
        int fd = connect_once(port, &e);
        if (fd >= 0) { close(fd); }
        else if (e == ECONNREFUSED) return true;
        if (std::chrono::steady_clock::now() >= deadline) return false;
        std::this_thread::sleep_for(std::chrono::milliseconds(25));
    }
}

static bool write_all(int fd, const void *p, size_t n)
{
    const char *c = (const char *)p;
    while (n > 0) {
        ssize_t k = send(fd, c, n, 0);
        if (k < 0 && errno == EINTR) continue;
        if (k <= 0) return false;
        c += k; n -= (size_t)k;
    }
    return true;
}

// Reads exactly n bytes, bounded by a deadline (select-based).
static bool read_exact(int fd, void *p, size_t n, int timeout_ms, std::string &err)
{
    char *c = (char *)p;
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
    while (n > 0) {
        fd_set r; FD_ZERO(&r); FD_SET(fd, &r);
        timeval tv; tv.tv_sec = 0; tv.tv_usec = 100000;
        int s = select(fd + 1, &r, NULL, NULL, &tv);
        if (s < 0 && errno == EINTR) continue;
        if (s == 0) {
            if (std::chrono::steady_clock::now() >= deadline) { err = "read timeout"; return false; }
            continue;
        }
        ssize_t k = recv(fd, c, n, 0);
        if (k < 0 && errno == EINTR) continue;
        if (k <= 0) { err = (k == 0) ? "connection closed" : std::string("recv: ") + strerror(errno); return false; }
        c += k; n -= (size_t)k;
    }
    return true;
}

// Reads until the header terminator, one byte at a time (never eats the following payload/frame).
static bool read_headers(int fd, std::string &headers, int timeout_ms, std::string &err)
{
    headers.clear();
    char c;
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
    while (headers.size() < 65536) {
        long remain = (long)std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now()).count();
        if (remain <= 0) { err = "header read timeout"; return false; }
        if (!read_exact(fd, &c, 1, (int)remain + 1, err)) { err = "header read failed: " + err; return false; }
        headers.push_back(c);
        if (headers.size() >= 4 && headers.compare(headers.size() - 4, 4, "\r\n\r\n") == 0) return true;
    }
    err = "header too large";
    return false;
}

static bool read_to_eof(int fd, std::string &out, int timeout_ms, std::string &err)
{
    out.clear();
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
    for (;;) {
        fd_set r; FD_ZERO(&r); FD_SET(fd, &r);
        timeval tv; tv.tv_sec = 0; tv.tv_usec = 100000;
        int s = select(fd + 1, &r, NULL, NULL, &tv);
        if (s < 0 && errno == EINTR) continue;
        if (s == 0) {
            if (std::chrono::steady_clock::now() >= deadline) { err = "read timeout"; return false; }
            continue;
        }
        char buf[8192];
        ssize_t k = recv(fd, buf, sizeof buf, 0);
        if (k < 0 && errno == EINTR) continue;
        if (k < 0) { err = std::string("recv: ") + strerror(errno); return false; }
        if (k == 0) return true;
        out.append(buf, (size_t)k);
    }
}

// ---------------------------------------------------------------- HTTP client

struct HttpResp {
    int status = 0;
    std::string headers;
    std::string body;
};

static bool http_get(int port, const std::string &path, HttpResp &resp, std::string &err)
{
    int fd = connect_retry(port, 3000);
    if (fd < 0) { err = "connect failed (listener not up)"; return false; }
    std::string req = "GET " + path + " HTTP/1.1\r\nHost: 127.0.0.1:" + std::to_string(port) + "\r\nConnection: close\r\n\r\n";
    if (!write_all(fd, req.data(), req.size())) { err = "send request failed"; close(fd); return false; }
    bool ok = read_headers(fd, resp.headers, 5000, err);
    if (ok) {
        size_t sp = resp.headers.find(' ');
        if (sp != std::string::npos) resp.status = atoi(resp.headers.c_str() + sp + 1);
        ok = read_to_eof(fd, resp.body, 8000, err);
    }
    close(fd);
    return ok;
}

// ---------------------------------------------------------------- WebSocket client

static bool ws_open(int port, int &fd, std::string &headers, std::string &err)
{
    fd = connect_retry(port, 3000);
    if (fd < 0) { err = "connect failed (listener not up)"; return false; }
    std::string req = std::string("GET /ws HTTP/1.1\r\nHost: 127.0.0.1:") + std::to_string(port) +
        "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: " + WS_KEY +
        "\r\nSec-WebSocket-Version: 13\r\n\r\n";
    if (!write_all(fd, req.data(), req.size())) { err = "send handshake failed"; close(fd); fd = -1; return false; }
    if (!read_headers(fd, headers, 5000, err)) { close(fd); fd = -1; return false; }
    if (headers.find("101") == std::string::npos) { err = "no 101 Switching Protocols"; close(fd); fd = -1; return false; }
    if (headers.find(std::string("Sec-WebSocket-Accept: ") + WS_ACCEPT) == std::string::npos) {
        err = "wrong Sec-WebSocket-Accept";
        close(fd); fd = -1; return false;
    }
    return true;
}

static bool ws_read_frame(int fd, int &opcode, std::string &payload, int timeout_ms, std::string &err)
{
    unsigned char h[2];
    if (!read_exact(fd, h, 2, timeout_ms, err)) return false;
    opcode = h[0] & 0x0F;
    bool masked = (h[1] & 0x80) != 0;
    uint64_t len = h[1] & 0x7F;
    if (len == 126) {
        unsigned char e[2];
        if (!read_exact(fd, e, 2, timeout_ms, err)) return false;
        len = ((uint64_t)e[0] << 8) | e[1];
    } else if (len == 127) {
        unsigned char e[8];
        if (!read_exact(fd, e, 8, timeout_ms, err)) return false;
        len = 0;
        for (int i = 0; i < 8; ++i) len = (len << 8) | e[i];
    }
    if (len > 16 * 1024 * 1024) { err = "frame too large"; return false; }
    unsigned char mask[4] = {0, 0, 0, 0};
    if (masked && !read_exact(fd, mask, 4, timeout_ms, err)) return false;
    payload.assign((size_t)len, '\0');
    if (len && !read_exact(fd, &payload[0], (size_t)len, timeout_ms, err)) return false;
    if (masked) for (size_t i = 0; i < payload.size(); ++i) payload[i] = (char)(payload[i] ^ mask[i & 3]);
    return true;
}

static bool ws_send_masked_text(int fd, const std::string &text, std::string &err)
{
    std::vector<unsigned char> f;
    f.push_back(0x81);
    size_t n = text.size();
    if (n < 126) f.push_back((unsigned char)(0x80 | n));
    else if (n < 65536) { f.push_back((unsigned char)(0x80 | 126)); f.push_back((unsigned char)(n >> 8)); f.push_back((unsigned char)n); }
    else { f.push_back((unsigned char)(0x80 | 127)); for (int i = 7; i >= 0; --i) f.push_back((unsigned char)(n >> (8 * i))); }
    unsigned char mask[4] = {0x12, 0x34, 0x56, 0x78};
    f.push_back(mask[0]); f.push_back(mask[1]); f.push_back(mask[2]); f.push_back(mask[3]);
    for (size_t i = 0; i < n; ++i) f.push_back((unsigned char)(text[i] ^ mask[i & 3]));
    if (!write_all(fd, f.data(), f.size())) { err = "ws send failed"; return false; }
    return true;
}

// ---------------------------------------------------------------- input event polling

struct InputEvt { scs_u32_t index = 0; bool down = false; };

// Simulates one game frame per call: callback polled with first_in_frame until not_found.
static bool poll_input_event(InputEvt &out, int timeout_ms, std::string &err)
{
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeout_ms);
    while (std::chrono::steady_clock::now() < deadline) {
        scs_input_event_t ev; memset(&ev, 0, sizeof ev);
        scs_result_t r = g_input_cb(&ev, SCS_INPUT_EVENT_CALLBACK_FLAG_first_in_frame, g_input_ctx);
        if (r == SCS_RESULT_ok) {
            out.index = ev.input_index;
            out.down = ev.value_bool.value != 0;
            return true;
        }
        if (r != SCS_RESULT_not_found) { err = "input callback returned error " + std::to_string((int)r); return false; }
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    err = "timeout waiting for input event";
    return false;
}

static bool poll_no_input_event(int window_ms)
{
    InputEvt ev;
    std::string e;
    return !poll_input_event(ev, window_ms, e);
}

static int mix_index(const char *mix)
{
    for (size_t i = 0; i < g_device_inputs.size(); ++i)
        if (g_device_inputs[i].name && std::string(g_device_inputs[i].name) == mix) return (int)i;
    return -1;
}

static bool valid_device_name(const char *s)
{
    if (!s || !*s) return false;
    for (const char *p = s; *p; ++p) {
        char c = *p;
        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
    }
    return true;
}

static bool valid_display_name(const char *s)
{
    if (!s || !*s) return false;
    for (const char *p = s; *p; ++p) {
        char c = *p;
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == ' ' || c == '.')) return false;
    }
    return true;
}

// ---------------------------------------------------------------- plugin entry points

typedef scs_result_t (*telemetry_init_fn)(const scs_u32_t, const scs_telemetry_init_params_t *const);
typedef void (*telemetry_shutdown_fn)(void);
typedef scs_result_t (*input_init_fn)(const scs_u32_t, const scs_input_init_params_t *const);
typedef void (*input_shutdown_fn)(void);

static telemetry_init_fn g_telemetry_init = nullptr;
static telemetry_shutdown_fn g_telemetry_shutdown = nullptr;
static input_init_fn g_input_init = nullptr;
static input_shutdown_fn g_input_shutdown = nullptr;

// ---------------------------------------------------------------- main

int main(int argc, char **argv)
{
    signal(SIGPIPE, SIG_IGN);
    signal(SIGALRM, on_alarm);
    alarm(120);

    const char *dylib = argc > 1 ? argv[1] : "../../build/out/ats_codriver.dylib";
    printf("== ATS Co-Driver plugin self-test (macOS x86_64) ==\n");
    printf("plugin: %s\n", dylib);

    // The plugin binds 127.0.0.1:25555 and the test drives its own fake-SDK instance on that
    // exact port, so another instance (typically the real game) must not be running.
    if (port_in_use(PORT)) {
        printf("[FAIL] port %d is already in use: another ATS Co-Driver plugin instance is running\n", PORT);
        printf("       (most likely American Truck Simulator itself). Quit the game and re-run 'make test'.\n");
        return 1;
    }

    // Isolated user data root (unless the caller pins CODRIVER_HOME, e.g. to verify the
    // real default location ~/Library/Application Support/ATS Co-Driver).
    std::string home;
    bool home_is_temp = false;
    const char *pinned_home = getenv("CODRIVER_HOME");
    if (pinned_home && *pinned_home) {
        home = pinned_home;
    } else {
        char tmp_template[] = "/tmp/ats-codriver-harness-XXXXXX";
        char *tmp = mkdtemp(tmp_template);
        if (!tmp) { printf("[FAIL] mkdtemp: %s\n", strerror(errno)); return 1; }
        home = tmp;
        home_is_temp = true;
        setenv("CODRIVER_HOME", home.c_str(), 1);
    }
    std::filesystem::create_directories(home + "/web");
    {
        FILE *f = fopen((home + "/web/index.html").c_str(), "wb");
        if (f) { fputs("<html>ATS Co-Driver harness index</html>\n", f); fclose(f); }
    }
    printf("CODRIVER_HOME=%s\n", home.c_str());

    // ---------------------------------------------------------- load the dylib
    void *handle = dlopen(dylib, RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
        printf("[FAIL] dlopen: %s\n", dlerror());
        return 1;
    }
    check(true, "dlopen succeeded");

    g_telemetry_init = (telemetry_init_fn)dlsym(handle, "scs_telemetry_init");
    g_telemetry_shutdown = (telemetry_shutdown_fn)dlsym(handle, "scs_telemetry_shutdown");
    g_input_init = (input_init_fn)dlsym(handle, "scs_input_init");
    g_input_shutdown = (input_shutdown_fn)dlsym(handle, "scs_input_shutdown");
    if (!check(g_telemetry_init && g_telemetry_shutdown && g_input_init && g_input_shutdown,
               "exports present: scs_telemetry_init/shutdown, scs_input_init/shutdown")) {
        printf("\nRESULT: FAILED to resolve plugin entry points\n");
        return 1;
    }

    // ---------------------------------------------------------- phase 1: telemetry
    printf("\n-- phase 1: telemetry --\n");

    {
        scs_telemetry_init_params_v100_t bad = make_telemetry_params();
        check(g_telemetry_init(SCS_MAKE_VERSION(9, 9), (const scs_telemetry_init_params_t *)&bad) == SCS_RESULT_unsupported,
              "scs_telemetry_init(9.9) returns SCS_RESULT_unsupported");
        scs_input_init_params_v100_t badi = make_input_params();
        check(g_input_init(SCS_MAKE_VERSION(9, 9), (const scs_input_init_params_t *)&badi) == SCS_RESULT_unsupported,
              "scs_input_init(9.9) returns SCS_RESULT_unsupported");
    }

    scs_telemetry_init_params_v100_t tparams = make_telemetry_params();
    check(g_telemetry_init(SCS_TELEMETRY_VERSION_1_01, (const scs_telemetry_init_params_t *)&tparams) == SCS_RESULT_ok,
          "scs_telemetry_init(1.01) returns SCS_RESULT_ok");
    check(g_saw_game_log_ready, "telemetry: game log callback got the 'telemetry ready' message");

    check(g_channels.size() == EXPECTED_CHANNELS, "telemetry: registered %zu channels (expected %zu)", g_channels.size(), EXPECTED_CHANNELS);
    check(g_events.size() == EXPECTED_EVENTS, "telemetry: registered %zu events (expected %zu)", g_events.size(), EXPECTED_EVENTS);

    bool channels_ok = has_channel(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement) && has_channel(SCS_TELEMETRY_TRUCK_CHANNEL_speed) &&
                       has_channel(SCS_TELEMETRY_TRUCK_CHANNEL_fuel) && has_channel(SCS_TELEMETRY_CHANNEL_game_time) &&
                       has_channel(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_speed_limit) && has_channel(SCS_TELEMETRY_JOB_CHANNEL_cargo_damage);
    check(channels_ok, "telemetry: world_placement/speed/fuel/game_time/navigation/job channels registered");

    bool types_ok = true;
    for (auto &r : g_channels) {
        if (r.name == SCS_TELEMETRY_TRUCK_CHANNEL_world_placement) types_ok = types_ok && (r.type == SCS_VALUE_TYPE_dplacement);
        if (r.name == SCS_TELEMETRY_TRUCK_CHANNEL_speed) types_ok = types_ok && (r.type == SCS_VALUE_TYPE_float);
        if (!(r.flags & SCS_TELEMETRY_CHANNEL_FLAG_no_value)) types_ok = false;
    }
    check(types_ok, "telemetry: channel value types + FLAG_no_value registrations correct");

    bool ev_paused = false, ev_started = false, ev_cfg = false, ev_gameplay = false;
    for (auto &r : g_events) {
        if (r.event == SCS_TELEMETRY_EVENT_paused) ev_paused = true;
        if (r.event == SCS_TELEMETRY_EVENT_started) ev_started = true;
        if (r.event == SCS_TELEMETRY_EVENT_configuration) ev_cfg = true;
        if (r.event == SCS_TELEMETRY_EVENT_gameplay) ev_gameplay = true;
    }
    check(ev_paused && ev_started && ev_cfg && ev_gameplay,
          "telemetry: paused/started/configuration/gameplay events registered");

    // Feed representative channel values.
    int fed = 0, feed_total = 0;
    auto feed = [&](const char *name, const scs_value_t &v) { ++feed_total; if (feed_channel(name, v)) ++fed; };
    feed(SCS_TELEMETRY_CHANNEL_game_time, vu32(987654));
    feed(SCS_TELEMETRY_CHANNEL_next_rest_stop, vs32(1200));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement, vdplacement(1000.5, 20.25, -300.75, 0.25f, 0.01f, -0.02f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_speed, vf(22.5f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_engine_rpm, vf(1450.5f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_engine_gear, vs32(7));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_displayed_gear, vs32(7));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_fuel, vf(0.5f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_fuel_warning, vbool(false));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_parking_brake, vbool(true));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_electric_enabled, vbool(true));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_engine_enabled, vbool(true));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_light_low_beam, vbool(true));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_odometer, vf(1234.5f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_distance, vf(1234.5f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_time, vf(3600.0f));
    feed(SCS_TELEMETRY_TRUCK_CHANNEL_navigation_speed_limit, vf(29.06f));
    feed(SCS_TELEMETRY_JOB_CHANNEL_cargo_damage, vf(0.05f));
    check(fed == feed_total, "telemetry: fed %d/%d representative channel values", fed, feed_total);

    // Initial state: paused until a 'started' event arrives.
    {
        HttpResp r; std::string err;
        bool ok = http_get(PORT, "/state", r, err);
        check(ok && r.status == 200, "GET /state returns HTTP 200 JSON%s%s", ok ? "" : ": ", ok ? "" : err.c_str());
        std::string cl = "Content-Length: " + std::to_string(r.body.size());
        check(contains(r.headers, "Content-Type: application/json") && contains(r.headers, cl),
              "GET /state: application/json + correct Content-Length (%zu bytes)", r.body.size());
        check(contains(r.body, "\"game\":\"ats 1.8\""), "state.game == \"ats 1.8\" (game_id + SDK game version)");
        check(contains(r.body, "\"paused\":true"), "state.paused is true before any started event");
        check(contains(r.body, ch_needle(SCS_TELEMETRY_TRUCK_CHANNEL_speed, "22.5")), "state.ch speed == 22.5");
        check(contains(r.body, ch_needle(SCS_TELEMETRY_TRUCK_CHANNEL_fuel, "0.5")), "state.ch fuel == 0.5");
        check(contains(r.body, ch_needle(SCS_TELEMETRY_CHANNEL_game_time, "987654")), "state.ch game.time == 987654");
        check(contains(r.body, ch_needle(SCS_TELEMETRY_TRUCK_CHANNEL_world_placement,
                    "{\"pos\":[1000.500,20.250,-300.750],\"rot\":[0.25000,0.01000,-0.02000]}")),
              "state.ch world_placement position+rotation rendered as JSON");
        check(contains(r.body, ch_needle(SCS_TELEMETRY_TRUCK_CHANNEL_parking_brake, "true")), "state.ch parking_brake == true");
    }

    // Configuration + gameplay + paused/started events.
    {
        std::vector<scs_named_value_t> attrs;
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_brand_id, vstr("kenworth")));
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_brand, vstr("Kenworth")));
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_name, vstr("W900")));
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_fuel_capacity, vf(800.0f)));
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_forward_gear_count, vu32(18)));
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_reverse_gear_count, vu32(4)));
        attrs.push_back(scs_named_value_t{});
        scs_telemetry_configuration_t cfg{};
        cfg.id = SCS_TELEMETRY_CONFIG_truck;
        cfg.attributes = attrs.data();
        fire_event(SCS_TELEMETRY_EVENT_configuration, &cfg);
    }
    {
        std::vector<scs_named_value_t> attrs;
        attrs.push_back(nv(SCS_TELEMETRY_CONFIG_ATTRIBUTE_cargo_accessory_id, vstr("cargo_harness")));
        attrs.push_back(scs_named_value_t{});
        scs_telemetry_configuration_t cfg{};
        cfg.id = SCS_TELEMETRY_CONFIG_job;
        cfg.attributes = attrs.data();
        fire_event(SCS_TELEMETRY_EVENT_configuration, &cfg);
    }
    {
        std::vector<scs_named_value_t> attrs;
        attrs.push_back(nv(SCS_TELEMETRY_GAMEPLAY_EVENT_ATTRIBUTE_revenue, vs64(12345)));
        attrs.push_back(nv(SCS_TELEMETRY_GAMEPLAY_EVENT_ATTRIBUTE_cargo_damage, vf(0.02f)));
        attrs.push_back(nv(SCS_TELEMETRY_GAMEPLAY_EVENT_ATTRIBUTE_distance_km, vf(450.5f)));
        attrs.push_back(nv(SCS_TELEMETRY_GAMEPLAY_EVENT_ATTRIBUTE_auto_park_used, vbool(true)));
        attrs.push_back(scs_named_value_t{});
        scs_telemetry_gameplay_event_t gp{};
        gp.id = SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered;
        gp.attributes = attrs.data();
        fire_event(SCS_TELEMETRY_EVENT_gameplay, &gp);
    }
    fire_event(SCS_TELEMETRY_EVENT_paused, nullptr);
    fire_event(SCS_TELEMETRY_EVENT_started, nullptr);

    {
        HttpResp r; std::string err;
        bool ok = http_get(PORT, "/state", r, err);
        check(ok && r.status == 200, "GET /state after started event returns HTTP 200%s%s", ok ? "" : ": ", ok ? "" : err.c_str());
        check(contains(r.body, "\"paused\":false"), "state.paused flips to false on the started event");
        check(contains(r.body, std::string("\"cfg\":{\"") + SCS_TELEMETRY_CONFIG_truck + "\":{\"brand_id\":\"kenworth\",\"brand\":\"Kenworth\",\"name\":\"W900\",\"fuel.capacity\":800,\"gears.forward\":18,\"gears.reverse\":4}"),
              "state.cfg.truck rendered from the configuration event");
        check(contains(r.body, std::string("\"") + SCS_TELEMETRY_CONFIG_job + "\":{\"cargo.accessory.id\":\"cargo_harness\"}"),
              "state.cfg.job rendered from the configuration event");
        check(contains(r.body, std::string("\"events\":[{\"id\":\"") + SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered + "\",\"time\":"),
              "state.events contains the gameplay event");
        check(contains(r.body, "\"revenue\":12345") && contains(r.body, "\"cargo.damage\":0.02"),
              "state.events gameplay attributes serialized (revenue/cargo.damage)");
    }

    // HTTP static file serving from <CODRIVER_HOME>/web (POSIX path join in serve_file).
    {
        HttpResp r; std::string err;
        bool ok = http_get(PORT, "/", r, err);
        check(ok && r.status == 200 && contains(r.body, "ATS Co-Driver harness index"),
              "GET / serves <CODRIVER_HOME>/web/index.html (%zu bytes)", r.body.size());
        check(contains(r.headers, "Content-Type: text/html; charset=utf-8"), "GET / has text/html content type");
    }
    {
        HttpResp r; std::string err;
        bool ok = http_get(PORT, "/../secret", r, err);
        check(ok && r.status == 403, "GET /../secret rejected with HTTP 403 (path traversal guarded)");
    }
    {
        HttpResp r; std::string err;
        bool ok = http_get(PORT, "/missing.js", r, err);
        check(ok && r.status == 404, "GET /missing.js returns HTTP 404");
    }

    // WebSocket: handshake, push rate, state payload, abrupt-reset survival.
    {
        int wfd = -1; std::string headers, err;
        bool opened = ws_open(PORT, wfd, headers, err);
        check(opened, "WebSocket /ws handshake accepted (RFC 6455 accept key verified)%s%s",
              opened ? "" : ": ", opened ? "" : err.c_str());
        if (opened) {
            std::string first;
            bool frames_ok = true;
            auto t0 = std::chrono::steady_clock::now();
            for (int i = 0; i < 5; ++i) {
                int op = 0; std::string payload;
                if (!ws_read_frame(wfd, op, payload, 5000, err)) { frames_ok = false; break; }
                if (op != 1) frames_ok = false;
                if (i == 0) first = payload;
            }
            double elapsed = ms_since(t0);
            check(frames_ok, "WebSocket: received 5 text frames with JSON state%s%s", frames_ok ? "" : ": ", frames_ok ? "" : err.c_str());
            check(contains(first, "\"game\":\"ats 1.8\"") && contains(first, ch_needle(SCS_TELEMETRY_TRUCK_CHANNEL_speed, "22.5")),
                  "WebSocket first frame is live state JSON (speed 22.5)");
            check(contains(first, std::string("\"cfg\":{\"") + SCS_TELEMETRY_CONFIG_truck + "\":") &&
                  contains(first, std::string("\"events\":[{\"id\":\"") + SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered + "\""),
                  "WebSocket frame carries configuration + gameplay events");
            check(elapsed >= 10.0 && elapsed <= 1500.0, "WebSocket push rate ~60 Hz (5 frames in %.1f ms)", elapsed);

            // Abrupt reset with SIGPIPE back at its default disposition: if the plugin failed to
            // set SO_NOSIGPIPE, its next send would raise SIGPIPE and kill this whole process.
            struct linger lg; lg.l_onoff = 1; lg.l_linger = 0;
            setsockopt(wfd, SOL_SOCKET, SO_LINGER, &lg, sizeof lg);
            signal(SIGPIPE, SIG_DFL);
            close(wfd);
            std::this_thread::sleep_for(std::chrono::milliseconds(150));
            HttpResp r; std::string e2;
            bool ok2 = http_get(PORT, "/state", r, e2);
            signal(SIGPIPE, SIG_IGN);
            check(ok2 && r.status == 200, "plugin survives abrupt WS client reset (no SIGPIPE process kill)");
        }
    }

    // ---------------------------------------------------------- phase 2: input
    printf("\n-- phase 2: input (semantical device) --\n");
    {
        scs_input_init_params_v100_t iparams = make_input_params();
        check(g_input_init(SCS_INPUT_VERSION_1_00, (const scs_input_init_params_t *)&iparams) == SCS_RESULT_ok,
              "scs_input_init(1.00) returns SCS_RESULT_ok");
        check(g_device_captured, "input: register_device called");
        check(g_device.type == SCS_INPUT_DEVICE_TYPE_semantical, "input: device type is semantical");
        check(valid_device_name(g_device.name), "input: device name \"%s\" uses [a-z0-9_] only", g_device.name ? g_device.name : "(null)");
        check(valid_display_name(g_device.display_name), "input: display name \"%s\" uses allowed characters (no '-')", g_device.display_name ? g_device.display_name : "(null)");
        check(g_device.input_count == EXPECTED_MIXES, "input: %u mixes registered (expected %zu)", g_device.input_count, EXPECTED_MIXES);
        bool inputs_ok = (g_input_cb != nullptr);
        std::set<std::string> seen;
        for (auto &in : g_device_inputs) {
            if (!valid_device_name(in.name) || !valid_display_name(in.display_name)) inputs_ok = false;
            if (in.value_type != SCS_VALUE_TYPE_bool) inputs_ok = false;
            if (!seen.insert(in.name ? in.name : "").second) inputs_ok = false;
        }
        check(inputs_ok, "input: every mix name/display_name valid, unique, bool-typed");
        check(mix_index("light") >= 0 && mix_index("activate") >= 0 && mix_index("radioup") >= 0,
              "input: semantical mixes include light/activate/radioup");
    }

    {
        int wfd = -1; std::string headers, err;
        bool opened = ws_open(PORT, wfd, headers, err);
        check(opened, "input: WebSocket reconnected for press commands%s%s", opened ? "" : ": ", opened ? "" : err.c_str());
        if (opened) {
            check(ws_send_masked_text(wfd, "{\"press\":\"bogus\",\"hold\":100}", err), "input: sent {\"press\":\"bogus\"} (unknown mix)");
            {
                int op = 0; std::string payload;
                check(ws_read_frame(wfd, op, payload, 3000, err), "input: stream still alive after unknown mix");
            }
            check(poll_no_input_event(80), "input: unknown mix produces no input event");

            check(ws_send_masked_text(wfd, "{\"press\":\"light\",\"hold\":200}", err),
                  "input: sent {\"press\":\"light\",\"hold\":200} over WS");
            InputEvt press;
            bool got_press = poll_input_event(press, 1500, err);
            auto t_press = std::chrono::steady_clock::now();
            int light = mix_index("light");
            check(got_press, "input: press event delivered within 1.5 s%s%s", got_press ? "" : ": ", got_press ? "" : err.c_str());
            check(got_press && (int)press.index == light && press.down,
                  "input: pressed mix is 'light' (index %d, value true)", got_press ? (int)press.index : -1);
            check(poll_no_input_event(100), "input: no spurious events while light is held");

            InputEvt release;
            bool got_release = poll_input_event(release, 2000, err);
            auto t_release = std::chrono::steady_clock::now();
            check(got_release && (int)release.index == light && !release.down,
                  "input: release (value false) delivered after hold");
            double held = std::chrono::duration<double, std::milli>(t_release - t_press).count();
            check(got_press && got_release && held >= 120.0 && held <= 1200.0,
                  "input: hold lasted ~200 ms (%.0f ms between press and release)", held);
            check(poll_no_input_event(100), "input: no repeated events after release");
            close(wfd);
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
    }

    // ---------------------------------------------------------- phase 3: shutdown / re-init
    printf("\n-- phase 3: shutdown / re-init cycle --\n");
    std::this_thread::sleep_for(std::chrono::milliseconds(1100));   // let the 1 Hz snapshot tick land
    g_input_shutdown();
    check(true, "scs_input_shutdown completed without crash");
    g_telemetry_shutdown();
    check(wait_port_closed(PORT, 4000), "port %d released after scs_telemetry_shutdown", PORT);

    {
        scs_telemetry_init_params_v100_t t2 = make_telemetry_params();
        check(g_telemetry_init(SCS_TELEMETRY_VERSION_1_00, (const scs_telemetry_init_params_t *)&t2) == SCS_RESULT_ok,
              "re-init (SDK reload cycle): scs_telemetry_init(1.00) returns SCS_RESULT_ok");
        HttpResp r; std::string err;
        bool ok = http_get(PORT, "/state", r, err);
        check(ok && r.status == 200 && contains(r.body, ch_needle(SCS_TELEMETRY_TRUCK_CHANNEL_speed, "22.5")),
              "re-init: /state served again on the same port with retained telemetry");
        check(g_channels.size() == EXPECTED_CHANNELS * 2, "re-init: channels registered again (%zu total)", g_channels.size());
        g_telemetry_shutdown();
        check(wait_port_closed(PORT, 4000), "re-init: port released after the second shutdown");
    }
    {
        g_device_captured = false;
        scs_input_init_params_v100_t i2 = make_input_params();
        check(g_input_init(SCS_INPUT_VERSION_1_00, (const scs_input_init_params_t *)&i2) == SCS_RESULT_ok,
              "re-init: scs_input_init returns SCS_RESULT_ok after shutdown");
        check(g_device_captured, "re-init: input device registered again");
        g_input_shutdown();
        check(true, "re-init: scs_input_shutdown completed without crash");
    }

    // ---------------------------------------------------------- phase 4: unload / plugin.log
    printf("\n-- phase 4: unload / plugin.log --\n");
    check(dlclose(handle) == 0, "dlclose succeeded (POSIX destructor runs)");
    std::this_thread::sleep_for(std::chrono::milliseconds(250));

    {
        std::string log = read_text_file(home + "/logs/plugin.log");
        check(!log.empty(), "plugin.log written at <CODRIVER_HOME>/logs/plugin.log (%zu bytes)", log.size());
        check(contains(log, "ATS Co-Driver plugin loaded"), "plugin.log: load line");
        check(contains(log, "telemetry init: ats 1.8 (American Truck Simulator)"),
              "plugin.log: telemetry init line with game id/version");
        check(contains(log, std::string("config ") + SCS_TELEMETRY_CONFIG_truck + " {"),
              "plugin.log: truck configuration event logged");
        check(contains(log, std::string("gameplay {\"id\":\"") + SCS_TELEMETRY_GAMEPLAY_EVENT_job_delivered + "\""),
              "plugin.log: gameplay event logged");
        check(contains(log, "snap {"), "plugin.log: 1 Hz state snapshot lines");
        check(contains(log, "input device register: 0"), "plugin.log: input device registration succeeded");
        check(contains(log, "press light (200 ms)"), "plugin.log: press command logged");
        check(contains(log, "press unknown mix 'bogus'"), "plugin.log: unknown mix ignored safely");
        check(contains(log, "telemetry shutdown"), "plugin.log: telemetry shutdown line");
        check(contains(log, "unloaded"), "plugin.log: unloaded line (POSIX destructor ran)");

        printf("\n-- plugin.log (tail) --\n");
        std::vector<std::string> lines;
        size_t start = 0;
        while (start <= log.size()) {
            size_t e = log.find('\n', start);
            if (e == std::string::npos) e = log.size();
            lines.push_back(log.substr(start, e - start));
            if (e == log.size()) break;
            start = e + 1;
        }
        size_t from = lines.size() > 14 ? lines.size() - 14 : 0;
        for (size_t i = from; i < lines.size(); ++i) printf("  %s\n", lines[i].c_str());
    }

    if (home_is_temp) {
        if (g_fail == 0) {
            std::error_code ec;
            std::filesystem::remove_all(home, ec);
        } else {
            printf("\nTemporary CODRIVER_HOME kept for debugging: %s\n", home.c_str());
        }
    }

    printf("\nRESULT: %d passed, %d failed -> %s\n", g_pass, g_fail, g_fail == 0 ? "PASS" : "FAIL");
    alarm(0);
    return g_fail == 0 ? 0 : 1;
}
