// 运行时登记表：把主运行时、插件运行时、网络执行器三方的消息接起来
#pragma once

#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>

#include "Platform.h"
#include "PluginRuntime.h"

namespace musicfree::pluginrt {

// 主运行时一侧的接收方；在插件线程或看门狗线程上调用
class HostListener {
 public:
  virtual ~HostListener() = default;
  virtual void onMessage(int rt, Instance from, std::string json, BytesPtr binary) = 0;
  virtual void onFault(int rt, Fault kind, Instance by, std::string detail) = 0;
};

class PluginRuntimeHost : public RuntimeDelegate, public std::enable_shared_from_this<PluginRuntimeHost> {
 public:
  static std::shared_ptr<PluginRuntimeHost> create(std::shared_ptr<HostListener> listener);
  ~PluginRuntimeHost() override;

  // rt 由调用方分配，每次新建都用新号，不复用
  void open(int rt, Limits limits);
  void post(int rt, Inbound message);
  void close(int rt);
  size_t heapBytes();
  HttpExecutor& http() {
    return *http_;
  }

  void onMessage(int rt, Instance from, std::string json, BytesPtr binary) override;
  void onNetwork(int rt, Instance from, std::string json, BytesPtr body) override;
  void onFault(int rt, Fault kind, Instance by, std::string detail) override;

 private:
  explicit PluginRuntimeHost(std::shared_ptr<HostListener> listener) : listener_(std::move(listener)) {}
  // 从登记表取走；没有时返回空
  std::shared_ptr<PluginRuntime> take(int rt);

  const std::shared_ptr<HostListener> listener_;
  std::unique_ptr<HttpExecutor> http_;
  std::mutex mutex_;
  std::unordered_map<int, std::shared_ptr<PluginRuntime>> runtimes_;
  std::optional<Prelude> prelude_;
};

} // namespace musicfree::pluginrt
