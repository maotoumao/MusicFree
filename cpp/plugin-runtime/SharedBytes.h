#pragma once

#include <jsi/jsi.h>

#include <cstdint>
#include <memory>
#include <vector>

namespace musicfree::pluginrt {

using Bytes = std::vector<uint8_t>;
using BytesPtr = std::shared_ptr<Bytes>;

// 把一块字节直接交给 JS 当 ArrayBuffer，不拷贝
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

} // namespace musicfree::pluginrt
