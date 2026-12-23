#!/bin/bash
# Xcode「Build plugin runtime prelude」阶段经 with-environment.sh 调用：生成插件运行时前导的字节码并放进 App 包
set -euo pipefail

cd "$SRCROOT/.."
exec "$NODE_BINARY" scripts/build-plugin-runtime.mjs hermes \
    "$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/pluginRuntime.hbc"
