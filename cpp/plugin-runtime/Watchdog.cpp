#include "Watchdog.h"

#include <chrono>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>

#include "PluginRuntime.h"

namespace musicfree::pluginrt::watchdog {
namespace {

constexpr auto kInterval = std::chrono::milliseconds(50);

struct State {
  std::mutex mutex;
  std::condition_variable wake;
  std::vector<std::weak_ptr<PluginRuntime>> runtimes;
  int activeSlices = 0;
};

[[noreturn]] void loop(State& state) {
  std::vector<std::shared_ptr<PluginRuntime>> alive;
  for (;;) {
    {
      std::unique_lock lock(state.mutex);
      state.wake.wait(lock, [&] { return state.activeSlices > 0; });
    }
    std::this_thread::sleep_for(kInterval);
    {
      std::lock_guard lock(state.mutex);
      std::erase_if(state.runtimes, [](auto& weak) { return weak.expired(); });
      for (auto& weak : state.runtimes)
        if (auto runtime = weak.lock()) alive.push_back(std::move(runtime));
    }
    // 不持锁：inspect 可能上报故障，宿主随之新建运行时
    for (auto& runtime : alive) runtime->inspect();
    alive.clear();
  }
}

State& state() {
  // 进程级，不析构：线程一直在用
  static State& instance = *[] {
    auto* created = new State();
    std::thread([created] { loop(*created); }).detach();
    return created;
  }();
  return instance;
}

} // namespace

void watch(std::weak_ptr<PluginRuntime> runtime) {
  auto& s = state();
  std::lock_guard lock(s.mutex);
  s.runtimes.push_back(std::move(runtime));
}

void sliceStarted() {
  auto& s = state();
  std::lock_guard lock(s.mutex);
  if (++s.activeSlices == 1) s.wake.notify_one();
}

void sliceEnded() {
  auto& s = state();
  std::lock_guard lock(s.mutex);
  --s.activeSlices;
}

} // namespace musicfree::pluginrt::watchdog
