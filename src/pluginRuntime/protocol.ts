/**
 * 插件运行时 ↔ 宿主的消息协议（两端共用）
 * 身份（pid / igen）不放在消息体里：由前导闭包作为独立参数交给 HostPort，插件改写不了
 */

/** 插件实例身份：运行时内的槽号 + 实例世代（每次 load 全局 +1） */
interface InstanceId {
    readonly pid: number;
    readonly igen: number;
}

type StringMap = Record<string, string>;

type HostMessage =
    | {
          t: 'init';
          appVersion: string;
          os: string;
          lang: string;
          capabilities: Record<string, unknown>;
          /** 是否转发 log / info / debug（正式包为 false） */
          verbose: boolean;
      }
    | {
          t: 'load';
          pid: number;
          igen: number;
          code: string;
          storage: StringMap;
          session: StringMap;
          vars: StringMap;
      }
    | { t: 'unload'; pid: number; igen: number }
    | {
          t: 'call';
          cid: number;
          pid: number;
          igen: number;
          method: string;
          args: unknown[];
      }
    | { t: 'vars'; pid: number; igen: number; vars: StringMap }
    | { t: 'env'; lang: string }
    | { t: 'ping'; seq: number };

interface WireError {
    name: string;
    message: string;
    code?: string;
    stack?: string;
}

type PlainFailure = 'getter' | 'cycle' | 'size' | 'depth';
type StorageScope = 'local' | 'session';
type LogLevel = 'log' | 'info' | 'debug' | 'warn' | 'error';

/** 纯数据里的一处二进制：路径 + 标准 ArrayBuffer / TypedArray */
interface BinarySlot {
    path: string[];
    data: ArrayBuffer | ArrayBufferView;
}

type RuntimeMessage =
    | { t: 'ready' }
    | { t: 'loadStart' }
    | { t: 'loaded'; meta: Record<string, unknown>; supportedMethods: string[] }
    | { t: 'loadError'; kind: 'source'; name: string; message: string }
    /** binaries：value 里的二进制所在路径（该处为 null），由通道各自的方式传 */
    | { t: 'result'; cid: number; value: unknown; binaries: BinarySlot[] }
    | ({ t: 'error'; cid: number } & WireError)
    | { t: 'resultInvalid'; cid: number; reason: PlainFailure }
    | {
          t: 'storage';
          scope: StorageScope;
          op: 'set';
          key: string;
          value: string;
      }
    | { t: 'storage'; scope: StorageScope; op: 'remove'; key: string }
    | { t: 'log'; level: LogLevel; args: string[] }
    | { t: 'slice' }
    | { t: 'pong'; seq: number };

/** 运行时级消息（ready / pong）的身份 */
const RUNTIME_ID: InstanceId = Object.freeze({ pid: 0, igen: 0 });

/** 宿主通道：安卓 / iOS 是 JSI 原生函数，桌面是 postMessage */
interface HostPort {
    post(owner: InstanceId, message: RuntimeMessage): void;
    /** 到期后宿主回调 `fireTimer(timerId)`；owner 供看门狗归因 */
    setTimer(timerId: number, delayMs: number, owner: InstanceId): void;
    clearTimer(timerId: number): void;
    /** 填充系统安全随机数，长度不超过 65536 */
    fillRandom(bytes: Uint8Array): void;
    /** 单调时钟，毫秒 */
    now(): number;
    /** 是否需要前导在发起者变化时上报 slice（桌面需要，安卓由 C++ 直接知道） */
    readonly reportsSlice: boolean;
}

const LIMITS = Object.freeze({
    /** 返回值转纯数据后的上限 */
    resultBytes: 16 * 1024 * 1024,
    resultDepth: 64,
    /** 每插件存储上限（命名空间 JSON 的 UTF-8 字节数） */
    storageBytes: 10 * 1024 * 1024,
    sessionBytes: 1024 * 1024,
    /** 单个日志参数、错误信息的字符数 */
    logChars: 8192,
});

export { LIMITS, RUNTIME_ID };
export type {
    BinarySlot,
    HostMessage,
    HostPort,
    InstanceId,
    LogLevel,
    PlainFailure,
    RuntimeMessage,
    StorageScope,
    StringMap,
    WireError,
};
