//
//  PluginHttpExecutor.mm
//  MusicFree —— 执行插件的网络请求
//
//  状态全在一条串行队列上读写（NSURLSession 的回调也在这条队列），所以没有锁。
//

#import "PluginHttpExecutor.h"

#import "PluginRequestHops.h"
#import "ResponseText.h"

#import <QuartzCore/QuartzCore.h>

#include <set>
#include <unordered_map>
#include <unordered_set>

using namespace musicfree::pluginrt;

namespace {

/// 从提交算起最多占用这么久，包括响应送出后等确认的时间
constexpr double kHardLimitMs = 120'000;
/// 在途响应的额度：基础额度人人先拿一份，读满后再拿一份大的（也是单个响应的上限）
constexpr size_t kSmallBytes = 1 << 20;
constexpr size_t kLargeBytes = 32 << 20;
/// 排队：总共 64 个、每主机 5 个
constexpr NSUInteger kMaxRequests = 64;
constexpr NSUInteger kMaxPerHost = 5;

template <typename T>
T *cast(id value) {
    return [value isKindOfClass:[T class]] ? (T *)value : nil;
}

/// 系统把多条 Set-Cookie 用逗号连成一串；Expires 里的逗号后面不会是「名字=」
NSArray<NSString *> *splitSetCookie(NSString *joined) {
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

} // namespace

@interface PluginRequestTask : NSObject {
@public
    int rt;
    Instance from;
    NSNumber *rid;
    PluginRequestHops *hops;
    double timeoutMs;
    size_t limit;
    BOOL isText;
    BOOL isHead;
    CFTimeInterval submittedAt;
    /// 每次改期限加一，旧的定时回调据此作废
    NSUInteger deadline;

    NSURLSessionDataTask *task;
    NSHTTPURLResponse *response;
    BytesPtr body;
    /// 下一跳的主机，排队时反复比对，先算好
    NSString *nextHost;
    /// 正占着这个主机的一个并发名额
    NSString *host;
    BOOL begun;
    BOOL redirecting;
    BOOL finished;
    BOOL wantsLarge;
    /// 等额度时先不答复系统，任务就停在响应头这一步
    void (^answer)(NSURLSessionResponseDisposition);
    BOOL holdsSmall;
    BOOL holdsLarge;
    /// 已给过回应，或插件已不要了
    BOOL settled;
    BOOL released;
}
@end

@implementation PluginRequestTask
@end

namespace {

struct Quota {
    int left;
    NSMutableArray<PluginRequestTask *> *waiters = [NSMutableArray array];

    /// 没有余量时排队，返回 NO
    BOOL acquire(PluginRequestTask *task) {
        if (left > 0) {
            left--;
            return YES;
        }
        [waiters addObject:task];
        return NO;
    }
    /// 还一份；有人在等就直接转给他，返回这个人
    PluginRequestTask *release() {
        PluginRequestTask *next = waiters.firstObject;
        if (next)
            [waiters removeObjectAtIndex:0];
        else
            left++;
        return next;
    }
};

} // namespace

@implementation PluginHttpExecutor {
    dispatch_queue_t _queue;
    NSURLSession *_session;
    DeliverToRuntime _deliver;
    std::set<std::tuple<int, int, int>> _grants;
    NSMutableDictionary<NSString *, PluginRequestTask *> *_tasks;
    /// 系统任务编号 → 请求
    NSMutableDictionary<NSNumber *, PluginRequestTask *> *_running;
    NSMutableArray<PluginRequestTask *> *_waiting;
    NSCountedSet<NSString *> *_hosts;
    Quota _small;
    Quota _large;
}

- (instancetype)initWithDeliver:(DeliverToRuntime)deliver {
    if (!(self = [super init])) return nil;
    _deliver = std::move(deliver);
    _queue = dispatch_queue_create("mf.plugin-http", DISPATCH_QUEUE_SERIAL_WITH_AUTORELEASE_POOL);
    _tasks = [NSMutableDictionary dictionary];
    _running = [NSMutableDictionary dictionary];
    _waiting = [NSMutableArray array];
    _hosts = [NSCountedSet set];
    _small = {.left = 64};
    _large = {.left = 6};

    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.URLCache = nil;
    config.HTTPCookieStorage = nil;
    config.HTTPShouldSetCookies = NO;
    config.URLCredentialStorage = nil;
    config.HTTPMaximumConnectionsPerHost = kMaxPerHost;
    // 时限自己管：从真正开始执行算起，覆盖整条重定向链
    config.timeoutIntervalForRequest = kHardLimitMs / 1000 * 2;
    NSOperationQueue *delegateQueue = [NSOperationQueue new];
    delegateQueue.maxConcurrentOperationCount = 1;
    delegateQueue.underlyingQueue = _queue;
    _session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:delegateQueue];
    return self;
}

