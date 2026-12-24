//
//  PluginCookies.mm
//  MusicFree —— 每个插件一个 Cookie 罐
//

#import "PluginCookies.h"

#import <CommonCrypto/CommonDigest.h>

namespace {

constexpr NSUInteger kMaxCookies = 500;
constexpr int64_t kSaveDelay = 2 * NSEC_PER_SEC;

NSHTTPCookieStorage *memoryStorage() {
    return NSURLSessionConfiguration.ephemeralSessionConfiguration.HTTPCookieStorage;
}

/// 系统不让普通 Cookie 覆盖或删除 HttpOnly 的；这个罐没有脚本能读，一律标成 HttpOnly
void put(NSHTTPCookieStorage *storage, NSString *line, NSURL *url) {
    line = [line stringByAppendingString:@"; HttpOnly"];
    [storage setCookies:[NSHTTPCookie cookiesWithResponseHeaderFields:@{@"Set-Cookie" : line} forURL:url]
                 forURL:url
        mainDocumentURL:nil];
}

/// 插件 id 是插件自己声明的任意字符串，不能直接当文件名
NSString *fileName(NSString *pluginId) {
    NSData *data = [pluginId dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
    NSMutableString *name = [NSMutableString string];
    for (unsigned char byte : digest) [name appendFormat:@"%02x", byte];
    return [name stringByAppendingString:@".plist"];
}

} // namespace

BOOL isSameSite(NSURL *a, NSURL *b) {
    NSString *x = a.host.lowercaseString, *y = b.host.lowercaseString;
    if ([x isEqualToString:y]) return YES;
    // 末段全是数字的只能是 IPv4；IPv6 没有点，走不到最后
    NSCharacterSet *others = NSCharacterSet.decimalDigitCharacterSet.invertedSet;
    if ([x.pathExtension rangeOfCharacterFromSet:others].location == NSNotFound) return NO;
    NSArray<NSString *> *p = [x componentsSeparatedByString:@"."], *q = [y componentsSeparatedByString:@"."];
    NSUInteger same = 0;
    while (same < MIN(p.count, q.count) && [p[p.count - 1 - same] isEqualToString:q[q.count - 1 - same]]) same++;
    if (same < 2) return NO;
    NSArray<NSString *> *common = [p subarrayWithRange:NSMakeRange(p.count - same, same)];
    // 系统没有公开的公共后缀表，但不肯给公共后缀种 Cookie：a 能种下 b 也能带的 Cookie 才是同站
    NSURLComponents *from = [NSURLComponents new], *to = [NSURLComponents new];
    from.scheme = to.scheme = @"https";
    from.host = x;
    to.host = y;
    if (!from.URL || !to.URL) return NO;
    NSHTTPCookieStorage *storage = memoryStorage();
    put(storage, [@"a=1; Path=/; Domain=" stringByAppendingString:[common componentsJoinedByString:@"."]], from.URL);
    return [storage cookiesForURL:to.URL].count > 0;
}

NSArray<NSString *> *splitSetCookie(NSString *joined) {
    // Expires 里的逗号后面不会是「名字=」
    static NSRegularExpression *separator =
        [NSRegularExpression regularExpressionWithPattern:@",\\s*(?=[^;,=\\s]+=)" options:0 error:nil];
    NSMutableArray<NSString *> *cookies = [NSMutableArray array];
    __block NSUInteger start = 0;
    [separator enumerateMatchesInString:joined
                                options:0
                                  range:NSMakeRange(0, joined.length)
                             usingBlock:^(NSTextCheckingResult *match, NSMatchingFlags, BOOL *) {
                                 [cookies addObject:[joined substringWithRange:NSMakeRange(start, match.range.location - start)]];
                                 start = NSMaxRange(match.range);
                             }];
    [cookies addObject:[joined substringFromIndex:start]];
    return cookies;
}

@implementation PluginCookieJar {
    NSHTTPCookieStorage *_storage;
    NSURL *_file;
    dispatch_queue_t _queue;
    BOOL _discarded;
    BOOL _saving;
}

- (instancetype)initWithFile:(NSURL *)file queue:(dispatch_queue_t)queue {
    if (!(self = [super init])) return nil;
    _file = file;
    _queue = queue;
    _storage = memoryStorage();
    NSData *data = [NSData dataWithContentsOfURL:file];
    id saved = data ? [NSPropertyListSerialization propertyListWithData:data options:0 format:nil error:nil] : nil;
    // 损坏时当作没有
    if (![saved isKindOfClass:NSArray.class]) return self;
    for (id properties in saved) {
        if (![properties isKindOfClass:NSDictionary.class]) continue;
        @try {
            NSHTTPCookie *cookie = [NSHTTPCookie cookieWithProperties:properties];
            if (cookie) [_storage setCookie:cookie];
        } @catch (NSException *) {
            // 字段类型不对时系统会抛异常，跳过这一条
        }
    }
    return self;
}

- (NSArray<NSHTTPCookie *> *)cookiesForURL:(NSURL *)url {
    return [[_storage cookiesForURL:url]
        sortedArrayWithOptions:NSSortStable
               usingComparator:^(NSHTTPCookie *a, NSHTTPCookie *b) {
                   return [@(b.path.length) compare:@(a.path.length)];
               }];
}

- (void)storeFrom:(NSHTTPURLResponse *)response URL:(NSURL *)url {
    NSString *received = [response valueForHTTPHeaderField:@"Set-Cookie"];
    if (!received || _discarded) return;
    NSArray *before = _saving ? nil : self.persistent;
    for (NSString *line in splitSetCookie(received)) put(_storage, line, url);
    [self trim];
    if (_saving || [self.persistent isEqualToArray:before]) return;
    _saving = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, kSaveDelay), _queue, ^{
        [self save];
    });
}

