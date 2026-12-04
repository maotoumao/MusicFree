#!/bin/bash
# Xcode「Bundle React Native code and images」阶段经 with-environment.sh 调用本脚本。
# 到这里 .xcode.env 与 .xcode.env.local 都已加载，NODE_BINARY 才可靠（nvm 用户常只在 .local 里配）。
# 用 expo CLI 打包：expo 运行时依赖的 polyfill（ReadableStream 等）只在 expo CLI 里注入，
# 解析不到就让构建失败，不能静默退回 react-native CLI。
set -euo pipefail

PROJECT_ROOT="${PROJECT_ROOT:-$PROJECT_DIR/..}"
CLI_PATH="$("$NODE_BINARY" --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json', { paths: [process.argv[1]] })] })" "$PROJECT_ROOT")"
export CLI_PATH
export BUNDLE_COMMAND=export:embed

exec "$REACT_NATIVE_PATH/scripts/react-native-xcode.sh"