- (void)invalidate {
    dispatch_async(_queue, ^{
        self->_deliver = nullptr;
        self->_grants.clear();
        [self dropWhere:^BOOL(PluginRequestTask *) {
            return YES;
        }];
        [self->_session invalidateAndCancel];
    });
}

- (void)grantRuntime:(int)rt instance:(Instance)instance pluginId:(NSString *)pluginId {
    dispatch_async(_queue, ^{
        self->_grants.emplace(rt, instance.pid, instance.igen);
    });
}

- (void)revokeRuntime:(int)rt instance:(Instance)instance {
    dispatch_async(_queue, ^{
        self->_grants.erase({rt, instance.pid, instance.igen});
        [self dropWhere:^BOOL(PluginRequestTask *task) {
            return task->rt == rt && task->from.pid == instance.pid && task->from.igen == instance.igen;
        }];
    });
}

- (void)revokeRuntime:(int)rt {
    dispatch_async(_queue, ^{
        std::erase_if(self->_grants, [&](auto &grant) { return std::get<0>(grant) == rt; });
        [self dropWhere:^BOOL(PluginRequestTask *task) {
            return task->rt == rt;
        }];
    });
}

- (void)handleRuntime:(int)rt from:(Instance)from message:(NSDictionary *)message body:(const BytesPtr &)body {
    NSString *type = cast<NSString>(message[@"t"]);
    NSNumber *rid = cast<NSNumber>(message[@"rid"]);
    if (!rid) return;
    NSString *key = [NSString stringWithFormat:@"%d/%@", rt, rid];
    if ([type isEqualToString:@"request"]) {
        NSData *data = body ? [NSData dataWithBytes:body->data() length:body->size()]
                            : [cast<NSString>(message[@"body"]) dataUsingEncoding:NSUTF8StringEncoding];
        CFTimeInterval submittedAt = CACurrentMediaTime();
        dispatch_async(_queue, ^{
            if (!self->_grants.contains({rt, from.pid, from.igen}) || self->_tasks[key]) return;
            PluginRequestTask *task = [PluginRequestTask new];
            task->rt = rt;
            task->from = from;
            task->rid = rid;
            task->submittedAt = submittedAt;
            self->_tasks[key] = task;
            [self start:task message:message body:data];
        });
    } else if ([type isEqualToString:@"abort"]) {
        dispatch_async(_queue, ^{
            PluginRequestTask *task = self->_tasks[key];
            if (task && !task->settled) [self drop:task];
        });
    } else if ([type isEqualToString:@"responseAck"]) {
        // 插件侧已取走响应，占的额度可以还了；还没送出响应的确认不算数
        dispatch_async(_queue, ^{
            PluginRequestTask *task = self->_tasks[key];
            if (task && task->settled) [self release:task];
        });
    }
}

#pragma mark - 以下都在 _queue 上

