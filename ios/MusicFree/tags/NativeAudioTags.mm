//
//  NativeAudioTags.mm
//  MusicFree —— 音频 tag 读写 TurboModule 实现（New Architecture）
//
//  与 Android AudioTagStore 同语义：
//  - 写：同目录 staging 副本 → 改 → 回读校验 → fsync → 原子 rename，目标文件只在 rename 时改变
//  - 按规范化路径分条纹锁串行同一文件的读写；批量读并行 fan-out，逐项独立结果；全部 IO 受信号量限并发
//  - status 0–5 透传 TagEngine 错误码，100+ 为本层错误（与 AudioTagStore.TagStatus 同值）；
//    打开文件时的 EACCES / EPERM 报 Permission，staging 复制 / rename 失败与 Android 一样报 Io
//

#import "NativeAudioTags.h"

#include <TagLibEngine/TagEngine.h>

#include <copyfile.h>
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <map>
#include <string>
#include <vector>

namespace tags = musicfree::tags;

namespace {

constexpr int kStatusOk = 0;
constexpr int kStatusFieldsRejected = 3;
constexpr int kStatusIo = 4;
constexpr int kStatusInvalidArg = 5;
constexpr int kStatusNotFound = 100;
constexpr int kStatusPermission = 101;

constexpr long long kMaxCoverBytes = 30LL * 1024 * 1024;
constexpr NSUInteger kLockStripes = 32;

int statusFromErrno(int err) {
    switch (err) {
        case ENOENT:
        case ENOTDIR:
            return kStatusNotFound;
        case EACCES:
        case EPERM:
            return kStatusPermission;
        default:
            return kStatusIo;
    }
}

/// 打开普通文件；失败时返回 -1 并经 outStatus 给出状态
int openRegularFile(NSString *path, int flags, int *outStatus) {
    struct stat st;
    if (stat(path.fileSystemRepresentation, &st) != 0) {
        *outStatus = statusFromErrno(errno);
        return -1;
    }
    if (!S_ISREG(st.st_mode)) {
        *outStatus = kStatusNotFound;
        return -1;
    }
    int fd = open(path.fileSystemRepresentation, flags | O_CLOEXEC);
    if (fd < 0) {
        *outStatus = statusFromErrno(errno);
        return -1;
    }
    *outStatus = kStatusOk;
    return fd;
}

NSString *stringFromUtf8(const std::string &s) {
    return [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding] ?: @"";
}

std::string utf8FromString(NSString *s) {
    const char *c = s.UTF8String;
    return c ? std::string(c) : std::string();
}

NSDictionary *snapshotDict(int status, const tags::TagSnapshot *snap) {
    NSMutableDictionary<NSString *, NSArray<NSString *> *> *fields = [NSMutableDictionary dictionary];
    if (snap) {
        for (const auto &entry : snap->fields) {
            NSMutableArray<NSString *> *values = [NSMutableArray arrayWithCapacity:entry.second.size()];
            for (const auto &v : entry.second) {
                [values addObject:stringFromUtf8(v)];
            }
            fields[stringFromUtf8(entry.first)] = values;
        }
    }
    return @{
        @"status" : @(status),
        @"fields" : fields,
        @"durationMs" : @(snap ? (double)snap->audio.durationMs : 0),
        @"bitrateKbps" : @(snap ? (double)snap->audio.bitrateKbps : 0),
        @"sampleRateHz" : @(snap ? (double)snap->audio.sampleRateHz : 0),
        @"channels" : @(snap ? snap->audio.channels : 0),
        @"hasCoverArt" : @(snap ? snap->hasCoverArt : false),
    };
}

NSDictionary *coverResultDict(int status, NSString *path, NSString *mime, NSUInteger byteCount) {
    return @{@"status" : @(status), @"path" : path, @"mime" : mime, @"byteCount" : @(byteCount)};
}

/// 绝对路径 / file:// → 路径；其余 scheme 返回 nil
NSString *_Nullable pathFromLocation(NSString *location) {
    if ([location hasPrefix:@"/"]) {
        return location;
    }
    if ([location hasPrefix:@"file://"]) {
        NSString *rest = [location substringFromIndex:@"file://".length];
        NSString *decoded = rest.stringByRemovingPercentEncoding ?: rest;
        return [decoded hasPrefix:@"/"] ? decoded : nil;
    }
    return nil;
}

NSString *stringFromFsPath(const char *path) {
    return [NSFileManager.defaultManager stringWithFileSystemRepresentation:path length:strlen(path)];
}

/// fileLocation → 解析掉符号链接的真实路径；每次操作只解析这一次，分桶加锁与全部 I/O 都用同一结果，
/// 避免等锁期间链接改指导致「持 A 的锁写 B」。失败时经 outStatus 给出状态
NSString *_Nullable resolveLocation(NSString *location, int *outStatus) {
    NSString *path = pathFromLocation(location);
    if (!path) {
        *outStatus = kStatusInvalidArg;
        return nil;
    }
    char resolved[PATH_MAX];
    if (!realpath(path.fileSystemRepresentation, resolved)) {
        *outStatus = statusFromErrno(errno);
        return nil;
    }
    *outStatus = kStatusOk;
    return stringFromFsPath(resolved);
}

/// 目标文件可能尚不存在：存在则解析其本身，否则解析父目录再拼文件名
NSString *resolveDestination(NSString *path) {
    char resolved[PATH_MAX];
    if (realpath(path.fileSystemRepresentation, resolved)) return stringFromFsPath(resolved);
    NSString *parent = path.stringByDeletingLastPathComponent;
    if (realpath(parent.fileSystemRepresentation, resolved)) {
        return [stringFromFsPath(resolved) stringByAppendingPathComponent:path.lastPathComponent];
    }
    return path.stringByStandardizingPath;
}

NSString *_Nullable detectImageMime(NSData *data) {
    const uint8_t *b = (const uint8_t *)data.bytes;
    NSUInteger n = data.length;
    if (n >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF) return @"image/jpeg";
    if (n >= 8 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) return @"image/png";
    if (n >= 12 && b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 && b[8] == 0x57 && b[9] == 0x45 &&
        b[10] == 0x42 && b[11] == 0x50) {
        return @"image/webp";
    }
    if (n >= 6 && b[0] == 0x47 && b[1] == 0x49 && b[2] == 0x46) return @"image/gif";
    return nil;
}

NSString *siblingTempPath(NSString *target, NSString *tag) {
    NSString *name = [NSString stringWithFormat:@".%@.%@.%llu.tmp", target.lastPathComponent, tag,
                                                clock_gettime_nsec_np(CLOCK_UPTIME_RAW)];
    return [target.stringByDeletingLastPathComponent stringByAppendingPathComponent:name];
}

/// 打开失败之外的文件系统错误（复制 / rename）与 Android 一致归 Io；仅「不存在」单列
int statusForFsFailure(int err) {
    return (err == ENOENT || err == ENOTDIR) ? kStatusNotFound : kStatusIo;
}

bool fsyncPath(NSString *path) {
    int fd = open(path.fileSystemRepresentation, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    bool ok = fsync(fd) == 0;
    close(fd);
    return ok;
}

struct ResolvedPatch {
    std::map<std::string, std::vector<std::string>> setFields;
    std::vector<std::string> removeFields;
    tags::CoverOp coverOp = tags::CoverOp::Unchanged;
    NSString *coverPath = nil;
};

}  // namespace

@implementation NativeAudioTags {
    dispatch_queue_t _queue;
    dispatch_semaphore_t _ioSlots;
    NSArray<NSLock *> *_stripes;
}

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

- (instancetype)init {
    if (self = [super init]) {
        _queue = dispatch_queue_create("fun.upup.musicfree.audiotags", DISPATCH_QUEUE_CONCURRENT);
        // 与 Android readConcurrency 同口径：核数夹在 [3, 6]
        NSUInteger cores = NSProcessInfo.processInfo.activeProcessorCount;
        _ioSlots = dispatch_semaphore_create((long)MIN(MAX(cores, (NSUInteger)3), (NSUInteger)6));
        NSMutableArray<NSLock *> *stripes = [NSMutableArray arrayWithCapacity:kLockStripes];
        for (NSUInteger i = 0; i < kLockStripes; i++) {
            [stripes addObject:[NSLock new]];
        }
        _stripes = stripes;
    }
    return self;
}

#pragma mark - 编排

- (void)dispatch:(id (^)(void))block resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    dispatch_async(_queue, ^{
        id result = nil;
        @try {
            result = block();
        } @catch (NSException *e) {
            reject(@"E_TAG", e.reason, nil);
            return;
        }
        resolve(result);
    });
}

