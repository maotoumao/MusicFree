#pragma once

#include <jsi/jsi.h>

#include <cstdint>
#include <memory>
#include <vector>

namespace musicfree::pluginrt {

using Bytes = std::vector<uint8_t>;
using BytesPtr = std::shared_ptr<Bytes>;

class SharedBytes : public facebook::jsi::MutableBuffer {
 public:
  explicit SharedBytes(BytesPtr bytes) : bytes_(std::move(bytes)) {}
  size_t size() const override {
    return bytes_->size();
  }
  uint8_t* data() override {
    return bytes_->data();
  }

 private:
  BytesPtr bytes_;
};

// 把一块字节直接交给 JS 当 ArrayBuffer，不拷贝；大小要告诉 GC，否则用完了也迟迟不回收
inline facebook::jsi::ArrayBuffer shareBytes(facebook::jsi::Runtime& rt, const BytesPtr& bytes) {
  facebook::jsi::ArrayBuffer buffer(rt, std::make_shared<SharedBytes>(bytes));
  buffer.setExternalMemoryPressure(rt, bytes->size());
  return buffer;
}

} // namespace musicfree::pluginrt
