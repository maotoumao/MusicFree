//
//  MFResourceLoader.mm
//  MusicFree —— 自定义 scheme 资源加载委托实现（progressive lazy resolve + URLSession range 抓取 + cache-first 磁盘缓存）
//

#import "MFResourceLoader.h"
#import "MFAudioEngine.h"
#import "MFMediaCache.h"
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

NSString *const MFPlaceholderScheme = @"musicfree";
NSString *const MFPlaceholderPrefix = @"musicfree://resolve/";

@interface MFResourceLoader () <NSURLSessionDataDelegate>
@property(nonatomic, copy) NSString *cacheKey;
@property(nonatomic, copy, nullable) NSString *streamType;
@property(nonatomic, weak) MFAudioEngine *engine;
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong, nullable) MFMediaCache *cache;
@property(nonatomic, assign) BOOL invalidated;  // 换槽/reset 后置：后续回调全 no-op

@property(nonatomic, assign) BOOL resolving;
@property(nonatomic, assign) BOOL resolved;
@property(nonatomic, assign) BOOL resolveFailed;
@property(nonatomic, strong, nullable) NSURL *resolvedURL;
@property(nonatomic, copy) NSDictionary<NSString *, NSString *> *resolvedHeaders;
/// 解析结果是否允许按 cacheKey 读写字节缓存
@property(nonatomic, assign) BOOL resolvedCacheByKey;
/// 字节缓存实际用的键：cacheKey + 解析出的链接摘要（见 MFMediaCache byteKeyForCacheKey:url:）
@property(nonatomic, copy, nullable) NSString *byteCacheKey;

@property(nonatomic, strong) NSMutableArray<AVAssetResourceLoadingRequest *> *waitingForResolve;
/// 正在按偏移读本地文件的请求（失效时统一结算）
@property(nonatomic, strong) NSMutableSet<AVAssetResourceLoadingRequest *> *fileRequests;
@property(nonatomic, strong) NSURLSession *session;
/// taskIdentifier → loadingRequest（URLSession 回调侧查）
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, AVAssetResourceLoadingRequest *> *taskToRequest;
/// loadingRequest → task（取消侧直接查，免 getAllTasks 阻塞）
@property(nonatomic, strong) NSMapTable<AVAssetResourceLoadingRequest *, NSURLSessionTask *> *requestToTask;
/// taskIdentifier → 下一写入缓存的 offset
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSNumber *> *taskToWriteOffset;
/// taskIdentifier → 该响应是否可缓存（经 206/Content-Range 校验后置）
@property(nonatomic, strong) NSMutableDictionary<NSNumber *, NSNumber *> *taskToCacheable;
@end

/// 请求已被系统取消或已结算：之后排队到达的解析 / 数据 / 结算回调一律跳过
static BOOL MFIsSettled(AVAssetResourceLoadingRequest *_Nullable request) {
    return request == nil || request.isCancelled || request.isFinished;
}

@implementation MFResourceLoader

- (instancetype)initWithCacheKey:(NSString *)cacheKey
                      streamType:(nullable NSString *)streamType
                          engine:(MFAudioEngine *)engine
                           queue:(dispatch_queue_t)queue
                           cache:(nullable MFMediaCache *)cache {
    if (self = [super init]) {
        _cacheKey = [cacheKey copy];
        _streamType = [streamType copy];
        _engine = engine;
        _queue = queue;
        _cache = cache;
        _resolvedHeaders = @{};
        _waitingForResolve = [NSMutableArray array];
        _fileRequests = [NSMutableSet set];
        _taskToRequest = [NSMutableDictionary dictionary];
        _requestToTask = [NSMapTable strongToStrongObjectsMapTable];
        _taskToWriteOffset = [NSMutableDictionary dictionary];
        _taskToCacheable = [NSMutableDictionary dictionary];
        // URLSession：delegate 回调到后台并发队列，内部再 hop 到 self.queue 保状态串行
        NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration defaultSessionConfiguration];
        cfg.requestCachePolicy = NSURLRequestReloadIgnoringLocalAndRemoteCacheData;  // 自管缓存，绕系统 URL cache
        _session = [NSURLSession sessionWithConfiguration:cfg delegate:self delegateQueue:nil];
    }
    return self;
}

