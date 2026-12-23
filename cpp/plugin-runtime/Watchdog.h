// 看门狗：全进程一条线程，有片段在跑时每 50 ms 扫描一次各运行时；都空闲时睡眠，不耗电
#pragma once

#include <memory>

namespace musicfree::pluginrt {

class PluginRuntime;

namespace watchdog {

void watch(std::weak_ptr<PluginRuntime> runtime);
void sliceStarted();
void sliceEnded();

} // namespace watchdog
} // namespace musicfree::pluginrt