/// 占一个 IO 名额并持有该文件的条纹锁执行；path 须为 resolveLocation 的结果；调用方不得嵌套调用
- (id)withLockFor:(NSString *)path run:(id (^)(void))block {
    NSLock *lock = _stripes[path.hash % kLockStripes];
    dispatch_semaphore_wait(_ioSlots, DISPATCH_TIME_FOREVER);
    [lock lock];
    @try {
        @autoreleasepool {
            return block();
        }
    } @finally {
        [lock unlock];
        dispatch_semaphore_signal(_ioSlots);
    }
}

#pragma mark - 读

- (NSDictionary *)readPath:(NSString *)path {
    int status = kStatusOk;
    int fd = openRegularFile(path, O_RDONLY, &status);
    if (fd < 0) return snapshotDict(status, nullptr);
    try {
        tags::ReadResult r = tags::readTags(fd);
        return snapshotDict((int)r.err, r.err == tags::ErrorCode::Ok ? &r.snapshot : nullptr);
    } catch (...) {
        return snapshotDict(kStatusIo, nullptr);
    }
}

- (NSDictionary *)readLocation:(NSString *)location {
    int status = kStatusOk;
    NSString *path = resolveLocation(location, &status);
    if (!path) return snapshotDict(status, nullptr);
    return [self withLockFor:path run:^id { return [self readPath:path]; }];
}

