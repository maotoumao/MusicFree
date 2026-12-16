//
//  NativeAudioEngine.mm
//  MusicFree —— Audio TurboModule 纯桥实现（New Architecture）
//
//  只做 marshalling（codegen struct ↔ MFSlotItem）、转发 MFAudioEngine、把引擎回调 emit 成 JS 事件。
//  codegen 对可空对象参数仍生成引用类型，JS 传 null 时引用指向空地址，须经 MFNullable 取指针判空。
//

#import "NativeAudioEngine.h"
#import "MFAudioEngine.h"

#pragma mark - marshalling 辅助

/// 仅用于 codegen 生成的可空 struct 参数：引用 → 指针；asm 屏障阻止编译器按「引用必非空」把判空折叠掉
template <typename T>
static T *_Nullable MFNullable(T &ref) {
    T *p = &ref;
    asm volatile("" : "+r"(p));
    return p;
}

static NSString *const kErrBadItem = @"E_BAD_ITEM";

/// 缺 platform / id 的畸形项返回 nil（与 Android 一致，由调用方 reject E_BAD_ITEM）
static MFSlotItem *_Nullable MFSlotFromItem(JS::NativeAudioEngine::AudioItem *_Nullable item) {
    if (!item) return nil;
    NSString *platform = item->platform();
    NSString *itemId = item->id_();
    if (![platform isKindOfClass:[NSString class]] || ![itemId isKindOfClass:[NSString class]]) return nil;
    MFSlotItem *s = [MFSlotItem new];
    s.platform = platform;
    s.itemId = itemId;
    std::optional<double> slotId = item->slotId();
    s.slotId = slotId.has_value() ? (int64_t)slotId.value() : -1;
    NSString *cacheKey = item->cacheKey();
    s.cacheKey = cacheKey.length ? cacheKey : [NSString stringWithFormat:@"%@_%@", s.platform, s.itemId];
    s.streamType = item->streamType();
    s.title = item->title();
    s.artist = item->artist();
    s.album = item->album();
    s.artwork = item->artwork();
    std::optional<double> duration = item->duration();
    s.duration = duration.has_value() ? @(duration.value()) : nil;
    return s;
}

/// slot → dict（回带给 JS 的 AudioItem 快照）
static NSDictionary *MFDictFromSlot(MFSlotItem *s) {
    NSMutableDictionary *d = [@{@"platform": s.platform ?: @"", @"id": s.itemId ?: @"",
                                @"slotId": @(s.slotId), @"cacheKey": s.cacheKey ?: @""} mutableCopy];
    if (s.streamType) d[@"streamType"] = s.streamType;
    if (s.title) d[@"title"] = s.title;
    if (s.artist) d[@"artist"] = s.artist;
    if (s.album) d[@"album"] = s.album;
    if (s.artwork) d[@"artwork"] = s.artwork;
    if (s.duration) d[@"duration"] = s.duration;
    return d;
}

@interface NativeAudioEngine () <MFAudioEngineListener>
@end

@implementation NativeAudioEngine

RCT_EXPORT_MODULE()

- (instancetype)init {
    if (self = [super init]) {
        [MFAudioEngine shared].listener = self;
    }
    return self;
}

- (MFAudioEngine *)engine { return [MFAudioEngine shared]; }

#pragma mark - 同步 / 命令

- (NSString *)getEngineVersion { return [[self engine] engineVersion]; }

- (void)setup:(JS::NativeAudioEngine::SetupOptions &)options
      resolve:(RCTPromiseResolveBlock)resolve
       reject:(RCTPromiseRejectBlock)reject {
    [self engine].listener = self;
    double progressMs = options.progressIntervalMs();
    // notification 选项不适用：锁屏 / 控制中心由 MPNowPlayingInfoCenter 统一呈现
    [[self engine] setupCacheEnabled:options.cacheEnabled()
                       maxCacheBytes:(long long)options.maxCacheBytes()
                  progressIntervalMs:(progressMs > 0 ? progressMs : 500)
                       mixWithOthers:options.mixWithOthers()];
    resolve(nil);
}