- (void)start:(PluginRequestTask *)task message:(NSDictionary *)message body:(NSData *)body {
    NSNumber *maxLength = cast<NSNumber>(message[@"maxContentLength"]);
    NSString *method = cast<NSString>(message[@"method"]) ?: @"GET";
    task->timeoutMs = cast<NSNumber>(message[@"timeout"]).doubleValue;
    task->limit = maxLength ? (size_t)MIN(MAX(maxLength.doubleValue, 0), (double)kLargeBytes) : kLargeBytes;
    task->isText = [cast<NSString>(message[@"responseType"]) isEqualToString:@"text"];
    task->isHead = [method isEqualToString:@"HEAD"];
    [self expire:task after:[self hardLimitLeft:task]];
    task->hops = [[PluginRequestHops alloc] initWithURL:cast<NSString>(message[@"url"]) ?: @""
                                                 method:method
                                                headers:cast<NSDictionary>(message[@"headers"]) ?: @{}
                                                   body:body
                                           maxRedirects:cast<NSNumber>(message[@"maxRedirects"])];
    if (!task->hops) return [self fail:task cause:@"unsupported URL or method"];
    [self enqueue:task];
}

- (void)enqueue:(PluginRequestTask *)task {
    task->nextHost = task->hops.current.URL.host.lowercaseString;
    [_waiting addObject:task];
    [self promote];
}

/// 先来先走；排不上的不挡后面别的主机
- (void)promote {
    for (PluginRequestTask *task in _waiting.copy) {
        if (_running.count >= kMaxRequests) return;
        NSString *host = task->nextHost;
        if ([_hosts countForObject:host] >= kMaxPerHost) continue;
        [_waiting removeObject:task];
        [_hosts addObject:host];
        task->host = host;
        [self run:task];
    }
}

- (void)run:(PluginRequestTask *)task {
    // 轮到执行时才开始算插件自己的时限，同主机排队的时间不算；总的不超过硬顶
    if (!task->begun) {
        task->begun = YES;
        if (task->timeoutMs > 0 && task->timeoutMs < [self hardLimitLeft:task])
            [self expire:task after:task->timeoutMs];
    }
    task->response = nil;
    task->redirecting = NO;
    task->finished = NO;
    task->body = std::make_shared<Bytes>();
    task->task = [_session dataTaskWithRequest:task->hops.current];
    _running[@(task->task.taskIdentifier)] = task;
    [task->task resume];
}

/// 这一跳结束，让出并发名额
- (void)leave:(PluginRequestTask *)task {
    if (!task->host) return;
    [_running removeObjectForKey:@(task->task.taskIdentifier)];
    [_hosts removeObject:task->host];
    task->host = nil;
    [self promote];
}

- (double)hardLimitLeft:(PluginRequestTask *)task {
    return kHardLimitMs - (CACurrentMediaTime() - task->submittedAt) * 1000;
}

- (void)expire:(PluginRequestTask *)task after:(double)ms {
    if (task->released) return;
    NSUInteger current = ++task->deadline;
    __weak PluginRequestTask *weakTask = task;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(ms * NSEC_PER_MSEC)), _queue, ^{
        PluginRequestTask *task = weakTask;
        if (!task || task->released || task->deadline != current) return;
        // 响应已经送出的只收回额度，不再报错
        [self fail:task cause:@"timeout"];
        [self release:task];
    });
}

- (void)release:(PluginRequestTask *)task {
    if (task->released) return;
    task->released = YES;
    [_tasks removeObjectForKey:[NSString stringWithFormat:@"%d/%@", task->rt, task->rid]];
    [_waiting removeObject:task];
    [_small.waiters removeObject:task];
    [_large.waiters removeObject:task];
    if (task->answer) task->answer(NSURLSessionResponseCancel);
    task->answer = nil;
    [task->task cancel];
    task->body = nullptr;
    [self leave:task];
    if (task->holdsSmall) [self holdSmall:_small.release()];
    if (task->holdsLarge) [self holdLarge:_large.release()];
}