- (void)invalidate {
    dispatch_async(self.queue, ^{
        self.invalidated = YES;
        NSError *cancel = [NSError errorWithDomain:@"fun.upup.musicfree.audio" code:NSURLErrorCancelled
                                          userInfo:@{NSLocalizedDescriptionKey: @"loader invalidated"}];
        // 挂起中、读本地文件中、联网抓取中的请求都以取消错误结算一次，不留悬空请求
        NSMutableSet<AVAssetResourceLoadingRequest *> *open = [NSMutableSet setWithArray:self.waitingForResolve];
        [open unionSet:self.fileRequests];
        [open addObjectsFromArray:self.taskToRequest.allValues];
        for (AVAssetResourceLoadingRequest *req in open) {
            if (!req.isFinished && !req.isCancelled) [req finishLoadingWithError:cancel];
        }
        [self.waitingForResolve removeAllObjects];
        [self.fileRequests removeAllObjects];
        [self.taskToRequest removeAllObjects];
        [self.requestToTask removeAllObjects];
        [self.taskToWriteOffset removeAllObjects];
        [self.taskToCacheable removeAllObjects];
        [self.session invalidateAndCancel];
    });
}

#pragma mark - AVAssetResourceLoaderDelegate（回调在 engine 传入的 self.queue 上）

- (BOOL)resourceLoader:(AVAssetResourceLoader *)resourceLoader
    shouldWaitForLoadingOfRequestedResource:(AVAssetResourceLoadingRequest *)loadingRequest {
    if (![loadingRequest.request.URL.scheme isEqualToString:MFPlaceholderScheme]) return NO;
    if (self.invalidated) return NO;

    if (self.resolveFailed) {
        [self finishRequest:loadingRequest withResolveError:nil];
        return YES;
    }
    if (self.resolved) {
        [self routeRequest:loadingRequest];
        return YES;
    }
    // 未解析：挂起、惰性触发一次解析
    [self.waitingForResolve addObject:loadingRequest];
    if (!self.resolving) [self triggerResolve];
    return YES;
}

- (void)resourceLoader:(AVAssetResourceLoader *)resourceLoader
    didCancelLoadingRequest:(AVAssetResourceLoadingRequest *)loadingRequest {
    [self.waitingForResolve removeObject:loadingRequest];
    [self.fileRequests removeObject:loadingRequest];
    [self cleanupRequest:loadingRequest];
}

/// 完成/取消某 loadingRequest：断开 task 映射并取消其下载
- (void)cleanupRequest:(AVAssetResourceLoadingRequest *)request {
    NSURLSessionTask *task = [self.requestToTask objectForKey:request];
    if (task) {
        [self.requestToTask removeObjectForKey:request];
        [self.taskToRequest removeObjectForKey:@(task.taskIdentifier)];
        [self.taskToWriteOffset removeObjectForKey:@(task.taskIdentifier)];
        [self.taskToCacheable removeObjectForKey:@(task.taskIdentifier)];
        [task cancel];
    }
}

#pragma mark - 解析

- (void)triggerResolve {
    self.resolving = YES;
    __weak __typeof__(self) weakSelf = self;
    [self.engine resolveCacheKey:self.cacheKey
                      completion:^(NSString *_Nullable url, NSDictionary<NSString *, NSString *> *headers,
                                   BOOL cacheByKey) {
        __strong __typeof__(self) self = weakSelf;
        if (!self) return;
        dispatch_async(self.queue, ^{ [self handleResolvedURL:url headers:headers cacheByKey:cacheByKey]; });
    }];
}

- (void)handleResolvedURL:(nullable NSString *)urlStr
                  headers:(NSDictionary<NSString *, NSString *> *)headers
               cacheByKey:(BOOL)cacheByKey {
    self.resolving = NO;
    if (self.invalidated) return;
    NSURL *url = urlStr.length ? [NSURL URLWithString:urlStr] : nil;
    if (!url) {
        self.resolveFailed = YES;
        NSArray *waiting = [self.waitingForResolve copy];
        [self.waitingForResolve removeAllObjects];
        for (AVAssetResourceLoadingRequest *req in waiting) [self finishRequest:req withResolveError:nil];
        return;
    }
    self.resolved = YES;
    self.resolvedURL = url;
    self.resolvedHeaders = headers ?: @{};
    self.resolvedCacheByKey = cacheByKey;
    self.byteCacheKey = [MFMediaCache byteKeyForCacheKey:self.cacheKey url:url.absoluteString];
    NSArray *waiting = [self.waitingForResolve copy];
    [self.waitingForResolve removeAllObjects];
    for (AVAssetResourceLoadingRequest *req in waiting) [self routeRequest:req];
}

