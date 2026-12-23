#include "PluginRuntimeHost.h"

namespace musicfree::pluginrt {

std::shared_ptr<PluginRuntimeHost> PluginRuntimeHost::create(std::shared_ptr<HostListener> listener) {
  std::shared_ptr<PluginRuntimeHost> host(new PluginRuntimeHost(std::move(listener)));
  host->http_ = createHttpExecutor([weak = std::weak_ptr(host)](int rt, Inbound message) {
    if (auto host = weak.lock()) host->post(rt, std::move(message));
  });
  return host;
}

PluginRuntimeHost::~PluginRuntimeHost() {
  for (auto& [rt, runtime] : runtimes_) {
    http_->revokeRuntime(rt);
    runtime->abandon();
  }
}

void PluginRuntimeHost::open(int rt, Limits limits) {
  std::shared_ptr<PluginRuntime> runtime;
  {
    std::lock_guard lock(mutex_);
    if (!prelude_) prelude_ = loadPrelude();
    runtime = std::make_shared<PluginRuntime>(rt, limits, weak_from_this());
    if (!runtimes_.emplace(rt, runtime).second) return;
  }
  runtime->start(*prelude_);
}

void PluginRuntimeHost::post(int rt, Inbound message) {
  std::lock_guard lock(mutex_);
  auto found = runtimes_.find(rt);
  if (found != runtimes_.end()) found->second->post(std::move(message));
}

std::shared_ptr<PluginRuntime> PluginRuntimeHost::take(int rt) {
  std::lock_guard lock(mutex_);
  auto node = runtimes_.extract(rt);
  return node ? std::move(node.mapped()) : nullptr;
}

void PluginRuntimeHost::close(int rt) {
  auto runtime = take(rt);
  // 出故障后已经摘掉的也要撤：授权可能是故障之后才到的
  http_->revokeRuntime(rt);
  if (runtime) runtime->abandon();
}

size_t PluginRuntimeHost::heapBytes() {
  std::lock_guard lock(mutex_);
  size_t total = 0;
  for (auto& [rt, runtime] : runtimes_) total += runtime->heapBytes();
  return total;
}

void PluginRuntimeHost::onMessage(int rt, Instance from, std::string json, BytesPtr binary) {
  listener_->onMessage(rt, from, std::move(json), std::move(binary));
}

void PluginRuntimeHost::onNetwork(int rt, Instance from, std::string json, BytesPtr body) {
  http_->handle(rt, from, json, body);
}

void PluginRuntimeHost::onFault(int rt, Fault kind, Instance by, std::string detail) {
  take(rt);
  http_->revokeRuntime(rt);
  listener_->onFault(rt, kind, by, std::move(detail));
}

} // namespace musicfree::pluginrt
