//
//  PluginHttpExecutor.h
//  MusicFree —— 执行插件的网络请求：授权、排队、超时、重定向、内存额度
//
//  规则与安卓（android/…/pluginrt/）、桌面同一套。Cookie 罐还没有接入：
//  手写的 Cookie 照常发，响应种的只交给插件、不保存。
//

#import <Foundation/Foundation.h>

#include "../../../cpp/plugin-runtime/Platform.h"

NS_ASSUME_NONNULL_BEGIN

/// 任意线程可调用；内部全部在一条串行队列上
@interface PluginHttpExecutor : NSObject <NSURLSessionDataDelegate>

- (instancetype)initWithDeliver:(musicfree::pluginrt::DeliverToRuntime)deliver;

/// 允许实例发请求；pluginId 空串表示不用 Cookie 罐
- (void)grantRuntime:(int)rt instance:(musicfree::pluginrt::Instance)instance pluginId:(NSString *)pluginId;
- (void)revokeRuntime:(int)rt instance:(musicfree::pluginrt::Instance)instance;
- (void)revokeRuntime:(int)rt;
/// 卸载插件时删除它的 Cookie
- (void)clearCookies:(NSString *)pluginId;

/// request / abort / responseAck；message 来自插件一侧，字段都要当不可信的用
- (void)handleRuntime:(int)rt
                 from:(musicfree::pluginrt::Instance)from
              message:(NSDictionary *)message
                 body:(const musicfree::pluginrt::BytesPtr &)body;

/// 取消全部请求；之后不再回调
- (void)invalidate;

@end

NS_ASSUME_NONNULL_END
