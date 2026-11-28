//
//  NativeTimer.h
//  MusicFree —— Timer TurboModule 纯桥（New Architecture）
//
//  后台可靠计时：串行 GCD queue + dispatch_after，进程存活期间触发（挂起顺延、不穿透进程死亡），
//  到点 emit onTimerFire。与 Android HandlerThread 版语义对齐。
//

#import <Foundation/Foundation.h>
#import <MusicFreeSpecs/MusicFreeSpecs.h>

NS_ASSUME_NONNULL_BEGIN

// 继承 SpecBase 才能拿到 codegen 的事件发射器（_eventEmitterCallback / emitOnTimerFire:）
@interface NativeTimer : NativeTimerSpecBase <NativeTimerSpec>
@end

NS_ASSUME_NONNULL_END
