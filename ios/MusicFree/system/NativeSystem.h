//
//  NativeSystem.h
//  MusicFree —— System TurboModule iOS 空壳（New Architecture）
//
//  iOS 无「进程硬退出 / 电池优化白名单 / 全文件访问 / 多存储卷」概念：
//  exitApp no-op，读方法 resolve(YES)、请求方法 resolve(nil)、卷枚举 resolve(@[])。
//

#import <Foundation/Foundation.h>
#import <MusicFreeSpecs/MusicFreeSpecs.h>

NS_ASSUME_NONNULL_BEGIN

@interface NativeSystem : NSObject <NativeSystemSpec>
@end

NS_ASSUME_NONNULL_END