- (void)holdSmall:(PluginRequestTask *)task {
    if (!task) return;
    task->holdsSmall = YES;
    // 已知会超过基础额度的先拿到大额度再开始收：收到一半再停，已到的数据拦不住
    if (!task->isHead && task->response.expectedContentLength > (long long)kSmallBytes) {
        task->wantsLarge = YES;
        if (!_large.acquire(task)) return;
        task->holdsLarge = YES;
    }
    [self proceed:task];
}

- (void)proceed:(PluginRequestTask *)task {
    task->answer(NSURLSessionResponseAllow);
    task->answer = nil;
}

- (void)holdLarge:(PluginRequestTask *)task {
    if (!task) return;
    task->holdsLarge = YES;
    if (task->answer)
        [self proceed:task];
    else if (task->finished)
        [self deliver:task];
    else
        [task->task resume];
}

- (void)dropWhere:(BOOL (^)(PluginRequestTask *))matches {
    NSMutableArray<PluginRequestTask *> *dropped = [NSMutableArray array];
    for (PluginRequestTask *task in _tasks.allValues)
        if (matches(task)) [dropped addObject:task];
    // 先全部撤下来，不然取消前一个让出的名额和额度会被它们用掉
    [_waiting removeObjectsInArray:dropped];
    [_small.waiters removeObjectsInArray:dropped];
    [_large.waiters removeObjectsInArray:dropped];
    for (PluginRequestTask *task in dropped) [self drop:task];
}

/// 取消，或实例没了：不管到哪一步都收回，不再回应
- (void)drop:(PluginRequestTask *)task {
    task->settled = YES;
    [self release:task];
}

- (void)fail:(PluginRequestTask *)task cause:(NSString *)cause {
    [self fail:task code:@"ERR_NETWORK" message:@"Network Error" cause:cause];
}

- (void)fail:(PluginRequestTask *)task code:(NSString *)code message:(NSString *)message cause:(NSString *)cause {
    if (task->settled) return;
    task->settled = YES;
    [self release:task];
    [self post:task type:@"requestError" fields:@{@"code" : code, @"message" : message, @"cause" : cause} body:nullptr];
}

- (void)failTooLarge:(PluginRequestTask *)task {
    NSString *message = [NSString stringWithFormat:@"maxContentLength size of %zu exceeded", task->limit];
    [self fail:task code:@"ERR_BAD_RESPONSE" message:message cause:message];
}

- (void)deliver:(PluginRequestTask *)task {
    if (task->settled) return;
    task->settled = YES;
    // 之后只等插件侧确认，插件自己的时限不再适用
    [self expire:task after:[self hardLimitLeft:task]];
    NSHTTPURLResponse *response = task->response;
    NSMutableDictionary *headers = [NSMutableDictionary dictionary];
    NSString *encoding = [response valueForHTTPHeaderField:@"Content-Encoding"];
    [response.allHeaderFields enumerateKeysAndObjectsUsingBlock:^(NSString *name, NSString *value, BOOL *) {
        NSString *key = name.lowercaseString;
        // 系统已经解压，这两个头就不对了
        if (encoding && !task->isHead && ([key isEqualToString:@"content-encoding"] || [key isEqualToString:@"content-length"])) return;
        NSString *text = headerText(value);
        headers[key] = [key isEqualToString:@"set-cookie"] ? splitSetCookie(text) : text;
    }];
    BytesPtr body = std::move(task->body);
    if (task->isText) body = decodeAsUtf8(std::move(body), headers[@"content-type"]);
    [self post:task
          type:@"response"
        fields:@{
            @"status" : @(response.statusCode),
            // 系统不给原文
            @"statusText" : @"",
            @"headers" : headers,
            @"finalUrl" : task->hops.current.URL.absoluteString,
        }
          body:std::move(body)];
}

