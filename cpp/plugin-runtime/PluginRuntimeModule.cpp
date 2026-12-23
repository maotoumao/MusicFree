#include "PluginRuntimeModule.h"

#include "PluginRuntimeHost.h"

namespace jsi = facebook::jsi;
using facebook::react::CallInvoker;

namespace musicfree::pluginrt {
namespace {

const char* nameOf(Fault kind) {
  switch (kind) {
    case Fault::start:
      return "start";
    case Fault::load:
      return "load";
    case Fault::cpu:
      return "cpu";
    case Fault::stalled:
      return "stalled";
  }
}

int intArg(const jsi::Value& value) {
  return static_cast<int>(value.asNumber());
}

} // namespace

// 把插件线程上的事件切回主 JS 线程
class PluginRuntimeModule::Listener : public HostListener, public std::enable_shared_from_this<Listener> {
 public:
  explicit Listener(std::weak_ptr<CallInvoker> invoker) : invoker_(std::move(invoker)) {}

  // 只在主 JS 线程读写
  std::optional<jsi::Function> message;
  std::optional<jsi::Function> fault;

  void onMessage(int rt, Instance from, std::string json, BytesPtr binary) override {
    invoke([rt, from, json = std::move(json), binary = std::move(binary)](Listener& self, jsi::Runtime& runtime) {
      if (!self.message) return;
      self.message->call(
          runtime,
          rt,
          from.pid,
          from.igen,
          jsi::String::createFromUtf8(runtime, json),
          binary ? jsi::Value(runtime, shareBytes(runtime, binary))
                 : jsi::Value::undefined());
    });
  }
  void onFault(int rt, Fault kind, Instance by, std::string detail) override {
    invoke([rt, kind, by, detail = std::move(detail)](Listener& self, jsi::Runtime& runtime) {
      if (!self.fault) return;
      self.fault->call(
          runtime,
          rt,
          jsi::String::createFromAscii(runtime, nameOf(kind)),
          by.pid,
          by.igen,
          jsi::String::createFromUtf8(runtime, detail));
    });
  }

 private:
  template <typename Fn>
  void invoke(Fn fn) {
    if (auto invoker = invoker_.lock())
      invoker->invokeAsync([weak = weak_from_this(), fn = std::move(fn)](jsi::Runtime& runtime) {
        if (auto self = weak.lock()) fn(*self, runtime);
      });
  }
  std::weak_ptr<CallInvoker> invoker_;
};

PluginRuntimeModule::PluginRuntimeModule(std::shared_ptr<CallInvoker> jsInvoker)
    : TurboModule(kModuleName, jsInvoker),
      listener_(std::make_shared<Listener>(jsInvoker)),
      host_(PluginRuntimeHost::create(listener_)) {}

// 主运行时销毁前先放掉 JS 函数：插件线程可能还拿着 listener_，轮到它释放时主运行时已经没了
PluginRuntimeModule::~PluginRuntimeModule() {
  listener_->message.reset();
  listener_->fault.reset();
}

jsi::Value PluginRuntimeModule::create(jsi::Runtime& rt, const jsi::PropNameID& propName) {
  auto name = propName.utf8(rt);
  auto define = [&](unsigned int argc, auto fn) {
    return jsi::Function::createFromHostFunction(
        rt,
        propName,
        argc,
        [name, argc, fn](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) -> jsi::Value {
          if (count < argc) throw jsi::JSError(rt, "PluginRuntime." + name + ": missing arguments");
          return fn(rt, args);
        });
  };
  auto host = host_;

  // (onMessage, onFault)
  if (name == "setListener")
    return define(2, [listener = listener_](jsi::Runtime& rt, const jsi::Value* args) {
      listener->message = args[0].asObject(rt).asFunction(rt);
      listener->fault = args[1].asObject(rt).asFunction(rt);
      return jsi::Value::undefined();
    });
  // (rt, limits)
  if (name == "open")
    return define(2, [host](jsi::Runtime& rt, const jsi::Value* args) {
      Limits limits;
      auto overrides = args[1].asObject(rt);
      auto read = [&](const char* key, auto& target) {
        auto value = overrides.getProperty(rt, key);
        if (value.isNumber()) target = static_cast<std::decay_t<decltype(target)>>(value.getNumber());
      };
      read("sliceCpuMs", limits.sliceCpuMs);
      read("sliceScans", limits.sliceScans);
      read("loadScans", limits.loadScans);
      read("maxHeapMB", limits.maxHeapMB);
      host->open(intArg(args[0]), limits);
      return jsi::Value::undefined();
    });
  // (rt, pid, igen, json, isLoad)
  if (name == "post")
    return define(5, [host](jsi::Runtime& rt, const jsi::Value* args) {
      host->post(
          intArg(args[0]),
          {.to = {intArg(args[1]), intArg(args[2])}, .json = args[3].asString(rt).utf8(rt), .isLoad = args[4].asBool()});
      return jsi::Value::undefined();
    });
  if (name == "close")
    return define(1, [host](jsi::Runtime&, const jsi::Value* args) {
      host->close(intArg(args[0]));
      return jsi::Value::undefined();
    });
  // (rt, pid, igen, pluginId)
  if (name == "grantNetwork")
    return define(4, [host](jsi::Runtime& rt, const jsi::Value* args) {
      host->http().grant(intArg(args[0]), {intArg(args[1]), intArg(args[2])}, args[3].asString(rt).utf8(rt));
      return jsi::Value::undefined();
    });
  // (rt, pid, igen)
  if (name == "revokeNetwork")
    return define(3, [host](jsi::Runtime&, const jsi::Value* args) {
      host->http().revoke(intArg(args[0]), {intArg(args[1]), intArg(args[2])});
      return jsi::Value::undefined();
    });
  if (name == "clearCookies")
    return define(1, [host](jsi::Runtime& rt, const jsi::Value* args) {
      host->http().clearCookies(args[0].asString(rt).utf8(rt));
      return jsi::Value::undefined();
    });
  if (name == "heapBytes")
    return define(0, [host](jsi::Runtime&, const jsi::Value*) {
      return jsi::Value(static_cast<double>(host->heapBytes()));
    });
  return jsi::Value::undefined();
}

} // namespace musicfree::pluginrt
