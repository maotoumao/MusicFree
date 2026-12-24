// 平台相关的两样东西：前导字节码从哪读、插件请求由谁执行。Android / iOS 各自实现
#pragma once

#include <functional>
#include <memory>
#include <string>

#include "PluginRuntime.h"

namespace musicfree::pluginrt {

// 插件请求的执行器。响应经 createHttpExecutor 传入的 deliver 直接回到插件线程，不经主 JS 线程
class HttpExecutor {
 public:
  virtual ~HttpExecutor() = default;
  // 只执行授权过的实例的请求；pluginId 决定用哪个 CookieJar，空串不用 jar（探测加载）
  virtual void grant(int rt, Instance instance, const std::string& pluginId) = 0;
  // 撤销授权并取消它的在途请求
  virtual void revoke(int rt, Instance instance) = 0;
  virtual void revokeRuntime(int rt) = 0;
  // request / abort / responseAck；插件线程调用
  virtual void handle(int rt, Instance from, const std::string& json, const BytesPtr& body) = 0;
  // 卸载插件时删掉它的 Cookie
  virtual void clearCookies(const std::string& pluginId) = 0;
};

using DeliverToRuntime = std::function<void(int rt, Inbound message)>;

std::unique_ptr<HttpExecutor> createHttpExecutor(DeliverToRuntime deliver);

// 只读映射随包的前导字节码，所有运行时共用同一份内存；读不到时抛 std::runtime_error
Prelude loadPrelude();

} // namespace musicfree::pluginrt
