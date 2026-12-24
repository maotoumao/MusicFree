//
//  ResponseText.h
//  MusicFree —— 插件响应体的文本解码
//

#import <Foundation/Foundation.h>

#include "../../../cpp/plugin-runtime/SharedBytes.h"

NS_ASSUME_NONNULL_BEGIN

/// 按 BOM、响应头里的编码（缺省 UTF-8）转成合法的 UTF-8；解不了的字节换成 U+FFFD
musicfree::pluginrt::BytesPtr decodeAsUtf8(musicfree::pluginrt::BytesPtr bytes, NSString *_Nullable contentType);

NS_ASSUME_NONNULL_END
