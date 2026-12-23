// 一个插件坑位的运行时：独立的 Hermes + 独占线程 + 事件循环。平台无关，Android / iOS 共用
#pragma once

#include <hermes/hermes.h>
#include <jsi/jsi.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>

#include "SharedBytes.h"

namespace musicfree::pluginrt {

// 插件实例：运行时内槽号 + 实例世代；0/0 是运行时级消息
struct Instance {
  int pid = 0;
  int igen = 0;
};

enum class Fault {
  start, // 运行时或前导起不来
  load, // 加载超过墙钟预算
  cpu, // 片段超过 CPU 预算
  stalled, // 片段跨过硬顶而 CPU 没超：多半是抢核，不算插件的错
};

// 运行时向外的出口，都在插件线程或看门狗线程上调用；运行时作废后不再调用
class RuntimeDelegate {
 public:
  virtual ~RuntimeDelegate() = default;
  // 发给 App 主运行时的消息
  virtual void onMessage(int rt, Instance from, std::string json, BytesPtr binary) = 0;
  // 发给网络执行器的消息：request / abort / responseAck，不经主 JS 线程
  virtual void onNetwork(int rt, Instance from, std::string json, BytesPtr body) = 0;
  // 运行时已作废；by 是当时片段的发起者
  virtual void onFault(int rt, Fault kind, Instance by, std::string detail) = 0;
};

struct Limits {
  // 一个片段（宏任务 + 其后的微任务）的 CPU 时间
  double sliceCpuMs = 10'000;
  // 以下按看门狗扫描次数计（每 50 ms 一次）：进程被冻结时看门狗也停着，不会误算
  int sliceScans = 600;
  int loadScans = 200;
  uint32_t maxHeapMB = 256;
};

struct Prelude {
  std::shared_ptr<const facebook::jsi::Buffer> code;
  std::string url;
};

struct Inbound {
  Instance to;
  std::string json;
  // 二进制，或 UTF-8 文本（isText）；作为 onMessage 的第二个参数传给前导
  BytesPtr body;
  bool isText = false;
  // 加载消息按加载预算算
  bool isLoad = false;
};

// 在目标线程上构造，之后任意线程可读
class ThreadCpuClock {
 public:
  ThreadCpuClock();
  double ms() const;

 private:
#ifdef __APPLE__
  unsigned int thread_;
#else
  clockid_t clock_;
#endif
};

class PluginRuntime : public std::enable_shared_from_this<PluginRuntime> {
 public:
  PluginRuntime(int id, Limits limits, std::weak_ptr<RuntimeDelegate> delegate);

  void start(Prelude prelude);
  void post(Inbound message);
  // 作废：立即返回，不等线程。正在跑的片段会被中断；卡在原生代码里的，等它返回后线程自行退出并释放
  // 返回是否由这次调用作废
  bool abandon();
  // 看门狗每次扫描调用一次
  void inspect();
  size_t heapBytes() const {
    return heapBytes_.load(std::memory_order_relaxed);
  }

 private:
  using Clock = std::chrono::steady_clock;
  struct Timer {
    int id;
    Instance owner;
  };
  using Timers = std::multimap<Clock::time_point, Timer>;

  void run(const Prelude& prelude);
  bool initialize(const Prelude& prelude);
  void installNatives();
  void loop();
  void deliver(const Inbound& message);
  void fire(const Timer& timer);
  void slice(Instance by, bool isLoad, const std::function<void(facebook::jsi::Runtime&)>& fn);
  void logUncaught(Instance by, const std::string& message);
  void sampleHeap();
  void setTimer(int id, double ms, Instance owner);
  void clearTimer(int id);
  // 作废并上报；只有第一次有效
  void fail(Fault kind, Instance by, std::string detail);

  const int id_;
  const Limits limits_;
  const std::weak_ptr<RuntimeDelegate> delegate_;
  std::atomic<bool> abandoned_{false};
  std::atomic<size_t> heapBytes_{0};

  std::mutex queueMutex_;
  std::condition_variable queueReady_;
  std::deque<Inbound> queue_;

  // 当前片段与引擎指针：看门狗线程、作废方会读
  std::mutex sliceMutex_;
  facebook::hermes::HermesRuntime* engine_ = nullptr;
#ifdef __ANDROID__
  pid_t tid_ = 0;
#endif
  bool inSlice_ = false;
  bool sliceIsLoad_ = false;
  Instance sliceBy_;
  double sliceCpuStart_ = 0;
  int sliceScans_ = 0;

  // 以下只在插件线程上用
  std::unique_ptr<facebook::hermes::HermesRuntime> runtime_;
  std::optional<ThreadCpuClock> cpu_;
  std::optional<facebook::jsi::Function> onMessage_;
  std::optional<facebook::jsi::Function> onTimer_;
  Timers timers_;
  std::unordered_map<int, Timers::iterator> timerIndex_;
  Clock::time_point heapSampledAt_{};
};

} // namespace musicfree::pluginrt
