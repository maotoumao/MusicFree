/**
 * DLNA 投放原生契约（Android only）。本机解码 + 音效后推实时流给局域网里的渲染器，见 android/.../cast/
 * 只由 src/native/cast.ts 包裹使用
 */
import {
    TurboModuleRegistry,
    type CodegenTypes,
    type TurboModule,
} from 'react-native';

export interface CastDevice {
    udn: string;
    name: string;
    manufacturer: string;
    model: string;
    /** 有 RenderingControl，可调远端音量 */
    hasVolume: boolean;
}

export interface CastDevicesEvent {
    devices: CastDevice[];
    /** 第一轮搜索还没结束 */
    searching: boolean;
}

/** 投放状态快照；idle 时设备字段为空串 */
export interface CastStateEvent {
    /** idle | connecting | prepared（本地暂停时已选定、尚未取流）| casting（音箱已在取流） */
    state: string;
    udn: string;
    name: string;
    manufacturer: string;
    model: string;
    hasVolume: boolean;
    /** flac | wav | l16，未定时为空串 */
    format: string;
    /** 0～100，-1 = 未知 */
    remoteVolume: number;
    /** 实测延迟（ms），-1 = 还没测出 */
    latencyMs: number;
}

/** 已建立的会话意外结束（手动断开、取消、切回本机不发） */
export interface CastEndedEvent {
    udn: string;
    name: string;
    /** NO_FETCH | STOPPED_BY_DEVICE | UNREACHABLE | UNSUPPORTED | LAN_LOST | NOT_READY */
    code: string;
}

export interface CastLanEvent {
    available: boolean;
}

export interface Spec extends TurboModule {
    /** 开始持续搜索（约 10 秒一轮），直到 stopDiscovery；局域网不可用时不搜 */
    startDiscovery(): void;
    stopDiscovery(): void;
    /**
     * 连接并接管输出：本地在播 → 音箱真正开始取流后 resolve；本地暂停 → 准备好（prepared）即 resolve，不向音箱发任何指令。
     * 已在投放另一台时直接切换并延续播放意图。失败 reject，code 见 CastEndedEvent 与 CANCELLED
     * @param preferredFormat 上次在这台设备上稳定可用的格式，没有传空串
     */
    connect(udn: string, preferredFormat: string): Promise<void>;
    /** 断开（connecting 阶段即取消）：回本机并暂停。幂等 */
    disconnect(): Promise<void>;
    /** 切回本机并延续播放意图（用户在面板点「本机」） */
    switchToLocal(): Promise<void>;
    setRemoteVolume(volume: number): Promise<void>;
    getState(): Promise<CastStateEvent>;
    /** 是否有已连接的 Wi‑Fi / 以太网（不要求能上外网） */
    isLanAvailable(): boolean;
    /** 诊断文本：设备描述、协议信息、推流请求日志（不含音源地址） */
    getDiagnostics(): Promise<string>;

    readonly onDevices: CodegenTypes.EventEmitter<CastDevicesEvent>;
    readonly onState: CodegenTypes.EventEmitter<CastStateEvent>;
    readonly onEnded: CodegenTypes.EventEmitter<CastEndedEvent>;
    readonly onLanChange: CodegenTypes.EventEmitter<CastLanEvent>;
}

export default TurboModuleRegistry.get<Spec>('NativeCast');