- (void)ackProgress:(double)deliveryId {
    if (isfinite(deliveryId)) [[self engine] acknowledgeProgressDeliveryId:(NSInteger)deliveryId];
}

- (void)provideSource:(double)requestId source:(JS::NativeAudioEngine::AudioSource &)source {
    JS::NativeAudioEngine::AudioSource *src = MFNullable(source);
    if (!src) {
        [[self engine] provideSourceRequestId:(NSInteger)requestId url:nil headers:@{} cacheByKey:NO];
        return;
    }
    id headers = src->headers();
    std::optional<bool> cacheByKey = src->cacheByKey();
    [[self engine] provideSourceRequestId:(NSInteger)requestId
                                      url:src->url()
                                  headers:[headers isKindOfClass:[NSDictionary class]] ? headers : @{}
                               cacheByKey:cacheByKey.value_or(true)];
}

- (void)setAudio:(JS::NativeAudioEngine::AudioItem &)item
        autoPlay:(BOOL)autoPlay
            next:(JS::NativeAudioEngine::AudioItem &)next
      keepIntent:(BOOL)keepIntent
         resolve:(RCTPromiseResolveBlock)resolve
          reject:(RCTPromiseRejectBlock)reject {
    MFSlotItem *slot = MFSlotFromItem(MFNullable(item));
    if (!slot) { reject(kErrBadItem, @"item requires platform + id", nil); return; }
    JS::NativeAudioEngine::AudioItem *nextItem = MFNullable(next);
    MFSlotItem *nextSlot = MFSlotFromItem(nextItem);
    if (nextItem && !nextSlot) { reject(kErrBadItem, @"next requires platform + id", nil); return; }
    [[self engine] setAudio:slot autoPlay:autoPlay next:nextSlot keepIntent:keepIntent completion:^(BOOL applied) {
        if (applied) resolve(nil);
        else reject(@"E_STOPPED", @"engine is stopped; rebuild skipped", nil);
    }];
}

- (void)setNext:(JS::NativeAudioEngine::AudioItem &)next
        resolve:(RCTPromiseResolveBlock)resolve
         reject:(RCTPromiseRejectBlock)reject {
    JS::NativeAudioEngine::AudioItem *nextItem = MFNullable(next);
    MFSlotItem *nextSlot = MFSlotFromItem(nextItem);
    if (nextItem && !nextSlot) { reject(kErrBadItem, @"next requires platform + id", nil); return; }
    [[self engine] setNext:nextSlot];  // null 显式清空次曲槽
    resolve(nil);
}

- (void)play:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject { [[self engine] play]; resolve(nil); }
- (void)pause:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject { [[self engine] pause]; resolve(nil); }
- (void)stop:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject { [[self engine] stop]; resolve(nil); }
- (void)reset:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject { [[self engine] reset]; resolve(nil); }

- (void)seekTo:(double)seconds resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] seekToSeconds:seconds]; resolve(nil);
}
- (void)setRate:(double)rate resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] setRate:rate]; resolve(nil);
}
- (void)getRate:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] rateWithCompletion:^(double r) { resolve(@(r)); }];
}
- (void)setVolume:(double)volume resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] setVolume:volume]; resolve(nil);
}

- (void)setMixWithOthers:(BOOL)enabled {
    [[self engine] setMixWithOthers:enabled];
}

- (void)getProgress:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] progress:^(double position, double duration, double buffered) {
        resolve(@{@"position": @(position), @"duration": @(duration), @"buffered": @(buffered)});
    }];
}
- (void)getState:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    // getter 走主线程 completion：与先前命令串行排队，保 read-after-write 正确
    // （命令类 Promise 按“已受理” resolve；后续 engine 调用因主线程串行队自然排在其后）
    [[self engine] stateWithCompletion:^(NSString *s) { resolve(s); }];
}
- (void)getPlayWhenReady:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] playWhenReadyWithCompletion:^(BOOL playWhenReady) { resolve(@(playWhenReady)); }];
}

