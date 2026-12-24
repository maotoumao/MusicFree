//
//  PluginRuntimeProvider.h
//  MusicFree —— 插件运行时的 iOS 接线：注册 C++ TurboModule（cpp/plugin-runtime/），实现其 Platform.h
//

#import <Foundation/Foundation.h>
#import <ReactCommon/RCTTurboModule.h>

NS_ASSUME_NONNULL_BEGIN

@interface PluginRuntimeProvider : NSObject <RCTModuleProvider>
@end

NS_ASSUME_NONNULL_END
