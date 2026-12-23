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
    PluginCookieJar *_jar;
    /// 手写的 Cookie；跨站后不再带
    NSString *_ownCookie;
}

- (instancetype)initWithURL:(NSString *)url
                     method:(NSString *)method
                    headers:(NSDictionary *)headers
                       body:(NSData *)body
               maxRedirects:(NSNumber *)maxRedirects
                        jar:(PluginCookieJar *)jar {
    if (!(self = [super init])) return nil;
    NSURL *parsed = parseHttpUrl(url, nil);
    static NSRegularExpression *methodName =
        [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9!#$%&'*+.^_`|~-]+$" options:0 error:nil];
    NSRange all = NSMakeRange(0, method.length);
    if (!parsed || ![methodName numberOfMatchesInString:method options:0 range:all]) return nil;
    _maxRedirects = maxRedirects;
    _jar = jar;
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
        if ([key caseInsensitiveCompare:@"cookie"] == NSOrderedSame)
            _ownCookie = utf8Header(text);
        else if (key.length && !isOurs)
            [_next setValue:utf8Header(text) forHTTPHeaderField:key];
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

- (NSURL *)URL {
    return _next.URL;
}

- (NSURLRequest *)current {
    NSMutableURLRequest *request = [_next mutableCopy];
    NSString *cookie = [self cookieHeader];
    if (cookie.length) [request setValue:cookie forHTTPHeaderField:@"Cookie"];
    return request;
}

/// 手写的原样在前，罐里的只补没写到的名字
- (NSString *)cookieHeader {
    NSMutableSet<NSString *> *names = [NSMutableSet set];
    for (NSString *pair in [_ownCookie componentsSeparatedByString:@";"])
        [names addObject:[[pair componentsSeparatedByString:@"="].firstObject
                             stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet]];
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    if (_ownCookie.length) [parts addObject:_ownCookie];
    for (NSHTTPCookie *cookie in [_jar cookiesForURL:_next.URL])
        if (![names containsObject:cookie.name])
            [parts addObject:[NSString stringWithFormat:@"%@=%@", cookie.name, cookie.value]];
    return [parts componentsJoinedByString:@"; "];
}

- (PluginHopResult)advance:(NSHTTPURLResponse *)response {
    static NSIndexSet *redirects = [] {
        NSMutableIndexSet *set = [NSMutableIndexSet indexSetWithIndexesInRange:NSMakeRange(300, 4)];
        [set addIndexesInRange:NSMakeRange(307, 2)];
        return set;
    }();
    [_jar storeFrom:response URL:_next.URL];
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
    if (!sameSite) _ownCookie = nil;
    // 从 https 退到 http 时也不带，避免明文发出凭据
    BOOL downgraded = [from.scheme.lowercaseString isEqualToString:@"https"] &&
        [to.scheme.lowercaseString isEqualToString:@"http"];
    if (!sameSite || downgraded) [_next setValue:nil forHTTPHeaderField:@"Authorization"];
    return PluginHopFollow;
}

@end
