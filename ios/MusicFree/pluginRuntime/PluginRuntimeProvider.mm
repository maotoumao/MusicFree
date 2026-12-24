//
//  PluginRuntimeProvider.mm
//  MusicFree —— 插件运行时的 iOS 接线：注册 C++ TurboModule（cpp/plugin-runtime/），实现其 Platform.h
//

#import "PluginRuntimeProvider.h"

#import "../../../cpp/plugin-runtime/Platform.h"
#import "../../../cpp/plugin-runtime/PluginRuntimeModule.h"
#import "PluginHttpExecutor.h"

#include <cstdlib>
#include <stdexcept>

@implementation PluginRuntimeProvider

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
    return std::make_shared<musicfree::pluginrt::PluginRuntimeModule>(params.jsInvoker);
}

@end

namespace musicfree::pluginrt {
namespace {

/// 系统的转换会吃掉开头的 U+FEFF，两个不同的插件 id 就会变成同一个：垫一个字符，转完再去掉
NSString *toNSString(const std::string &text) {
    std::string padded = "_" + text;
    NSString *converted = [[NSString alloc] initWithBytes:padded.data()
                                                   length:padded.size()
                                                 encoding:NSUTF8StringEncoding];
    return converted ? [converted substringFromIndex:1] : @"";
}

/// 把不成对的 \uD800～\uDFFF 转义换成 U+FFFD：系统的 JSON 解析器遇到它们会拒收整段
std::string replaceLoneSurrogates(std::string json) {
    auto unitAt = [&](size_t at) -> unsigned long {
        if (at + 6 > json.size() || json[at] != '\\' || json[at + 1] != 'u') return 0;
        return std::strtoul(json.substr(at + 2, 4).c_str(), nullptr, 16);
    };
    for (size_t at = json.find('\\'); at != std::string::npos; at = json.find('\\', at)) {
        auto unit = unitAt(at);
        bool isHigh = unit >= 0xD800 && unit < 0xDC00;
        auto next = isHigh ? unitAt(at + 6) : 0;
        if (next >= 0xDC00 && next < 0xE000) {
            at += 12;
            continue;
        }
        if (unit >= 0xD800 && unit < 0xE000) json.replace(at + 2, 4, "fffd");
        at += 2;
    }
    return json;
}

NSDictionary *parseMessage(const std::string &json) {
    NSData *data = [NSData dataWithBytesNoCopy:(void *)json.data() length:json.size() freeWhenDone:NO];
    id message = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    return [message isKindOfClass:NSDictionary.class] ? message : nil;
}

class AppleHttpExecutor : public HttpExecutor {
public:
    explicit AppleHttpExecutor(DeliverToRuntime deliver)
        : executor_([[PluginHttpExecutor alloc] initWithDeliver:std::move(deliver)]) {}
    ~AppleHttpExecutor() override {
        [executor_ invalidate];
    }

    void grant(int rt, Instance instance, const std::string &pluginId) override {
        [executor_ grantRuntime:rt instance:instance pluginId:toNSString(pluginId)];
    }
    void revoke(int rt, Instance instance) override {
        [executor_ revokeRuntime:rt instance:instance];
    }
    void revokeRuntime(int rt) override {
        [executor_ revokeRuntime:rt];
    }
    void handle(int rt, Instance from, const std::string &json, const BytesPtr &body) override {
        // 插件线程没有 autorelease pool
        @autoreleasepool {
            NSDictionary *message = parseMessage(json) ?: parseMessage(replaceLoneSurrogates(json));
            if (message) [executor_ handleRuntime:rt from:from message:message body:body];
        }
    }
    void clearCookies(const std::string &pluginId) override {
        [executor_ clearCookies:toNSString(pluginId)];
    }

private:
    PluginHttpExecutor *executor_;
};

/// 文件映射常驻：所有运行时共用，进程活着期间一直要用
class MappedPrelude : public facebook::jsi::Buffer {
public:
    explicit MappedPrelude(NSData *data) : data_(data) {}
    size_t size() const override {
        return data_.length;
    }
    const uint8_t *data() const override {
        return static_cast<const uint8_t *>(data_.bytes);
    }

private:
    NSData *data_;
};

} // namespace

std::unique_ptr<HttpExecutor> createHttpExecutor(DeliverToRuntime deliver) {
    return std::make_unique<AppleHttpExecutor>(std::move(deliver));
}

Prelude loadPrelude() {
    static const auto code = [] {
        NSURL *url = [NSBundle.mainBundle URLForResource:@"pluginRuntime" withExtension:@"hbc"];
        NSData *data = url ? [NSData dataWithContentsOfURL:url options:NSDataReadingMappedAlways error:nil] : nil;
        if (!data) throw std::runtime_error("pluginRuntime.hbc is missing from the app bundle");
        return std::make_shared<MappedPrelude>(data);
    }();
    return {code, "pluginRuntime"};
}

} // namespace musicfree::pluginrt
