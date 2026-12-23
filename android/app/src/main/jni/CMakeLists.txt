# App 自有的原生 C++：在 React Native 默认的 app 构建上加插件运行时
cmake_minimum_required(VERSION 3.13)
project(appmodules)

include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

set(PLUGIN_RUNTIME_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../cpp/plugin-runtime)
target_sources(${CMAKE_PROJECT_NAME} PRIVATE
        PluginRuntimeAndroid.cpp
        ${PLUGIN_RUNTIME_DIR}/PluginRuntime.cpp
        ${PLUGIN_RUNTIME_DIR}/PluginRuntimeHost.cpp
        ${PLUGIN_RUNTIME_DIR}/PluginRuntimeModule.cpp
        ${PLUGIN_RUNTIME_DIR}/Watchdog.cpp)
target_include_directories(${CMAKE_PROJECT_NAME} PRIVATE ${PLUGIN_RUNTIME_DIR})

find_package(hermes-engine REQUIRED CONFIG)
target_link_libraries(${CMAKE_PROJECT_NAME} hermes-engine::hermesvm)
