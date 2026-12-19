/**
 * DLNA 投放原生桥：包裹裸 codegen spec（`./specs/NativeCast`）。
 * 纯桥、无副作用；正式代码经 core/cast 用。Android-only：非 Android 时 available=false、方法 no-op、不注册监听
 */
import { Platform } from 'react-native';

import Native, {
    type CastDevice,
    type CastStateEvent,
} from './specs/NativeCast';

type CastPhase = 'idle' | 'connecting' | 'prepared' | 'casting';
type CastFormat = 'flac' | 'wav' | 'l16';
type CastEndCode =
    | 'NO_FETCH'
    | 'STOPPED_BY_DEVICE'
    | 'UNREACHABLE'
    | 'UNSUPPORTED'
    | 'LAN_LOST'
    | 'NOT_READY';
/** connect 失败的错误码：结束原因 + 用户取消 */
type CastErrorCode = CastEndCode | 'CANCELLED';

interface CastState {
    phase: CastPhase;
    /** idle 时为 null */
    target: CastDevice | null;
    format: CastFormat | null;
    /** 0～100，null = 未知 */
    remoteVolume: number | null;
    /** null = 还没测出 */
    latencyMs: number | null;
}

interface CastEnded {
    udn: string;
    name: string;
    code: CastEndCode;
}

type Unsubscribe = () => void;

const available = Platform.OS === 'android' && Native != null;
const noop = () => {};

const PHASES: readonly CastPhase[] = [
    'idle',
    'connecting',
    'prepared',
    'casting',
];
const FORMATS: readonly CastFormat[] = ['flac', 'wav', 'l16'];
const END_CODES: readonly CastEndCode[] = [
    'NO_FETCH',
    'STOPPED_BY_DEVICE',
    'UNREACHABLE',
    'UNSUPPORTED',
    'LAN_LOST',
    'NOT_READY',
];

const IDLE: CastState = {
    phase: 'idle',
    target: null,
    format: null,
    remoteVolume: null,
    latencyMs: null,
};

function toState(e: CastStateEvent): CastState {
    const phase = PHASES.includes(e.state as CastPhase)
        ? (e.state as CastPhase)
        : 'idle';
    return {
        phase,
        target:
            phase === 'idle' || !e.udn
                ? null
                : {
                      udn: e.udn,
                      name: e.name,
                      manufacturer: e.manufacturer,
                      model: e.model,
                      hasVolume: e.hasVolume,
                  },
        format: FORMATS.includes(e.format as CastFormat)
            ? (e.format as CastFormat)
            : null,
        remoteVolume: e.remoteVolume >= 0 ? e.remoteVolume : null,
        latencyMs: e.latencyMs >= 0 ? e.latencyMs : null,
    };
}

/** 原生 reject 的 code → CastErrorCode；未知错误归为 UNREACHABLE */
function errorCodeOf(error: unknown): CastErrorCode {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'CANCELLED') {
        return 'CANCELLED';
    }
    return END_CODES.includes(code as CastEndCode)
        ? (code as CastEndCode)
        : 'UNREACHABLE';
}

function requireNative(): NonNullable<typeof Native> {
    if (!Native) {
        throw new Error('NativeCast 未注册：Android 期望存在此 TurboModule');
    }
    return Native;
}

/** 投放桥把手 */
export const nativeCast = {
    available,
    startDiscovery: (): void => {
        if (available) {
            requireNative().startDiscovery();
        }
    },
    stopDiscovery: (): void => {
        if (available) {
            requireNative().stopDiscovery();
        }
    },
    connect: (udn: string, preferredFormat: CastFormat | null): Promise<void> =>
        available
            ? requireNative().connect(udn, preferredFormat ?? '')
            : Promise.reject(
                  Object.assign(new Error('unavailable'), {
                      code: 'NOT_READY',
                  }),
              ),
    disconnect: (): Promise<void> =>
        available ? requireNative().disconnect() : Promise.resolve(),
    switchToLocal: (): Promise<void> =>
        available ? requireNative().switchToLocal() : Promise.resolve(),
    setRemoteVolume: (volume: number): Promise<void> =>
        available ? requireNative().setRemoteVolume(volume) : Promise.resolve(),
    getState: async (): Promise<CastState> =>
        available ? toState(await requireNative().getState()) : IDLE,
    isLanAvailable: (): boolean =>
        available ? requireNative().isLanAvailable() : false,
    getDiagnostics: (): Promise<string> =>
        available ? requireNative().getDiagnostics() : Promise.resolve(''),
    onDevices: (
        cb: (devices: CastDevice[], searching: boolean) => void,
    ): Unsubscribe => {
        if (!available) {
            return noop;
        }
        const sub = requireNative().onDevices(e => cb(e.devices, e.searching));
        return () => sub.remove();
    },
    onState: (cb: (state: CastState) => void): Unsubscribe => {
        if (!available) {
            return noop;
        }
        const sub = requireNative().onState(e => cb(toState(e)));
        return () => sub.remove();
    },
    onEnded: (cb: (ended: CastEnded) => void): Unsubscribe => {
        if (!available) {
            return noop;
        }
        const sub = requireNative().onEnded(e =>
            cb({
                udn: e.udn,
                name: e.name,
                code: END_CODES.includes(e.code as CastEndCode)
                    ? (e.code as CastEndCode)
                    : 'UNREACHABLE',
            }),
        );
        return () => sub.remove();
    },
    onLanChange: (cb: (available: boolean) => void): Unsubscribe => {
        if (!available) {
            return noop;
        }
        const sub = requireNative().onLanChange(e => cb(e.available));
        return () => sub.remove();
    },
    errorCodeOf,
};

export type {
    CastDevice,
    CastEndCode,
    CastEnded,
    CastErrorCode,
    CastFormat,
    CastPhase,
    CastState,
};
