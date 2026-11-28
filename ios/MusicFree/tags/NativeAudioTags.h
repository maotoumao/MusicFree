//
//  NativeAudioTags.h
//  MusicFree —— 音频 tag 读写 TurboModule（New Architecture）
//
//  薄适配平台中立的 TagEngine（TagLib），语义与 Android AudioTagStore 对齐：
//  预期错误走带内 status，仅桥故障 reject。iOS 只有沙盒路径，fileLocation 接受绝对路径与 file://。
//

#import <Foundation/Foundation.h>
#import <MusicFreeSpecs/MusicFreeSpecs.h>

NS_ASSUME_NONNULL_BEGIN

@interface NativeAudioTags : NSObject <NativeAudioTagsSpec>
@end

NS_ASSUME_NONNULL_END