- (BOOL)isHLS { return [self.streamType isEqualToString:@"hls"]; }

- (BOOL)cacheUsable { return self.cache && self.resolvedCacheByKey && [self.engine cacheEnabledNow]; }

/// 解析后按类型分发：本地文件→按偏移读文件；hls→重定向真清单交原生 HLS；progressive→自抓字节
- (void)routeRequest:(AVAssetResourceLoadingRequest *)request {
    if (self.invalidated || MFIsSettled(request)) return;
    if (self.resolvedURL.isFileURL) [self serveFileRequest:request];
    else if ([self isHLS]) [self respondRedirectForRequest:request];
    else [self startTaskForRequest:request];
}

#pragma mark - 本地文件

/// 本地文件错误统一包成 NSURLErrorDomain（引擎归 E_SOURCE，JS 可重新解析重试），原错误放 NSUnderlyingErrorKey
static NSError *MFFileError(NSError *_Nullable underlying, NSString *message) {
    NSInteger code = NSURLErrorCannotOpenFile;
    BOOL isCocoa = [underlying.domain isEqualToString:NSCocoaErrorDomain];
    NSError *posix = isCocoa ? underlying.userInfo[NSUnderlyingErrorKey] : underlying;
    BOOL isPosix = [posix.domain isEqualToString:NSPOSIXErrorDomain];
    if ((isCocoa && (underlying.code == NSFileReadNoSuchFileError || underlying.code == NSFileNoSuchFileError)) ||
        (isPosix && posix.code == ENOENT)) {
        code = NSURLErrorFileDoesNotExist;
    } else if ((isCocoa && underlying.code == NSFileReadNoPermissionError) ||
               (isPosix && (posix.code == EACCES || posix.code == EPERM))) {
        code = NSURLErrorNoPermissionsToReadFile;
    }
    NSMutableDictionary *info = [@{NSLocalizedDescriptionKey: message} mutableCopy];
    if (underlying) info[NSUnderlyingErrorKey] = underlying;
    return [NSError errorWithDomain:NSURLErrorDomain code:code userInfo:info];
}

/// 按文件头魔数推断音频类型；认不出返回 nil
static UTType *_Nullable MFSniffAudioType(NSData *head) {
    const uint8_t *b = (const uint8_t *)head.bytes;
    NSUInteger n = head.length;
    auto at = [&](NSUInteger off, const char *sig) {
        size_t len = strlen(sig);
        return n >= off + len && memcmp(b + off, sig, len) == 0;
    };
    if (at(0, "ID3")) return UTTypeMP3;
    if (at(0, "fLaC")) return [UTType typeWithIdentifier:@"org.xiph.flac"];
    if (at(4, "ftyp")) return UTTypeMPEG4Audio;
    if (at(0, "RIFF") && at(8, "WAVE")) return UTTypeWAV;
    if (at(0, "FORM") && (at(8, "AIFF") || at(8, "AIFC"))) return UTTypeAIFF;
    if (at(0, "caff")) return [UTType typeWithIdentifier:@"com.apple.coreaudio-format"];
    if (at(0, "OggS")) return [UTType typeWithIdentifier:@"org.xiph.ogg-audio"];
    if (n >= 2 && b[0] == 0xFF && (b[1] & 0xF6) == 0xF0) return [UTType typeWithIdentifier:@"public.aac-audio"];
    if (n >= 2 && b[0] == 0xFF && (b[1] & 0xE0) == 0xE0) return UTTypeMP3;  // MPEG 音频帧同步
    return nil;
}

/// 可直接采用的具体音视频类型：动态类型（dyn.*）与 public.data 这类泛型都视为未知
static BOOL MFIsUsableMediaType(UTType *_Nullable type) {
    return type && !type.isDynamic && [type conformsToType:UTTypeAudiovisualContent];
}

