//
//  PluginRequestHops.mm
//  MusicFree —— 一次插件请求在重定向链里的每一跳
//

#import "PluginRequestHops.h"

namespace {

constexpr NSInteger kMaxRedirects = 20;

/// 不合法的字符按 UTF-8 百分号编码，已有的编码不动；与浏览器、OkHttp 的宽松处理一致
NSString *encodeIllegal(NSString *text) {
    static NSCharacterSet *legal = [NSCharacterSet
        characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~:/?#@!$&'()*+,;=%"];
    NSString *encoded = [text stringByAddingPercentEncodingWithAllowedCharacters:legal] ?: text;
    static NSRegularExpression *strayPercent =
        [NSRegularExpression regularExpressionWithPattern:@"%(?![0-9A-Fa-f]{2})" options:0 error:nil];
    return [strayPercent stringByReplacingMatchesInString:encoded
                                                  options:0
                                                    range:NSMakeRange(0, encoded.length)
                                             withTemplate:@"%25"];
}

NSURL *parseHttpUrl(NSString *text, NSURL *base) {
    NSString *trimmed = [text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    // 主机部分（中文域名、IPv6）交给系统；后面的自己编码：系统遇到不合法的字符会把已有的 %XX 再编码一遍
    static NSRegularExpression *origin = [NSRegularExpression regularExpressionWithPattern:@"^(?:[A-Za-z][A-Za-z0-9+.-]*:)?//[^/?#]*"
                                                                                   options:0
                                                                                     error:nil];
    NSRange head = [origin rangeOfFirstMatchInString:trimmed options:0 range:NSMakeRange(0, trimmed.length)];
    NSUInteger split = head.location == NSNotFound ? 0 : NSMaxRange(head);
    NSString *encoded = [[trimmed substringToIndex:split] stringByAppendingString:encodeIllegal([trimmed substringFromIndex:split])];
    NSURL *url = [NSURL URLWithString:encoded relativeToURL:base].absoluteURL;
    NSString *scheme = url.scheme.lowercaseString;
    BOOL isHttp = [scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"];
    return isHttp && url.host.length ? url : nil;
}

BOOL sameHostAndPort(NSURL *a, NSURL *b) {
    auto port = [](NSURL *url) {
        return url.port ? url.port.intValue : [url.scheme.lowercaseString isEqualToString:@"https"] ? 443 : 80;
    };
    return [a.host caseInsensitiveCompare:b.host] == NSOrderedSame && port(a) == port(b);
}

/// 系统没有公开的公共后缀表：接入 Cookie 罐时随包带一份，在那之前只认同主机和上下级域名
BOOL isSameSite(NSURL *a, NSURL *b) {
    NSString *x = a.host.lowercaseString, *y = b.host.lowercaseString;
    return [x isEqualToString:y] || [x hasSuffix:[@"." stringByAppendingString:y]] ||
        [y hasSuffix:[@"." stringByAppendingString:x]];
}

} // namespace

NSString *headerText(NSString *value) {
    NSData *raw = [value dataUsingEncoding:NSISOLatin1StringEncoding];
    return (raw ? [[NSString alloc] initWithData:raw encoding:NSUTF8StringEncoding] : nil) ?: value;
}

/// headerText 的反向：系统按 Latin-1 发请求头，遇到别的字符就从那里截断
static NSString *utf8Header(NSString *text) {
    NSData *raw = [text dataUsingEncoding:NSUTF8StringEncoding];
    return (raw ? [[NSString alloc] initWithData:raw encoding:NSISOLatin1StringEncoding] : nil) ?: text;
}

@implementation PluginRequestHops {
    NSMutableURLRequest *_next;
    NSNumber *_maxRedirects;
    NSInteger _followed;
}

- (instancetype)initWithURL:(NSString *)url
                     method:(NSString *)method
                    headers:(NSDictionary *)headers
                       body:(NSData *)body
               maxRedirects:(NSNumber *)maxRedirects {
    if (!(self = [super init])) return nil;
    NSURL *parsed = parseHttpUrl(url, nil);
    static NSRegularExpression *methodName =
        [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9!#$%&'*+.^_`|~-]+$" options:0 error:nil];
    NSRange all = NSMakeRange(0, method.length);
    if (!parsed || ![methodName numberOfMatchesInString:method options:0 range:all]) return nil;
    _maxRedirects = maxRedirects;
    _next = [NSMutableURLRequest requestWithURL:parsed];
    _next.HTTPMethod = method;
    _next.HTTPShouldHandleCookies = NO;
    NSCharacterSet *illegalInName =
        [NSCharacterSet characterSetWithRange:NSMakeRange(0x21, 0x7F - 0x21)].invertedSet;
    for (id name in headers) {
        id value = headers[name];
        if (![name isKindOfClass:NSString.class] || ![value isKindOfClass:NSString.class]) continue;
        // 头名去掉不合法的字符；换行一律去掉
        NSString *key = [[name componentsSeparatedByCharactersInSet:illegalInName] componentsJoinedByString:@""];
        NSString *text = [[value componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet]
            componentsJoinedByString:@""];
        // 压缩和长度由系统定
        BOOL isOurs = [key caseInsensitiveCompare:@"accept-encoding"] == NSOrderedSame ||
            [key caseInsensitiveCompare:@"content-length"] == NSOrderedSame;
        if (key.length && !isOurs) [_next setValue:utf8Header(text) forHTTPHeaderField:key];
    }
    if (![_next valueForHTTPHeaderField:@"User-Agent"]) {
        NSString *version = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
        [_next setValue:[@"MusicFree/" stringByAppendingString:version ?: @""] forHTTPHeaderField:@"User-Agent"];
    }
    // 分段读取要原样的字节
    BOOL isRange = [_next valueForHTTPHeaderField:@"Range"] != nil;
    [_next setValue:isRange ? @"identity" : @"gzip" forHTTPHeaderField:@"Accept-Encoding"];
    // 带请求体的 GET 系统直接拒绝发送
    if (![method isEqualToString:@"GET"] && ![method isEqualToString:@"HEAD"]) _next.HTTPBody = body;
    return self;
}

- (NSURLRequest *)current {
    return _next;
}

- (PluginHopResult)advance:(NSHTTPURLResponse *)response {
    static NSIndexSet *redirects = [] {
        NSMutableIndexSet *set = [NSMutableIndexSet indexSetWithIndexesInRange:NSMakeRange(300, 4)];
        [set addIndexesInRange:NSMakeRange(307, 2)];
        return set;
    }();
    NSInteger status = response.statusCode;
    NSString *location = [response valueForHTTPHeaderField:@"Location"];
    if ((_maxRedirects && _maxRedirects.integerValue == 0) || ![redirects containsIndex:status] || !location)
        return PluginHopDeliver;
    NSURL *from = _next.URL;
    NSURL *to = parseHttpUrl(headerText(location), from);
    // 地址不能跟：原样交给插件
    if (!to) return PluginHopDeliver;
    NSInteger limit = _maxRedirects ? MIN(_maxRedirects.integerValue, kMaxRedirects) : kMaxRedirects;
    if (_followed++ >= limit) return PluginHopTooMany;

    _next = [_next mutableCopy];
    _next.URL = to;
    // 307 / 308 原样重发，其余的除这几个方法外都改成 GET
    if (status != 307 && status != 308 && ![@[ @"GET", @"HEAD", @"PROPFIND" ] containsObject:_next.HTTPMethod]) {
        _next.HTTPMethod = @"GET";
        _next.HTTPBody = nil;
        [_next setValue:nil forHTTPHeaderField:@"Content-Type"];
    }
    // 插件手写的 Host 只属于第一跳的地址
    if (!sameHostAndPort(from, to)) [_next setValue:nil forHTTPHeaderField:@"Host"];
    BOOL sameSite = isSameSite(from, to);
    if (!sameSite) [_next setValue:nil forHTTPHeaderField:@"Cookie"];
    // 从 https 退到 http 时也不带，避免明文发出凭据
    BOOL downgraded = [from.scheme.lowercaseString isEqualToString:@"https"] &&
        [to.scheme.lowercaseString isEqualToString:@"http"];
    if (!sameSite || downgraded) [_next setValue:nil forHTTPHeaderField:@"Authorization"];
    return PluginHopFollow;
}

@end