- (void)readTags:(NSString *)fileLocation resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    [self dispatch:^id { return [self readLocation:fileLocation]; } resolve:resolve reject:reject];
}

- (void)readTagsBatch:(NSArray *)fileLocations resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
    NSArray *locations = [fileLocations copy];
    [self dispatch:^id {
        NSUInteger count = locations.count;
        NSMutableArray *slots = [NSMutableArray arrayWithCapacity:count];
        for (NSUInteger i = 0; i < count; i++) {
            [slots addObject:[NSNull null]];
        }
        dispatch_apply(count, DISPATCH_APPLY_AUTO, ^(size_t i) {
            @autoreleasepool {
                id loc = locations[i];
                NSDictionary *snap = [loc isKindOfClass:[NSString class]] ? [self readLocation:loc]
                                                                          : snapshotDict(kStatusInvalidArg, nullptr);
                @synchronized(slots) {
                    slots[i] = snap;
                }
            }
        });
        return slots;
    } resolve:resolve reject:reject];
}

#pragma mark - 写

- (void)writeTags:(NSString *)fileLocation
            patch:(JS::NativeAudioTags::AudioTagPatch &)patch
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject {
    // struct 只在本调用栈内有效：先解组成值类型再切线程；解组失败按带内 INVALID_ARG
    ResolvedPatch parsed;
    bool valid = [self parsePatch:patch into:&parsed];
    [self dispatch:^id {
        if (!valid) return snapshotDict(kStatusInvalidArg, nullptr);
        int status = kStatusOk;
        NSString *path = resolveLocation(fileLocation, &status);
        if (!path) return snapshotDict(status, nullptr);
        return [self withLockFor:path run:^id { return [self writePath:path patch:parsed]; }];
    } resolve:resolve reject:reject];
}

