// C++ TurboModule：App 主运行时操作插件运行时的入口。消息带二进制，codegen 表达不了，所以手写
// JS 侧契约见 src/native/specs/pluginRuntime.ts
#pragma once

#include <ReactCommon/TurboModule.h>

#include <memory>

namespace musicfree::pluginrt {

class PluginRuntimeHost;

class PluginRuntimeModule : public facebook::react::TurboModule {
 public:
  static constexpr const char* kModuleName = "PluginRuntime";

  explicit PluginRuntimeModule(std::shared_ptr<facebook::react::CallInvoker> jsInvoker);
  ~PluginRuntimeModule() override;

 protected:
  facebook::jsi::Value create(facebook::jsi::Runtime& rt, const facebook::jsi::PropNameID& name) override;

 private:
  class Listener;
  std::shared_ptr<Listener> listener_;
  std::shared_ptr<PluginRuntimeHost> host_;
};

} // namespace musicfree::pluginrt
