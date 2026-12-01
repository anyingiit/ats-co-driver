#!/bin/bash
# Builds the macOS (Apple Silicon) Piper voice engine into build/tools/piper-mac/.
#
# Why this exists: the official macOS Piper archives of release 2023.11.14-2
# are broken for this use:
#   - piper_macos_aarch64.tar.gz actually contains x86_64 binaries, and
#   - neither macOS archive ships the .dylib files Piper needs
#     (libespeak-ng, libpiper_phonemize, libonnxruntime), so it cannot start.
# This script builds Piper 1.2.0 (the version and CLI Co-Driver's server expects)
# from source for arm64, takes the official ONNX Runtime 1.14.1 libraries from
# the Microsoft.ML.OnnxRuntime NuGet package, and assembles a self-contained,
# ad-hoc-signed piper/ directory.
#
# It also applies build/macos/patches/*: a small backport that makes Piper
# understand the multi-codepoint phonemes ("aɪ", "aʊ", "eɪ", ...) used by the
# current rhasspy/piper-voices models (the 2023 Piper release only accepts
# single-codepoint phonemes and refuses to load those voice configs).
#
# Needs: Xcode command line tools (clang/make), cmake (brew install cmake),
#        curl, unzip, git, and internet access for the one-time download.
# Output: build/tools/piper-mac/{piper,libespeak-ng.1.dylib,
#         libpiper_phonemize.1.dylib,libonnxruntime.1.14.1.dylib,
#         espeak-ng-data/,LICENSE.md}
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORK="$ROOT/build/tools/piper-src"
OUT="$ROOT/build/tools/piper-mac"
PATCHES="$ROOT/build/macos/patches"
PIPER_TAG=2023.11.14-2
PP_ZIP_URL="https://github.com/rhasspy/piper-phonemize/archive/refs/heads/master.zip"
ORT_VERSION=1.14.1
ORT_NUPKG_URL="https://www.nuget.org/api/v2/package/Microsoft.ML.OnnxRuntime/${ORT_VERSION}"

say() { printf '\n== %s\n' "$*"; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "missing required tool: $1" >&2; exit 1; }; }

say "Checking build tools"
need curl; need unzip; need git; need make; need clang
if ! command -v cmake >/dev/null 2>&1; then
  echo "cmake not found; trying: brew install cmake" >&2
  command -v brew >/dev/null 2>&1 || { echo "install cmake first (https://cmake.org or Homebrew)" >&2; exit 1; }
  brew install cmake
fi
JOBS=$(sysctl -n hw.ncpu 2>/dev/null || echo 4)
mkdir -p "$WORK"

say "Fetching Piper $PIPER_TAG source"
if [ ! -d "$WORK/piper/.git" ]; then
  rm -rf "$WORK/piper"
  git clone --depth 1 --branch "$PIPER_TAG" https://github.com/rhasspy/piper.git "$WORK/piper"
fi

say "Fetching piper-phonemize source"
if [ ! -f "$WORK/piper-phonemize/src/phoneme_ids.cpp" ]; then
  rm -rf "$WORK/piper-phonemize" "$WORK/piper-phonemize-master" "$WORK/piper-phonemize.zip"
  curl -fsSL --retry 3 -o "$WORK/piper-phonemize.zip" "$PP_ZIP_URL"
  unzip -q "$WORK/piper-phonemize.zip" -d "$WORK"
  mv "$WORK/piper-phonemize-master" "$WORK/piper-phonemize"
fi

say "Fetching ONNX Runtime $ORT_VERSION (NuGet package, macOS arm64 binary + headers)"
if [ ! -f "$WORK/ort/lib/libonnxruntime.1.14.1.dylib" ]; then
  rm -rf "$WORK/ort" "$WORK/ort-unpack" "$WORK/ort.nupkg"
  curl -fsSL --retry 3 -o "$WORK/ort.nupkg" "$ORT_NUPKG_URL"
  mkdir -p "$WORK/ort-unpack" "$WORK/ort/include" "$WORK/ort/lib"
  ( cd "$WORK/ort-unpack" && unzip -q -o "$WORK/ort.nupkg" 'build/native/include/*' 'runtimes/osx.10.14-arm64/native/libonnxruntime.dylib' )
  cp "$WORK/ort-unpack/build/native/include/"*.h "$WORK/ort/include/"
  cp "$WORK/ort-unpack/runtimes/osx.10.14-arm64/native/libonnxruntime.dylib" "$WORK/ort/lib/libonnxruntime.1.14.1.dylib"
  ln -sf libonnxruntime.1.14.1.dylib "$WORK/ort/lib/libonnxruntime.dylib"
fi
file "$WORK/ort/lib/libonnxruntime.1.14.1.dylib"

say "Applying multi-codepoint phoneme patch"
apply_patch() { # dir patchfile
  if patch -d "$1" -p1 -R --dry-run -s -f -i "$2" >/dev/null 2>&1; then
    echo "already applied: $2"
  else
    patch -d "$1" -p1 -s -f -i "$2"
  fi
}
apply_patch "$WORK/piper-phonemize" "$PATCHES/piper-phonemize-multicodepoint.patch"
apply_patch "$WORK/piper" "$PATCHES/piper-multicodepoint.patch"

say "Building piper-phonemize"
cd "$WORK/piper-phonemize"
rm -rf build
cmake -B build -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX="$WORK/piper-phonemize-install" \
  -DONNXRUNTIME_DIR="$WORK/ort"
cmake --build build --parallel "$JOBS"
rm -rf "$WORK/piper-phonemize-install"
cmake --install build

say "Building Piper"
cd "$WORK/piper"
rm -rf build
cmake -B build -DCMAKE_BUILD_TYPE=Release \
  "-DPIPER_PHONEMIZE_DIR=$WORK/piper-phonemize-install"
cmake --build build --parallel "$JOBS"

say "Assembling $OUT"
rm -rf "$OUT"
mkdir -p "$OUT"
cp "$WORK/piper/build/piper" "$OUT/piper"
cp "$WORK/piper-phonemize-install/lib/libespeak-ng.1.52.0.1.dylib" "$OUT/libespeak-ng.1.dylib"
cp "$WORK/piper-phonemize-install/lib/libpiper_phonemize.1.2.0.dylib" "$OUT/libpiper_phonemize.1.dylib"
cp "$WORK/piper-phonemize-install/lib/libonnxruntime.1.14.1.dylib" "$OUT/libonnxruntime.1.14.1.dylib"
cp -R "$WORK/piper-phonemize-install/share/espeak-ng-data" "$OUT/espeak-ng-data"
cp "$WORK/piper/LICENSE.md" "$OUT/LICENSE.md"
chmod +x "$OUT/piper"
cd "$OUT"
install_name_tool -add_rpath @loader_path piper 2>/dev/null || true
for lib in libespeak-ng.1.dylib libpiper_phonemize.1.dylib libonnxruntime.1.14.1.dylib; do
  install_name_tool -id "@rpath/$lib" "$lib"
  install_name_tool -add_rpath @loader_path "$lib" 2>/dev/null || true
done
# Ad-hoc sign everything (the app bundle is signed again by build-macos.mjs anyway)
codesign --force --sign - piper libespeak-ng.1.dylib libpiper_phonemize.1.dylib libonnxruntime.1.14.1.dylib

say "Verifying"
otool -L "$OUT/piper"
"$OUT/piper" --help >/dev/null
echo ""
echo "built $OUT ($(du -sh "$OUT" | cut -f1))"