/// 类型来源依次为：扩展名 → 文件资源的 contentType → 文件头魔数
/// 读文件头失败时经 outError 给出 I/O 错误（与「格式不识别」区分）
- (nullable UTType *)audioTypeForFileURL:(NSURL *)url
                                  handle:(NSFileHandle *)handle
                                   error:(NSError *_Nullable *_Nonnull)outError {
    *outError = nil;
    UTType *type = url.pathExtension.length ? [UTType typeWithFilenameExtension:url.pathExtension] : nil;
    if (MFIsUsableMediaType(type)) return type;
    UTType *resourceType = nil;
    [url getResourceValue:&resourceType forKey:NSURLContentTypeKey error:nil];
    if (MFIsUsableMediaType(resourceType)) return resourceType;
    NSError *error = nil;
    NSData *head = nil;
    if ([handle seekToOffset:0 error:&error]) head = [handle readDataUpToLength:16 error:&error];
    if (!head) {
        *outError = error;
        return nil;
    }
    return MFSniffAudioType(head);
}

/// 在 allowedContentTypes（若有）里选可提交的标识：原样命中，或取它所遵从的允许类型；无可提交时返回 nil
- (nullable NSString *)allowedIdentifierFor:(UTType *)type
                                     request:(AVAssetResourceLoadingContentInformationRequest *)info {
    NSArray<NSString *> *allowed = info.allowedContentTypes;
    if (allowed == nil || [allowed containsObject:type.identifier]) return type.identifier;
    NSMutableArray<UTType *> *matches = [NSMutableArray array];
    for (NSString *identifier in allowed) {
        UTType *candidate = [UTType typeWithIdentifier:identifier];
        if (candidate && [type conformsToType:candidate]) [matches addObject:candidate];
    }
    // 多个命中取最具体的：没有其他命中项遵从它
    for (UTType *candidate in matches) {
        BOOL mostSpecific = YES;
        for (UTType *other in matches) {
            if (other != candidate && ![other isEqual:candidate] && [other conformsToType:candidate]) {
                mostSpecific = NO;
                break;
            }
        }
        if (mostSpecific) return candidate.identifier;
    }
    return nil;
}

/// 本地文件不走 HTTP / 字节缓存：内容信息取自文件属性，数据按请求偏移分块读出
- (void)serveFileRequest:(AVAssetResourceLoadingRequest *)request {
    NSURL *url = self.resolvedURL;
    NSError *error = nil;
    NSNumber *size = nil;
    if (![url getResourceValue:&size forKey:NSURLFileSizeKey error:&error] || size == nil) {
        [request finishLoadingWithError:MFFileError(error, @"local file unavailable")];
        return;
    }
    NSFileHandle *handle = [NSFileHandle fileHandleForReadingFromURL:url error:&error];
    if (!handle) {
        [request finishLoadingWithError:MFFileError(error, @"local file open failed")];
        return;
    }
    long long length = size.longLongValue;
    if (request.contentInformationRequest) {
        NSError *readError = nil;
        UTType *type = [self audioTypeForFileURL:url handle:handle error:&readError];
        if (readError) {
            [handle closeAndReturnError:nil];
            [request finishLoadingWithError:MFFileError(readError, @"local file read failed")];
            return;
        }
        NSString *identifier = type ? [self allowedIdentifierFor:type request:request.contentInformationRequest] : nil;
        if (!identifier) {
            [handle closeAndReturnError:nil];
            [request finishLoadingWithError:[NSError errorWithDomain:AVFoundationErrorDomain
                                                                code:AVErrorFileFormatNotRecognized
                                                            userInfo:@{NSLocalizedDescriptionKey: @"unrecognized local audio format"}]];
            return;
        }
        request.contentInformationRequest.contentType = identifier;
        request.contentInformationRequest.contentLength = length;
        request.contentInformationRequest.byteRangeAccessSupported = YES;
    }
    AVAssetResourceLoadingDataRequest *dr = request.dataRequest;
    if (!dr) {
        [handle closeAndReturnError:nil];
        [request finishLoading];
        return;
    }
    long long end = dr.requestsAllDataToEndOfResource ? length : MIN(length, dr.requestedOffset + dr.requestedLength);
    [self.fileRequests addObject:request];
    [self pumpFile:handle request:request end:end];
}

