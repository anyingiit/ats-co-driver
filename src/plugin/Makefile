# ATS Co-Driver - SCS telemetry + input plugin (macOS x86_64 port)
#
# The game (American Truck Simulator) is x86_64 and runs under Rosetta, so the plugin must be
# x86_64 even on an Apple Silicon Mac. The game loads every loadable file from
# <game>.app/Contents/MacOS/plugins, so the artifact is build/out/ats_codriver.dylib.
#
#   make mac    build the plugin dylib (ad-hoc signed)
#   make test   build + run the game-free self-test harness (dlopen + fake SCS SDK)
#   make clean

CXX ?= clang++
ARCH := x86_64
SDK_INC := sdk/include
OUT := ../../build/out
DYLIB := $(OUT)/ats_codriver.dylib
HARNESS := $(OUT)/codriver_harness

CXXFLAGS := -std=c++17 -O2 -Wall -Wextra -arch $(ARCH) -fvisibility=hidden -I $(SDK_INC)
PLUGIN_LDFLAGS := -arch $(ARCH) -dynamiclib -pthread

.PHONY: all mac test clean
all: mac

mac: $(DYLIB)

$(DYLIB): codriver.cpp $(wildcard $(SDK_INC)/*.h) $(wildcard $(SDK_INC)/*/*.h)
	@mkdir -p $(OUT)
	$(CXX) $(CXXFLAGS) $(PLUGIN_LDFLAGS) -o $@ codriver.cpp
	-xattr -d com.apple.quarantine $@ 2>/dev/null || true
	codesign -f -s - $@
	@file $@

$(HARNESS): test/harness.cpp
	@mkdir -p $(OUT)
	$(CXX) -std=c++17 -O2 -Wall -Wextra -arch $(ARCH) -I $(SDK_INC) -o $@ test/harness.cpp
	codesign -f -s - $@

test: mac $(HARNESS)
	$(HARNESS) $(DYLIB)

clean:
	rm -f $(DYLIB) $(HARNESS)