- (void)updateMeta:(JS::NativeAudioEngine::AudioItem &)item
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject {
    [[self engine] updateMetaPlatform:item.platform() itemId:item.id_()
                                title:item.title() artist:item.artist() artwork:item.artwork()];
    resolve(nil);
}

// 通知栏自定义按钮只有 Android 实现（iOS 对应的 MPRemoteCommandCenter like / bookmark 语义不同）；no-op 保持协议完整
- (void)setCustomNotificationButtons:(JS::NativeAudioEngine::CustomNotificationButtons &)buttons {}

#pragma mark - 缓存

- (void)getCacheSize:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] cacheSize:^(long long bytes) { resolve(@(bytes)); }];
}
- (void)clearCache:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [[self engine] clearCache:^{ resolve(nil); }];
}
- (void)removeCache:(JS::NativeAudioEngine::AudioItem &)item
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject {
    MFSlotItem *slot = MFSlotFromItem(MFNullable(item));
    if (!slot) { reject(kErrBadItem, @"item requires platform + id", nil); return; }
    [[self engine] removeCacheKey:slot.cacheKey completion:^{ resolve(nil); }];
}

#pragma mark - 音效（iOS 不提供：建链恒成功、调参 no-op、统计全 0，仅为与 codegen 协议一致）

- (void)fxSetChain:(NSString *)chainJson resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject { resolve(nil); }
- (void)fxSetParam:(NSString *)nodeId param:(NSString *)param value:(double)value {}
- (void)fxGetBuiltins:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject { reject(@"E_FX_UNSUPPORTED", @"audio effects are not supported on iOS", nil); }
- (void)fxGetStats:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    resolve(@{
        @"active": @NO,
        @"sampleRate": @0,
        @"channels": @0,
        @"framesProcessed": @0,
        @"inputPeak": @0,
        @"outputPeak": @0,
        @"inputRms": @0,
        @"outputRms": @0,
    });
}

#pragma mark - MFAudioEngineListener → emit JS 事件

- (void)onStateChange:(NSString *)state {
    [self emitOnStateChange:@{@"state": state}];
}
- (void)onProgressDeliveryId:(NSInteger)deliveryId position:(double)position duration:(double)duration buffered:(double)buffered slotId:(int64_t)slotId {
    [self emitOnProgress:@{@"deliveryId": @(deliveryId), @"position": @(position), @"duration": @(duration), @"buffered": @(buffered), @"slotId": @(slotId)}];
}
- (void)onAudioEnd:(MFSlotItem *)ended promoted:(nullable MFSlotItem *)promoted {
    NSMutableDictionary *d = [@{@"ended": MFDictFromSlot(ended)} mutableCopy];
    if (promoted) d[@"promoted"] = MFDictFromSlot(promoted);
    [self emitOnAudioEnd:d];
}

- (void)onStarted:(MFSlotItem *)item {
    [self emitOnStarted:@{@"item": MFDictFromSlot(item)}];
}
- (void)onErrorItem:(MFSlotItem *)item slot:(NSString *)slot code:(NSString *)code message:(NSString *)message {
    NSMutableDictionary *payload = [@{@"slot": slot, @"code": code, @"message": message} mutableCopy];
    if (item) payload[@"item"] = MFDictFromSlot(item);
    [self emitOnError:payload];
}
- (void)onRemoteCommand:(NSString *)command paused:(NSNumber *)paused permanent:(NSNumber *)permanent {
    NSMutableDictionary *payload = [@{@"command": command} mutableCopy];
    NSMutableDictionary *p = [NSMutableDictionary dictionary];
    if (paused) p[@"paused"] = paused;
    if (permanent) p[@"permanent"] = permanent;
    if (p.count) payload[@"payload"] = p;
    [self emitOnRemote:payload];
}
- (void)onResolveSourceRequestId:(NSInteger)requestId item:(MFSlotItem *)item {
    [self emitOnResolveSource:@{@"requestId": @(requestId), @"item": MFDictFromSlot(item)}];
}

#pragma mark - TurboModule

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
    return std::make_shared<facebook::react::NativeAudioEngineSpecJSI>(params);
}

@end