/// 每块读完重新入队，期间可被取消 / 失效打断，不长时间占住 loader 队列
- (void)pumpFile:(NSFileHandle *)handle request:(AVAssetResourceLoadingRequest *)request end:(long long)end {
    static const long long kFileChunkBytes = 256 * 1024;
    if (self.invalidated || MFIsSettled(request)) {
        [self.fileRequests removeObject:request];
        [handle closeAndReturnError:nil];
        return;
    }
    BOOL more = NO;
    @autoreleasepool {
        AVAssetResourceLoadingDataRequest *dr = request.dataRequest;
        long long offset = dr.currentOffset;
        NSError *error = nil;
        NSData *chunk = nil;
        if (offset < end && [handle seekToOffset:(unsigned long long)offset error:&error]) {
            chunk = [handle readDataUpToLength:(NSUInteger)MIN(kFileChunkBytes, end - offset) error:&error];
        }
        if (chunk.length > 0) {
            [dr respondWithData:chunk];
            more = YES;
        } else if (error) {
            [request finishLoadingWithError:MFFileError(error, @"local file read failed")];
        } else {
            [request finishLoading];  // 读到请求终点，或文件比声明的短（按 EOF 收尾）
        }
    }
    if (!more) {
        [self.fileRequests removeObject:request];
        [handle closeAndReturnError:nil];
        return;
    }
    dispatch_async(self.queue, ^{ [self pumpFile:handle request:request end:end]; });
}

/// HLS：把 loadingRequest 302 重定向到真实清单 URL，交 AVPlayer 原生 HLS（不缓存）
/// 请求头只随交给 AVPlayer 的重定向清单请求带出
- (void)respondRedirectForRequest:(AVAssetResourceLoadingRequest *)request {
    NSMutableURLRequest *redirect = [NSMutableURLRequest requestWithURL:self.resolvedURL];
    [self.resolvedHeaders enumerateKeysAndObjectsUsingBlock:^(NSString *k, NSString *v, BOOL *stop) {
        [redirect setValue:v forHTTPHeaderField:k];
    }];
    request.redirect = redirect;
    request.response = [[NSHTTPURLResponse alloc] initWithURL:self.resolvedURL statusCode:302
                                                  HTTPVersion:@"HTTP/1.1"
                                                 headerFields:@{@"Location": self.resolvedURL.absoluteString}];
    [request finishLoading];
}

#pragma mark - 抓取（progressive range）

- (void)startTaskForRequest:(AVAssetResourceLoadingRequest *)request {
    AVAssetResourceLoadingDataRequest *dr = request.dataRequest;

    // 缓存优先：内容信息 / 有限区间 命中则直接回、免联网
    BOOL cacheOn = [self cacheUsable];
    if (cacheOn) {
        if (!dr && request.contentInformationRequest &&
            [self fillContentInfoFromCache:request.contentInformationRequest]) {
            [request finishLoading];
            return;
        }
        if (dr && !dr.requestsAllDataToEndOfResource) {
            long long start = dr.currentOffset;
            NSInteger len = (NSInteger)(dr.requestedOffset + dr.requestedLength - dr.currentOffset);
            NSData *cached = len > 0 ? [self.cache cachedDataForKey:self.byteCacheKey offset:start length:len] : nil;
            if (cached) {
                if (request.contentInformationRequest) [self fillContentInfoFromCache:request.contentInformationRequest];
                [dr respondWithData:cached];
                [request finishLoading];
                return;
            }
        }
    }

    // 联网抓取
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:self.resolvedURL];
    [self.resolvedHeaders enumerateKeysAndObjectsUsingBlock:^(NSString *k, NSString *v, BOOL *stop) {
        [req setValue:v forHTTPHeaderField:k];
    }];
    long long start = 0;
    if (dr) {
        start = dr.currentOffset;
        if (dr.requestsAllDataToEndOfResource) {
            [req setValue:[NSString stringWithFormat:@"bytes=%lld-", start] forHTTPHeaderField:@"Range"];
        } else {
            long long end = dr.requestedOffset + dr.requestedLength - 1;
            [req setValue:[NSString stringWithFormat:@"bytes=%lld-%lld", start, end] forHTTPHeaderField:@"Range"];
        }
    } else {
        [req setValue:@"bytes=0-1" forHTTPHeaderField:@"Range"];
    }
    NSURLSessionDataTask *task = [self.session dataTaskWithRequest:req];
    self.taskToRequest[@(task.taskIdentifier)] = request;
    self.taskToWriteOffset[@(task.taskIdentifier)] = @(start);
    [self.requestToTask setObject:task forKey:request];
    [task resume];
}