- (void)discard {
    _discarded = YES;
}

/// 超过上限时去掉最早的
- (void)trim {
    NSArray<NSHTTPCookie *> *cookies = _storage.cookies;
    if (cookies.count <= kMaxCookies) return;
    cookies = [cookies sortedArrayWithOptions:NSSortStable
                              usingComparator:^(NSHTTPCookie *a, NSHTTPCookie *b) {
                                  return [@([a.properties[@"Created"] doubleValue])
                                      compare:@([b.properties[@"Created"] doubleValue])];
                              }];
    for (NSHTTPCookie *cookie in [cookies subarrayWithRange:NSMakeRange(0, cookies.count - kMaxCookies)])
        [_storage deleteCookie:cookie];
}

- (NSArray<NSDictionary *> *)persistent {
    NSMutableArray *found = [NSMutableArray array];
    for (NSHTTPCookie *cookie in _storage.cookies)
        if (!cookie.sessionOnly) [found addObject:cookie.properties];
    return found;
}

- (void)save {
    _saving = NO;
    if (_discarded) return;
    NSData *data = [NSPropertyListSerialization dataWithPropertyList:self.persistent
                                                              format:NSPropertyListBinaryFormat_v1_0
                                                             options:0
                                                               error:nil];
    [NSFileManager.defaultManager createDirectoryAtURL:_file.URLByDeletingLastPathComponent
                           withIntermediateDirectories:YES
                                            attributes:nil
                                                 error:nil];
    // 写不进去就只留在内存，下次变化时再试
    [data writeToURL:_file options:NSDataWritingAtomic error:nil];
}

@end

@implementation PluginCookies {
    NSURL *_directory;
    dispatch_queue_t _queue;
    NSMutableDictionary<NSString *, PluginCookieJar *> *_jars;
}

- (instancetype)initWithDirectory:(NSURL *)directory queue:(dispatch_queue_t)queue {
    if (!(self = [super init])) return nil;
    _directory = directory;
    _queue = queue;
    _jars = [NSMutableDictionary dictionary];
    return self;
}

- (NSURL *)fileFor:(NSString *)pluginId {
    return [_directory URLByAppendingPathComponent:fileName(pluginId)];
}

- (PluginCookieJar *)jarFor:(NSString *)pluginId {
    PluginCookieJar *jar = _jars[pluginId];
    if (!jar) jar = _jars[pluginId] = [[PluginCookieJar alloc] initWithFile:[self fileFor:pluginId] queue:_queue];
    return jar;
}

- (void)clear:(NSString *)pluginId {
    [_jars[pluginId] discard];
    [_jars removeObjectForKey:pluginId];
    [NSFileManager.defaultManager removeItemAtURL:[self fileFor:pluginId] error:nil];
}

@end