- (void)post:(PluginRequestTask *)task type:(NSString *)type fields:(NSDictionary *)fields body:(BytesPtr)body {
    if (!_deliver) return;
    NSMutableDictionary *message = [fields mutableCopy];
    [message addEntriesFromDictionary:@{
        @"t" : type,
        @"pid" : @(task->from.pid),
        @"igen" : @(task->from.igen),
        @"rid" : task->rid,
    }];
    NSData *json = [NSJSONSerialization dataWithJSONObject:message options:0 error:nil];
    _deliver(task->rt,
             {.to = task->from,
              .json = std::string(static_cast<const char *>(json.bytes), json.length),
              .body = std::move(body),
              .isText = task->isText == YES});
}

#pragma mark - NSURLSessionDataDelegate

/// 重定向自己跟：3xx 当普通响应收下
- (void)URLSession:(NSURLSession *)session
                          task:(NSURLSessionTask *)sessionTask
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
                    newRequest:(NSURLRequest *)request
             completionHandler:(void (^)(NSURLRequest *))completionHandler {
    completionHandler(nil);
}

- (void)URLSession:(NSURLSession *)session
              dataTask:(NSURLSessionDataTask *)dataTask
    didReceiveResponse:(NSURLResponse *)response
     completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
    PluginRequestTask *task = _running[@(dataTask.taskIdentifier)];
    NSHTTPURLResponse *http = cast<NSHTTPURLResponse>(response);
    if (!task || !http) return completionHandler(NSURLSessionResponseCancel);
    // multipart/x-mixed-replace 每一段都会再来一次：只认第一次，不能重复占额度
    if (task->response) return completionHandler(NSURLSessionResponseAllow);
    task->response = http;
    switch ([task->hops advance:http]) {
        case PluginHopTooMany:
            completionHandler(NSURLSessionResponseCancel);
            return [self fail:task
                         code:@"ERR_FR_TOO_MANY_REDIRECTS"
                      message:@"Maximum number of redirects exceeded"
                        cause:@"too many redirects"];
        case PluginHopFollow:
            // 内容读完丢掉，连接才能复用
            task->redirecting = YES;
            return completionHandler(NSURLSessionResponseAllow);
        case PluginHopDeliver:
            break;
    }
    if (!task->isHead && http.expectedContentLength > (long long)task->limit) {
        completionHandler(NSURLSessionResponseCancel);
        return [self failTooLarge:task];
    }
    task->answer = completionHandler;
    if (_small.acquire(task)) [self holdSmall:task];
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)dataTask didReceiveData:(NSData *)data {
    PluginRequestTask *task = _running[@(dataTask.taskIdentifier)];
    if (!task || task->redirecting) return;
    auto &body = *task->body;
    if (body.size() + data.length > task->limit) return [self failTooLarge:task];
    [data enumerateByteRangesUsingBlock:^(const void *bytes, NSRange range, BOOL *) {
        auto start = static_cast<const uint8_t *>(bytes);
        body.insert(body.end(), start, start + range.length);
    }];
    if (body.size() > kSmallBytes && !task->wantsLarge) {
        task->wantsLarge = YES;
        if (_large.acquire(task))
            task->holdsLarge = YES;
        else
            [dataTask suspend];
    }
}

- (void)URLSession:(NSURLSession *)session
                    task:(NSURLSessionTask *)sessionTask
    didCompleteWithError:(NSError *)error {
    PluginRequestTask *task = _running[@(sessionTask.taskIdentifier)];
    if (!task) return;
    [self leave:task];
    if (task->redirecting) return [self enqueue:task];
    if (error)
        return [self fail:task
                    cause:[NSString stringWithFormat:@"%@ (%@ %ld)", error.localizedDescription, error.domain, (long)error.code]];
    task->finished = YES;
    // 还在等大额度的，拿到再送
    if (!task->wantsLarge || task->holdsLarge) [self deliver:task];
}

@end