/// 缓存命中时填 contentInformationRequest
- (BOOL)fillContentInfoFromCache:(AVAssetResourceLoadingContentInformationRequest *)info {
    long long len = 0; NSString *type = nil;
    if ([self.cache contentInfoForKey:self.byteCacheKey length:&len type:&type]) {
        if (type) info.contentType = type;
        if (len > 0) info.contentLength = len;
        info.byteRangeAccessSupported = YES;
        return YES;
    }
    return NO;
}

#pragma mark - NSURLSessionDataDelegate（hop 到 self.queue 保状态串行）

- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)dataTask
didReceiveResponse:(NSURLResponse *)response
 completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
    __block NSURLSessionResponseDisposition disp = NSURLSessionResponseAllow;
    dispatch_sync(self.queue, ^{
        AVAssetResourceLoadingRequest *request = self.taskToRequest[@(dataTask.taskIdentifier)];
        if (MFIsSettled(request)) {
            if (request) [self cleanupRequest:request];
            disp = NSURLSessionResponseCancel;
            return;
        }
        long long expectedStart = [self.taskToWriteOffset[@(dataTask.taskIdentifier)] longLongValue];
        NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]]
            ? ((NSHTTPURLResponse *)response).statusCode : 200;
        long long crStart = -1, crTotal = -1;
        if ([response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSString *cr = ((NSHTTPURLResponse *)response).allHeaderFields[@"Content-Range"];
            if (cr) [self parseContentRange:cr start:&crStart total:&crTotal];
        }
        // 校验：能否服务给 AVPlayer + 能否写缓存（防服务器忽略 Range / 错误页污染缓存）
        BOOL ok = NO, cacheable = NO;
        if (status == 206) {
            ok = (crStart < 0) || (crStart == expectedStart);   // 起点匹配（或解析不出保守放行）
            cacheable = (crStart == expectedStart);
        } else if (status == 200) {
            ok = (expectedStart == 0);   // 服务器忽略 Range 返全量，仅本就从 0 才可用
            cacheable = ok;
        }
        if (!ok) {
            [request finishLoadingWithError:[NSError errorWithDomain:@"fun.upup.musicfree.audio" code:status
                userInfo:@{NSLocalizedDescriptionKey: [NSString stringWithFormat:@"http %ld / range mismatch", (long)status]}]];
            [self cleanupRequest:request];
            disp = NSURLSessionResponseCancel;
            return;
        }
        BOOL canCache = cacheable && [self cacheUsable];
        self.taskToCacheable[@(dataTask.taskIdentifier)] = @(canCache);
        if (request.contentInformationRequest) {
            [self fillContentInfo:request.contentInformationRequest fromResponse:response];
            if (canCache) {
                [self.cache storeContentInfoForKey:self.byteCacheKey
                                            length:request.contentInformationRequest.contentLength
                                              type:request.contentInformationRequest.contentType];
            }
        }
        if (!request.dataRequest) { [request finishLoading]; [self cleanupRequest:request]; disp = NSURLSessionResponseCancel; }
    });
    completionHandler(disp);
}

- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)dataTask
    didReceiveData:(NSData *)data {
    dispatch_async(self.queue, ^{
        AVAssetResourceLoadingRequest *request = self.taskToRequest[@(dataTask.taskIdentifier)];
        if (MFIsSettled(request)) return;
        AVAssetResourceLoadingDataRequest *dr = request.dataRequest;
        if (!dr) return;
        // 缓存写入：真实网络 offset 写整块（bytes 有效，独立于给 AVPlayer 的裁剪）
        if ([self.taskToCacheable[@(dataTask.taskIdentifier)] boolValue] && self.cache) {
            NSNumber *off = self.taskToWriteOffset[@(dataTask.taskIdentifier)];
            if (off) {
                [self.cache storeData:data forKey:self.byteCacheKey atOffset:off.longLongValue];
                self.taskToWriteOffset[@(dataTask.taskIdentifier)] = @(off.longLongValue + (long long)data.length);
            }
        }
        // 喂给 AVPlayer：有限区间裁剪到请求范围内（防服务器返 200 全量/206 超长喂溢出）
        NSData *toRespond = data;
        if (!dr.requestsAllDataToEndOfResource) {
            long long remaining = dr.requestedOffset + dr.requestedLength - dr.currentOffset;
            if (remaining <= 0) toRespond = nil;
            else if ((long long)data.length > remaining) toRespond = [data subdataWithRange:NSMakeRange(0, (NSUInteger)remaining)];
        }
        if (toRespond.length) [dr respondWithData:toRespond];
        // 有限区间满足即完成、取消多余下载
        if (!dr.requestsAllDataToEndOfResource &&
            dr.currentOffset >= dr.requestedOffset + dr.requestedLength) {
            [request finishLoading];
            [self cleanupRequest:request];
        }
    });
}

