#!/bin/sh
# Run from the repository root on macOS with Apple Command Line Tools.
set -eu
mkdir -p .local/tmp .local/modules docs/screenshots
export TMPDIR="$PWD/.local/tmp"
export CFFIXED_USER_HOME="$PWD/.local"
node scripts/build.mjs --check
clang -Wno-deprecated-declarations -fmodules-cache-path="$PWD/.local/modules" -framework Cocoa -framework WebKit tests/webkit/capture.m -o .local/capture
.local/capture handoff 1440 960 docs/screenshots/01-handoff.png
.local/capture consent 1280 860 docs/screenshots/02-consent.png
.local/capture inspection 1280 900 docs/screenshots/03-inspection.png
.local/capture mobile 390 844 .local/mobile.png
.local/capture units 1280 860 .local/units.png
