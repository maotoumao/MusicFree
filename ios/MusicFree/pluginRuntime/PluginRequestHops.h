//
//  PluginRequestHops.h
//  MusicFree —— 一次插件请求在重定向链里的每一跳；规则与安卓 RequestHops.kt、桌面 requestHops.ts 同一套
//

#import <Foundation/Foundation.h>

#import "PluginCookies.h"

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, PluginHopResult) {
    /// 这个响应交给插件
    PluginHopDeliver,
    /// 已准备好下一跳
    PluginHopFollow,
    PluginHopTooMany,
};

/// 响应头的值：系统按 latin1 解码，线上多是 UTF-8
NSString *headerText(NSString *value);

@interface PluginRequestHops : NSObject

/// 地址不合法或不是 http(s) 时返回 nil；jar 为空表示不用 Cookie 罐，手写的 Cookie 照发
- (nullable instancetype)initWithURL:(NSString *)url
                              method:(NSString *)method
                             headers:(NSDictionary *)headers
                                body:(nullable NSData *)body
                        maxRedirects:(nullable NSNumber *)maxRedirects
                                 jar:(nullable PluginCookieJar *)jar;

@property (nonatomic, readonly) NSURL *URL;

/// 当前这一跳要发的请求
- (NSURLRequest *)current;

/// 记下响应种的 Cookie；要继续跟随时准备好下一跳
- (PluginHopResult)advance:(NSHTTPURLResponse *)response;

@end

NS_ASSUME_NONNULL_END