- (void)URLSession:(NSURLSession *)session
              task:(NSURLSessionTask *)task
didCompleteWithError:(nullable NSError *)error {
    dispatch_async(self.queue, ^{
        AVAssetResourceLoadingRequest *request = self.taskToRequest[@(task.taskIdentifier)];
        if (!request) return;
        [self.taskToRequest removeObjectForKey:@(task.taskIdentifier)];
        [self.requestToTask removeObjectForKey:request];
        [self.taskToWriteOffset removeObjectForKey:@(task.taskIdentifier)];
        [self.taskToCacheable removeObjectForKey:@(task.taskIdentifier)];
        if (MFIsSettled(request)) return;
        if (error) {
            if (error.code == NSURLErrorCancelled) return;  // 主动取消/已满足，忽略
            [request finishLoadingWithError:error];
        } else {
            [request finishLoading];  // all-data 请求下到 EOF
        }
    });
}

#pragma mark - 辅助

/// 解析 "bytes start-end/total"；start/end 必须都是数字且非空才置 outStart（total 可为 * 未知）；否则 -1不缓存
- (void)parseContentRange:(NSString *)cr start:(long long *)outStart total:(long long *)outTotal {
    *outStart = -1; *outTotal = -1;
    NSRange sp = [cr rangeOfString:@" "];
    NSRange dash = [cr rangeOfString:@"-"];
    NSRange slash = [cr rangeOfString:@"/"];
    if (sp.location == NSNotFound || dash.location == NSNotFound || slash.location == NSNotFound ||
        dash.location <= sp.location + 1 || slash.location <= dash.location + 1) return;
    NSString *startStr = [cr substringWithRange:NSMakeRange(sp.location + 1, dash.location - sp.location - 1)];
    NSString *endStr = [cr substringWithRange:NSMakeRange(dash.location + 1, slash.location - dash.location - 1)];
    NSString *totalStr = slash.location + 1 < cr.length ? [cr substringFromIndex:slash.location + 1] : @"";
    if (![self isDigits:startStr] || ![self isDigits:endStr]) return;  // 起止必须都是数字
    *outStart = [startStr longLongValue];
    if ([self isDigits:totalStr] && [totalStr longLongValue] > 0) *outTotal = [totalStr longLongValue];
}

- (BOOL)isDigits:(NSString *)s {
    if (s.length == 0) return NO;
    return [s rangeOfCharacterFromSet:[[NSCharacterSet decimalDigitCharacterSet] invertedSet]].location == NSNotFound;
}

- (void)fillContentInfo:(AVAssetResourceLoadingContentInformationRequest *)info
           fromResponse:(NSURLResponse *)response {
    // contentType：MIME → UTType 标识（iOS14+）
    NSString *mime = response.MIMEType;
    if (mime) {
        UTType *t = [UTType typeWithMIMEType:mime];
        if (t.identifier) info.contentType = t.identifier;
    }
    long long total = response.expectedContentLength;  // 200 时=全长；206 时=剩余段长
    info.byteRangeAccessSupported = NO;
    if ([response isKindOfClass:[NSHTTPURLResponse class]]) {
        NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
        NSString *contentRange = http.allHeaderFields[@"Content-Range"];
        if (contentRange) {
            // "bytes start-end/total" → 取 total 作全长
            NSRange slash = [contentRange rangeOfString:@"/"];
            if (slash.location != NSNotFound) {
                NSString *totalStr = [contentRange substringFromIndex:slash.location + 1];
                long long parsed = [totalStr longLongValue];
                if (parsed > 0) total = parsed;
            }
            info.byteRangeAccessSupported = YES;  // 服务器支持 range
        }
    }
    if (total > 0) info.contentLength = total;
}

- (void)finishRequest:(AVAssetResourceLoadingRequest *)request withResolveError:(nullable NSError *)err {
    if (MFIsSettled(request)) return;
    NSError *e = err ?: [NSError errorWithDomain:@"fun.upup.musicfree.audio"
                                            code:-1
                                        userInfo:@{NSLocalizedDescriptionKey: @"resolve failed"}];
    [request finishLoadingWithError:e];
}

@end
