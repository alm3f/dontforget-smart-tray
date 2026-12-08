#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p build/arduino build/artifacts build/downloads build/cache
# Use installed packages/libraries; never install, update, upload or discover ports.
# Explicit config avoids reading the operator's Arduino CLI configuration.
cat > build/arduino-cli.yaml <<EOF
directories:
  data: /Users/temicide/Library/Arduino15
  user: /Users/temicide/Documents/Arduino
  downloads: $PWD/build/downloads
build_cache:
  path: $PWD/build/cache
updater:
  enable_notification: false
EOF
exec arduino-cli --no-color \
  --config-file "$PWD/build/arduino-cli.yaml" compile \
  --fqbn esp8266:esp8266:nodemcuv2 --warnings all \
  --discovery-timeout 0s \
  --build-property compiler.cpp.extra_flags=-DDF_USE_OPERATOR_CONFIG=0 \
  --build-path "$PWD/build/arduino" --output-dir "$PWD/build/artifacts" \
  "$PWD/TrayNode"
