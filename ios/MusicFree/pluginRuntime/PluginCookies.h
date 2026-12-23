//
//  PluginCookies.h
//  MusicFree —— 每个插件一个 Cookie 罐：带过期时间的落盘，会话 Cookie 只在内存；规则与安卓 PluginCookies.kt 相同
//

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// 两个主机是否属于同一个可注册域名；IP、localhost 等没有的，主机名要相同
BOOL isSameSite(NSURL *a, NSURL *b);

/// 系统把多条 Set-Cookie 用逗号连成一串，拆回来
NSArray<NSString *> *splitSetCookie(NSString *joined);

/// 域名、路径、公共后缀的规则都由系统的 NSHTTPCookieStorage 判断。只在创建时给的队列上用
@interface PluginCookieJar : NSObject

/// 路径长的在前，与浏览器一致
- (NSArray<NSHTTPCookie *> *)cookiesForURL:(NSURL *)url;

- (void)storeFrom:(NSHTTPURLResponse *)response URL:(NSURL *)url;

@end

@interface PluginCookies : NSObject

- (instancetype)initWithDirectory:(NSURL *)directory queue:(dispatch_queue_t)queue;

- (PluginCookieJar *)jarFor:(NSString *)pluginId;

/// 卸载插件：待写的一并作废，不会删完又写回来
- (void)clear:(NSString *)pluginId;

@end

NS_ASSUME_NONNULL_END