- (bool)parsePatch:(JS::NativeAudioTags::AudioTagPatch &)patch into:(ResolvedPatch *)out {
    @try {
        id setFields = patch.setFields();
        if (setFields && ![setFields isKindOfClass:[NSDictionary class]]) return false;
        for (id key in (NSDictionary *)setFields) {
            id values = ((NSDictionary *)setFields)[key];
            if (![key isKindOfClass:[NSString class]] || ![values isKindOfClass:[NSArray class]]) return false;
            std::vector<std::string> list;
            for (id v in (NSArray *)values) {
                if (![v isKindOfClass:[NSString class]]) return false;
                list.push_back(utf8FromString(v));
            }
            out->setFields[utf8FromString(key)] = std::move(list);
        }
        auto removeFields = patch.removeFields();
        for (size_t i = 0; i < removeFields.size(); i++) {
            out->removeFields.push_back(utf8FromString(removeFields[i]));
        }
        auto cover = patch.cover();
        NSString *op = cover.op();
        if (op.length == 0 || [op isEqualToString:@"unchanged"]) {
            out->coverOp = tags::CoverOp::Unchanged;
        } else if ([op isEqualToString:@"remove"]) {
            out->coverOp = tags::CoverOp::Remove;
        } else if ([op isEqualToString:@"replace"]) {
            NSString *imagePath = cover.imagePath();
            if (imagePath.length == 0) return false;
            out->coverOp = tags::CoverOp::Replace;
            out->coverPath = [imagePath copy];
        } else {
            return false;
        }
        return true;
    } @catch (NSException *) {
        return false;
    }
}

- (NSDictionary *)writePath:(NSString *)target patch:(const ResolvedPatch &)patch {
    if (patch.setFields.empty() && patch.removeFields.empty() && patch.coverOp == tags::CoverOp::Unchanged) {
        return [self readPath:target];  // 空补丁：不重写文件，仅回读
    }

    NSData *coverData = nil;
    NSString *coverMime = nil;
    if (patch.coverOp == tags::CoverOp::Replace) {
        struct stat st;
        if (stat(patch.coverPath.fileSystemRepresentation, &st) != 0) {
            int status = statusFromErrno(errno);
            return snapshotDict(status == kStatusNotFound ? kStatusInvalidArg : status, nullptr);
        }
        if (!S_ISREG(st.st_mode) || st.st_size <= 0 || st.st_size > kMaxCoverBytes) {
            return snapshotDict(kStatusInvalidArg, nullptr);
        }
        NSError *error = nil;
        coverData = [NSData dataWithContentsOfFile:patch.coverPath options:0 error:&error];
        if (!coverData) {
            return snapshotDict(error.code == NSFileReadNoPermissionError ? kStatusPermission : kStatusIo, nullptr);
        }
        coverMime = detectImageMime(coverData);
        if (!coverMime) return snapshotDict(kStatusInvalidArg, nullptr);
    }

    // target 已是解析后的真实路径：写的是链接指向的文件，链接本身保留
    struct stat st;
    if (stat(target.fileSystemRepresentation, &st) != 0) return snapshotDict(statusFromErrno(errno), nullptr);
    if (!S_ISREG(st.st_mode)) return snapshotDict(kStatusNotFound, nullptr);

    NSString *staging = siblingTempPath(target, @"tag");
    @try {
        // 带上扩展属性；权限位写完后再还原（原文件只读时 staging 仍要可写）。不复制 BSD flags / ACL，免得把不可变等标志带进 staging
        if (copyfile(target.fileSystemRepresentation, staging.fileSystemRepresentation, nullptr,
                     COPYFILE_DATA | COPYFILE_XATTR) != 0) {
            return snapshotDict(statusForFsFailure(errno), nullptr);
        }
        int status = kStatusOk;
        int fd = openRegularFile(staging, O_RDWR, &status);
        if (fd < 0) return snapshotDict(status, nullptr);
        try {
            status = (int)tags::writeTags(fd, patch.setFields, patch.removeFields, patch.coverOp,
                                          (const uint8_t *)coverData.bytes, coverData.length,
                                          coverMime ? coverMime.UTF8String : nullptr);
        } catch (...) {
            return snapshotDict(kStatusIo, nullptr);
        }
        if (status != kStatusOk && status != kStatusFieldsRejected) {
            return snapshotDict(status, nullptr);
        }
        // 校验即取快照：staging 能解析成功，rename 后它就是提交后的内容
        NSDictionary *committed = [self readPath:staging];
        if ([committed[@"status"] intValue] != kStatusOk) return snapshotDict(kStatusIo, nullptr);
        if (chmod(staging.fileSystemRepresentation, st.st_mode & 07777) != 0) return snapshotDict(kStatusIo, nullptr);
        if (!fsyncPath(staging)) return snapshotDict(kStatusIo, nullptr);
        if (rename(staging.fileSystemRepresentation, target.fileSystemRepresentation) != 0) {
            return snapshotDict(statusForFsFailure(errno), nullptr);
        }
        fsyncPath(target.stringByDeletingLastPathComponent);  // 目录 fsync 失败不致命
        NSMutableDictionary *result = [committed mutableCopy];
        result[@"status"] = @(status);
        return result;
    } @finally {
        unlink(staging.fileSystemRepresentation);
    }
}

