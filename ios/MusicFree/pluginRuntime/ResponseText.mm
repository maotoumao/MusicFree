//
//  ResponseText.mm
//  MusicFree —— 插件响应体的文本解码
//

#import "ResponseText.h"

#include <cerrno>
#include <iconv.h>
#include <strings.h>

using musicfree::pluginrt::Bytes;
using musicfree::pluginrt::BytesPtr;

namespace {

/// 响应头里声明的编码；没写或不认识时为 nil
NSString *declaredCharset(NSString *contentType) {
    if (!contentType) return nil;
    static NSRegularExpression *pattern =
        [NSRegularExpression regularExpressionWithPattern:@"charset\\s*=\\s*[\"']?([^\\s;\"']+)"
                                                  options:NSRegularExpressionCaseInsensitive
                                                    error:nil];
    NSTextCheckingResult *match = [pattern firstMatchInString:contentType
                                                      options:0
                                                        range:NSMakeRange(0, contentType.length)];
    return match ? [contentType substringWithRange:[match rangeAtIndex:1]] : nil;
}

} // namespace

BytesPtr decodeAsUtf8(BytesPtr bytes, NSString *contentType) {
    const auto &input = *bytes;
    auto startsWith = [&](std::initializer_list<uint8_t> mark) {
        return input.size() >= mark.size() && std::equal(mark.begin(), mark.end(), input.begin());
    };
    size_t skip = 0;
    std::string charset;
    if (startsWith({0xEF, 0xBB, 0xBF})) {
        skip = 3;
        charset = "UTF-8";
    } else if (startsWith({0xFE, 0xFF})) {
        skip = 2;
        charset = "UTF-16BE";
    } else if (startsWith({0xFF, 0xFE})) {
        skip = 2;
        charset = "UTF-16LE";
    } else if (NSString *declared = declaredCharset(contentType)) {
        // 标 gb2312 的内容常含 GBK 才有的字，浏览器也按 GBK 解
        BOOL isGb = [declared caseInsensitiveCompare:@"gb2312"] == NSOrderedSame;
        charset = isGb ? "GB18030" : declared.UTF8String;
    }
    iconv_t converter = charset.empty() ? (iconv_t)-1 : iconv_open("UTF-8", charset.c_str());
    if (converter == (iconv_t)-1) converter = iconv_open("UTF-8", "UTF-8");
    if (converter == (iconv_t)-1) return bytes;
    // 遇到坏字节跳过多少：UTF-16 要按两个字节对齐，否则后面全错
    const size_t unit = strncasecmp(charset.c_str(), "utf-16", 6) == 0 ? 2 : 1;

    auto output = std::make_shared<Bytes>();
    output->reserve(input.size() - skip);
    char *from = reinterpret_cast<char *>(const_cast<uint8_t *>(input.data())) + skip;
    size_t left = input.size() - skip;
    uint8_t buffer[16 * 1024];
    while (left > 0) {
        char *to = reinterpret_cast<char *>(buffer);
        size_t room = sizeof(buffer);
        size_t result = iconv(converter, &from, &left, &to, &room);
        // 后面 insert 会覆盖 errno
        int error = result == (size_t)-1 ? errno : 0;
        output->insert(output->end(), buffer, reinterpret_cast<uint8_t *>(to));
        if (!error || error == E2BIG) continue;
        const uint8_t replacement[] = {0xEF, 0xBF, 0xBD};
        output->insert(output->end(), replacement, replacement + sizeof(replacement));
        // 末尾不完整的字符整个算一个
        size_t bad = error == EILSEQ ? std::min(unit, left) : left;
        from += bad;
        left -= bad;
    }
    iconv_close(converter);
    return output;
}
