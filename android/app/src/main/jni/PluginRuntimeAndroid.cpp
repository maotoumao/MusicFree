// cpp/plugin-runtime/Platform.h 的安卓实现：转给 Kotlin 的 pluginrt 包
#include <Platform.h>
#include <fbjni/ByteBuffer.h>
#include <fbjni/fbjni.h>

#include <mutex>
#include <unordered_map>

namespace jni = facebook::jni;

namespace musicfree::pluginrt {
namespace {

// 执行器的回调按句柄找宿主：宿主先销毁时，迟到的响应找不到就丢掉
std::mutex deliverersMutex;
std::unordered_map<jlong, DeliverToRuntime> deliverers;
jlong lastHandle = 0;

struct JPluginHttp : jni::JavaClass<JPluginHttp> {
  static constexpr auto kJavaDescriptor = "Lfun/upup/musicfree/pluginrt/PluginHttp;";

  static void deliver(
      jni::alias_ref<jclass>,
      jlong handle,
      jint rt,
      jint pid,
      jint igen,
      jni::alias_ref<jstring> json,
      jlong body,
      jboolean isText) {
    BytesPtr bytes(reinterpret_cast<Bytes*>(body));
    DeliverToRuntime deliver;
    {
      std::lock_guard lock(deliverersMutex);
      auto found = deliverers.find(handle);
      if (found == deliverers.end()) return;
      deliver = found->second;
    }
    deliver(rt, {.to = {pid, igen}, .json = json->toStdString(), .body = std::move(bytes), .isText = isText != 0});
  }
};

struct JNativeBody : jni::JavaClass<JNativeBody> {
  static constexpr auto kJavaDescriptor = "Lfun/upup/musicfree/pluginrt/NativeBody;";

  static jlong create(jni::alias_ref<jclass>) {
    return reinterpret_cast<jlong>(new Bytes());
  }
  static void append(
      jni::alias_ref<jclass>, jlong body, jni::alias_ref<jni::JArrayByte> bytes, jint offset, jint length) {
    auto& target = *reinterpret_cast<Bytes*>(body);
    auto size = target.size();
    target.resize(size + length);
    bytes->getRegion(offset, length, reinterpret_cast<jbyte*>(target.data() + size));
  }
  static void release(jni::alias_ref<jclass>, jlong body) {
    delete reinterpret_cast<Bytes*>(body);
  }
};

struct JPlatform : jni::JavaClass<JPlatform> {
  static constexpr auto kJavaDescriptor = "Lfun/upup/musicfree/pluginrt/PluginRuntimePlatform;";
};

jni::local_ref<jni::JArrayByte> toJava(const Bytes& bytes) {
  auto array = jni::JArrayByte::newArray(bytes.size());
  array->setRegion(0, static_cast<jsize>(bytes.size()), reinterpret_cast<const jbyte*>(bytes.data()));
  return array;
}

// 主 JS 线程、插件线程、看门狗线程都会调进来；后者没挂过 JVM，由 ThreadScope 处理
class AndroidHttpExecutor : public HttpExecutor {
 public:
  explicit AndroidHttpExecutor(DeliverToRuntime deliver) {
    {
      std::lock_guard lock(deliverersMutex);
      handle_ = ++lastHandle;
      deliverers.emplace(handle_, std::move(deliver));
    }
    auto platform = JPlatform::javaClassStatic();
    http_ = jni::make_global(
        platform->getStaticMethod<jni::local_ref<JPluginHttp>(jlong)>("createHttp")(platform, handle_));
  }
  ~AndroidHttpExecutor() override {
    std::lock_guard lock(deliverersMutex);
    deliverers.erase(handle_);
  }

  void grant(int rt, Instance instance, const std::string& pluginId) override {
    call<void(jint, jint, jint, jstring)>("grant", rt, instance.pid, instance.igen, jni::make_jstring(pluginId).get());
  }
  void revoke(int rt, Instance instance) override {
    call<void(jint, jint, jint)>("revoke", rt, instance.pid, instance.igen);
  }
  void revokeRuntime(int rt) override {
    call<void(jint)>("revokeRuntime", rt);
  }
  void clearCookies(const std::string& pluginId) override {
    call<void(jstring)>("clearCookies", jni::make_jstring(pluginId).get());
  }
  void handle(int rt, Instance from, const std::string& json, const BytesPtr& body) override {
    jni::ThreadScope scope;
    call<void(jint, jint, jint, jstring, jni::JArrayByte::javaobject)>(
        "handle",
        rt,
        from.pid,
        from.igen,
        jni::make_jstring(json).get(),
        body ? toJava(*body).get() : nullptr);
  }

 private:
  template <typename Signature, typename... Args>
  void call(const char* name, Args... args) {
    jni::ThreadScope scope;
    static const auto type = JPluginHttp::javaClassStatic();
    type->getMethod<Signature>(name)(http_, args...);
  }

  jlong handle_;
  jni::global_ref<JPluginHttp> http_;
};

// 映射常驻：所有运行时共用，前导在进程活着期间一直要用
class MappedPrelude : public facebook::jsi::Buffer {
 public:
  explicit MappedPrelude(jni::alias_ref<jni::JByteBuffer> buffer)
      : buffer_(jni::make_global(buffer)), data_(buffer->getDirectBytes()), size_(buffer->getDirectSize()) {}
  size_t size() const override {
    return size_;
  }
  const uint8_t* data() const override {
    return data_;
  }

 private:
  const jni::global_ref<jni::JByteBuffer> buffer_;
  const uint8_t* const data_;
  const size_t size_;
};

} // namespace

std::unique_ptr<HttpExecutor> createHttpExecutor(DeliverToRuntime deliver) {
  return std::make_unique<AndroidHttpExecutor>(std::move(deliver));
}

Prelude loadPrelude() {
  static const auto code = [] {
    auto platform = JPlatform::javaClassStatic();
    return std::make_shared<MappedPrelude>(
        platform->getStaticMethod<jni::local_ref<jni::JByteBuffer>()>("mapPrelude")(platform));
  }();
  return {code, "pluginRuntime"};
}

void registerPluginRuntimeNatives() {
  JPluginHttp::javaClassStatic()->registerNatives({makeNativeMethod("deliver", JPluginHttp::deliver)});
  JNativeBody::javaClassStatic()->registerNatives({
      makeNativeMethod("create", JNativeBody::create),
      makeNativeMethod("append", JNativeBody::append),
      makeNativeMethod("release", JNativeBody::release),
  });
}

} // namespace musicfree::pluginrt
