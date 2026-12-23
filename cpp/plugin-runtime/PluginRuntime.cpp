#include "PluginRuntime.h"

#include <jsi/instrumentation.h>
#include <pthread.h>
#include <stdlib.h>
#include <time.h>

#include <algorithm>
#include <cstdio>

#include "Watchdog.h"

#ifdef __ANDROID__
#include <fbjni/fbjni.h>
#include <sys/resource.h>
#include <unistd.h>
#endif
#ifdef __APPLE__
#include <mach/mach.h>
#endif

namespace jsi = facebook::jsi;

namespace musicfree::pluginrt {
namespace {

// 插件里的深递归（cheerio 解析嵌套很深的 HTML 等）需要比默认更大的栈
constexpr size_t kStackBytes = 4 * 1024 * 1024;
// 微任务分批排空：纯 Promise 递归没有循环回边，引擎的中断检查点不触发，要在批间自己看作废标记
constexpr int kMicrotaskBatch = 64;
constexpr auto kHeapSampleInterval = std::chrono::seconds(1);

BytesPtr copyArrayBuffer(jsi::Runtime& rt, const jsi::Value& value) {
  if (!value.isObject()) return nullptr;
  auto object = value.getObject(rt);
  if (!object.isArrayBuffer(rt)) return nullptr;
  auto buffer = object.getArrayBuffer(rt);
  auto* data = buffer.data(rt);
  return std::make_shared<Bytes>(data, data + buffer.size(rt));
}

std::string jsonQuote(const std::string& text) {
  std::string out = "\"";
  for (unsigned char c : text) {
    if (c == '"' || c == '\\') {
      out += '\\';
      out += static_cast<char>(c);
    } else if (c < 0x20) {
      char escaped[8];
      snprintf(escaped, sizeof(escaped), "\\u%04x", c);
      out += escaped;
    } else {
      out += static_cast<char>(c);
    }
  }
  return out + "\"";
}

Instance instanceArg(const jsi::Value* args) {
  return {static_cast<int>(args[0].asNumber()), static_cast<int>(args[1].asNumber())};
}

} // namespace

#ifdef __APPLE__
ThreadCpuClock::ThreadCpuClock() : thread_(pthread_mach_thread_np(pthread_self())) {}
double ThreadCpuClock::ms() const {
  thread_basic_info_data_t info;
  mach_msg_type_number_t count = THREAD_BASIC_INFO_COUNT;
  if (thread_info(thread_, THREAD_BASIC_INFO, reinterpret_cast<thread_info_t>(&info), &count) != KERN_SUCCESS)
    return 0;
  auto toMs = [](time_value_t t) { return t.seconds * 1e3 + t.microseconds / 1e3; };
  return toMs(info.user_time) + toMs(info.system_time);
}
#else
ThreadCpuClock::ThreadCpuClock() {
  pthread_getcpuclockid(pthread_self(), &clock_);
}
double ThreadCpuClock::ms() const {
  timespec time{};
  return clock_gettime(clock_, &time) == 0 ? time.tv_sec * 1e3 + time.tv_nsec / 1e6 : 0;
}
#endif

PluginRuntime::PluginRuntime(int id, Limits limits, std::weak_ptr<RuntimeDelegate> delegate)
    : id_(id), limits_(limits), delegate_(std::move(delegate)) {}

void PluginRuntime::start(Prelude prelude) {
  struct Boot {
    std::shared_ptr<PluginRuntime> self;
    Prelude prelude;
  };
  auto* boot = new Boot{shared_from_this(), std::move(prelude)};
  pthread_attr_t attributes;
  pthread_attr_init(&attributes);
  pthread_attr_setstacksize(&attributes, kStackBytes);
  // 分离线程：作废时不等它退出，它自己持有运行时直到收尾
  pthread_attr_setdetachstate(&attributes, PTHREAD_CREATE_DETACHED);
  pthread_t thread;
  int error = pthread_create(
      &thread,
      &attributes,
      [](void* arg) -> void* {
        std::unique_ptr<Boot> boot(static_cast<Boot*>(arg));
#ifdef __ANDROID__
        // Hermes 的 Intl 走 JNI：线程要挂到 JVM，并带上 App 的 ClassLoader
        facebook::jni::ThreadScope::WithClassLoader([&] { boot->self->run(boot->prelude); });
#else
        boot->self->run(boot->prelude);
#endif
        return nullptr;
      },
      boot);
  pthread_attr_destroy(&attributes);
  if (error != 0) {
    delete boot;
    fail(Fault::start, {}, "pthread_create: " + std::to_string(error));
  }
}

void PluginRuntime::post(Inbound message) {
  {
    std::lock_guard lock(queueMutex_);
    if (abandoned_) return;
    queue_.push_back(std::move(message));
  }
  queueReady_.notify_one();
}

bool PluginRuntime::abandon() {
  {
    std::lock_guard lock(queueMutex_);
    if (abandoned_.exchange(true)) return false;
    queue_.clear();
  }
  queueReady_.notify_one();
  std::lock_guard lock(sliceMutex_);
  if (engine_) {
    engine_->asyncTriggerTimeout();
#ifdef __ANDROID__
    // 卡在引擎原生代码里的退不出来，别让它和界面抢核；engine_ 还在，说明线程没退出、tid 有效
    setpriority(PRIO_PROCESS, tid_, 19);
#endif
  }
  return true;
}

void PluginRuntime::fail(Fault kind, Instance by, std::string detail) {
  if (!abandon()) return;
  if (auto delegate = delegate_.lock()) delegate->onFault(id_, kind, by, std::move(detail));
}

void PluginRuntime::inspect() {
  std::optional<Fault> fault;
  Instance by;
  {
    std::lock_guard lock(sliceMutex_);
    if (!inSlice_ || abandoned_) return;
    ++sliceScans_;
    by = sliceBy_;
    if (cpu_->ms() - sliceCpuStart_ > limits_.sliceCpuMs) fault = Fault::cpu;
    else if (sliceIsLoad_ && sliceScans_ > limits_.loadScans) fault = Fault::load;
    else if (sliceScans_ > limits_.sliceScans) fault = Fault::stalled;
    // 加载期间一律算加载超时，不计入「反复卡死」
    if (fault && sliceIsLoad_) fault = Fault::load;
  }
  if (fault) fail(*fault, by, "");
}

void PluginRuntime::run(const Prelude& prelude) {
  pthread_setname_np(
#ifndef __APPLE__
      pthread_self(),
#endif
      ("mf-plugin-" + std::to_string(id_)).substr(0, 15).c_str());
#ifdef __ANDROID__
  tid_ = gettid();
  // 默认继承主 JS 线程偏高的优先级，插件不该和界面平等抢核
  setpriority(PRIO_PROCESS, tid_, 0);
#endif
  if (initialize(prelude)) loop();

  // 收尾：先摘掉引擎指针，之后看门狗和 abandon 不会再碰它
  {
    std::lock_guard lock(sliceMutex_);
    engine_ = nullptr;
  }
  onMessage_.reset();
  onTimer_.reset();
  runtime_.reset();
}

bool PluginRuntime::initialize(const Prelude& prelude) {
  try {
    auto gc = ::hermes::vm::GCConfig::Builder()
                  .withInitHeapSize(4 << 20)
                  .withMaxHeapSize(limits_.maxHeapMB << 20)
                  .withName("MusicFreePlugin")
                  .build();
    // EnableEval 必须开着：插件源码要在这里编译
    auto config = ::hermes::vm::RuntimeConfig::Builder()
                      .withGCConfig(gc)
                      .withMicrotaskQueue(true)
                      .withES6BlockScoping(true)
                      .withRandomizeMemoryLayout(true)
                      .build();
    cpu_.emplace();
    runtime_ = facebook::hermes::makeHermesRuntime(config);
    {
      std::lock_guard lock(sliceMutex_);
      engine_ = runtime_.get();
    }
    watchdog::watch(weak_from_this());
    installNatives();

    slice({}, false, [&](jsi::Runtime& rt) {
      rt.evaluateJavaScript(prelude.code, prelude.url);
      auto global = rt.global();
      auto entry = global.getPropertyAsObject(rt, "__mfPreludeExport");
      onMessage_ = entry.getPropertyAsFunction(rt, "onMessage");
      onTimer_ = entry.getPropertyAsFunction(rt, "onTimer");
      // 必须在任何插件代码之前删掉：拿到它就能伪造宿主消息
      global.deleteProperty(rt, "__mfPreludeExport");
    });
    if (onTimer_) return true;
    fail(Fault::start, {}, "prelude failed");
  } catch (const std::exception& e) {
    fail(Fault::start, {}, e.what());
  }
  return false;
}

void PluginRuntime::installNatives() {
  jsi::Runtime& rt = *runtime_;
  jsi::Object native(rt);
  auto define = [&](const char* name, unsigned int argc, auto fn) {
    native.setProperty(
        rt,
        name,
        jsi::Function::createFromHostFunction(
            rt,
            jsi::PropNameID::forAscii(rt, name),
            argc,
            [name, argc, fn](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
              // 可选的尾部参数（二进制）由各函数自己看 count
              if (count < argc) throw jsi::JSError(rt, std::string("missing arguments: ") + name);
              return fn(rt, args, count);
            }));
  };

  using Send = void (RuntimeDelegate::*)(int, Instance, std::string, BytesPtr);
  // (pid, igen, json, binary?)
  auto sender = [this](Send send) {
    return [this, send](jsi::Runtime& rt, const jsi::Value* args, size_t count) {
      if (auto delegate = abandoned_ ? nullptr : delegate_.lock())
        ((*delegate).*send)(
            id_,
            instanceArg(args),
            args[2].asString(rt).utf8(rt),
            count > 3 ? copyArrayBuffer(rt, args[3]) : nullptr);
      return jsi::Value::undefined();
    };
  };
  define("send", 3, sender(&RuntimeDelegate::onMessage));
  define("sendNetwork", 3, sender(&RuntimeDelegate::onNetwork));

  // (timerId, ms, pid, igen)
  define("setTimer", 4, [this](jsi::Runtime&, const jsi::Value* args, size_t) {
    setTimer(static_cast<int>(args[0].asNumber()), args[1].asNumber(), instanceArg(args + 2));
    return jsi::Value::undefined();
  });
  define("clearTimer", 1, [this](jsi::Runtime&, const jsi::Value* args, size_t) {
    clearTimer(static_cast<int>(args[0].asNumber()));
    return jsi::Value::undefined();
  });
  // (arrayBuffer, offset, length)
  define("fillRandom", 3, [](jsi::Runtime& rt, const jsi::Value* args, size_t) {
    // 插件能改 TypedArray 原型上的 buffer 等访问器，传来的不一定真是 ArrayBuffer；
    // getArrayBuffer 在 release 下不检查类型，会把普通对象的属性当成地址去写
    auto object = args[0].asObject(rt);
    if (!object.isArrayBuffer(rt)) throw jsi::JSError(rt, "fillRandom: not an ArrayBuffer");
    auto buffer = object.getArrayBuffer(rt);
    double offset = args[1].asNumber(), length = args[2].asNumber();
    if (!(offset >= 0 && length >= 0 && offset + length <= static_cast<double>(buffer.size(rt))))
      throw jsi::JSError(rt, "fillRandom: out of range");
    arc4random_buf(buffer.data(rt) + static_cast<size_t>(offset), static_cast<size_t>(length));
    return jsi::Value::undefined();
  });
  define("nowMs", 0, [](jsi::Runtime&, const jsi::Value*, size_t) {
    return jsi::Value(std::chrono::duration<double, std::milli>(Clock::now().time_since_epoch()).count());
  });
  rt.global().setProperty(rt, "__mfNative", native);
}

void PluginRuntime::setTimer(int id, double ms, Instance owner) {
  clearTimer(id);
  // 上限约 24.8 天，与浏览器相同；也避免换算溢出
  double delay = std::clamp(ms, 0.0, 2147483647.0);
  auto due = Clock::now() + std::chrono::microseconds(static_cast<int64_t>(delay * 1000));
  timerIndex_[id] = timers_.emplace(due, Timer{id, owner});
}

void PluginRuntime::clearTimer(int id) {
  auto found = timerIndex_.find(id);
  if (found == timerIndex_.end()) return;
  timers_.erase(found->second);
  timerIndex_.erase(found);
}

void PluginRuntime::loop() {
  // 消息和到期定时器轮流执行，哪一种都不会饿死另一种
  while (!abandoned_) {
    std::optional<Inbound> message;
    {
      std::unique_lock lock(queueMutex_);
      if (queue_.empty() && !abandoned_) {
        if (timers_.empty()) queueReady_.wait(lock);
        else queueReady_.wait_until(lock, timers_.begin()->first);
      }
      if (!queue_.empty()) {
        message = std::move(queue_.front());
        queue_.pop_front();
      }
    }
    if (message) deliver(*message);
    if (!timers_.empty() && timers_.begin()->first <= Clock::now()) {
      Timer timer = timers_.begin()->second;
      clearTimer(timer.id);
      fire(timer);
    }
    sampleHeap();
  }
}

void PluginRuntime::deliver(const Inbound& message) {
  slice(message.to, message.isLoad, [&](jsi::Runtime& rt) {
    auto json = jsi::String::createFromUtf8(rt, message.json);
    if (!message.body) {
      onMessage_->call(rt, json);
    } else if (message.isText) {
      onMessage_->call(rt, json, jsi::String::createFromUtf8(rt, message.body->data(), message.body->size()));
    } else {
      onMessage_->call(rt, json, shareBytes(rt, message.body));
    }
  });
}

void PluginRuntime::fire(const Timer& timer) {
  slice(timer.owner, false, [&](jsi::Runtime& rt) { onTimer_->call(rt, timer.id); });
}

void PluginRuntime::slice(Instance by, bool isLoad, const std::function<void(jsi::Runtime&)>& fn) {
  {
    std::lock_guard lock(sliceMutex_);
    if (abandoned_) return;
    inSlice_ = true;
    sliceIsLoad_ = isLoad;
    sliceBy_ = by;
    sliceScans_ = 0;
    sliceCpuStart_ = cpu_->ms();
  }
  watchdog::sliceStarted();
  // 插件的未捕获异常（如 queueMicrotask 回调抛错）只记日志；作废引发的中断不用记
  auto guarded = [&](auto&& step) {
    try {
      return step();
    } catch (const std::exception& e) {
      if (!abandoned_) logUncaught(by, e.what());
      return false;
    }
  };
  guarded([&] {
    fn(*runtime_);
    return true;
  });
  while (!abandoned_ && !guarded([&] { return runtime_->drainMicrotasks(kMicrotaskBatch); })) {
  }
  watchdog::sliceEnded();
  std::lock_guard lock(sliceMutex_);
  inSlice_ = false;
}

void PluginRuntime::logUncaught(Instance by, const std::string& message) {
  if (auto delegate = delegate_.lock())
    delegate->onMessage(
        id_, by, R"({"t":"log","level":"error","args":[)" + jsonQuote(message) + "]}", nullptr);
}

void PluginRuntime::sampleHeap() {
  auto now = Clock::now();
  if (abandoned_ || now - heapSampledAt_ < kHeapSampleInterval) return;
  heapSampledAt_ = now;
  auto info = runtime_->instrumentation().getHeapInfo(false);
  // heapSize 含整段预留、大多没用到，不能拿来当占用
  heapBytes_ = static_cast<size_t>(info["hermes_allocatedBytes"] + info["hermes_externalBytes"]);
}

} // namespace musicfree::pluginrt