#pragma mark - 封面

- (void)extractPrimaryCover:(NSString *)fileLocation
                   destPath:(NSString *)destPath
                    resolve:(RCTPromiseResolveBlock)resolve
                     reject:(RCTPromiseRejectBlock)reject {
    [self dispatch:^id {
        if (destPath.length == 0) return coverResultDict(kStatusInvalidArg, @"", @"", 0);
        int status = kStatusOk;
        NSString *path = resolveLocation(fileLocation, &status);
        if (!path) return coverResultDict(status, @"", @"", 0);
        return [self withLockFor:path run:^id { return [self extractCoverAt:path to:destPath]; }];
    } resolve:resolve reject:reject];
}

- (NSDictionary *)extractCoverAt:(NSString *)path to:(NSString *)destPath {
    // dest 与源是同一个文件时会用封面字节覆盖音频，拒绝
    if ([path isEqualToString:resolveDestination(destPath)]) {
        return coverResultDict(kStatusInvalidArg, @"", @"", 0);
    }
    int status = kStatusOk;
    int fd = openRegularFile(path, O_RDONLY, &status);
    if (fd < 0) return coverResultDict(status, @"", @"", 0);

    tags::CoverResult cover;
    try {
        cover = tags::readPrimaryCover(fd);
    } catch (...) {
        return coverResultDict(kStatusIo, @"", @"", 0);
    }
    if (cover.err != tags::ErrorCode::Ok) return coverResultDict((int)cover.err, @"", @"", 0);
    if (!cover.present) return coverResultDict(kStatusOk, @"", @"", 0);

    NSData *bytes = [NSData dataWithBytes:cover.cover.data.data() length:cover.cover.data.size()];
    NSString *tmp = siblingTempPath(destPath, @"cover");
    BOOL ok = [bytes writeToFile:tmp atomically:NO] &&
              rename(tmp.fileSystemRepresentation, destPath.fileSystemRepresentation) == 0;
    unlink(tmp.fileSystemRepresentation);
    if (!ok) return coverResultDict(kStatusIo, @"", @"", 0);
    return coverResultDict(kStatusOk, destPath, stringFromUtf8(cover.cover.mime), bytes.length);
}

#pragma mark - TurboModule

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
    return std::make_shared<facebook::react::NativeAudioTagsSpecJSI>(params);
}

@end
