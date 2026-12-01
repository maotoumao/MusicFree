import {
    TurboModuleRegistry,
    type CodegenTypes,
    type TurboModule,
} from 'react-native';

/** 浏览树里的一条曲目：只带浏览需要的字段 */
export interface MediaLibraryEntry {
    /** 条目身份：mediaKey 编码；原生不解析，点播时原样回传 */
    key: string;
    title: string;
    /** 空串 = 未知 */
    artist: string;
    /** 空串 = 未知 */
    album: string;
    /** 秒；0 = 未知 */
    duration: number;
    /** 封面地址；空串 = 无。原生只保留浏览方能跨进程加载的地址 */
    artwork: string;
}

/** 控制器请求从某列表的某条开始播放（准备或播放由控制器随后决定） */
export interface PlayRequestEvent {
    /** 回报结果用的请求号 */
    requestId: number;
    /** 列表标识 MediaLibraryListId（spec 收裸 string，桥层回填语义类型） */
    listId: string;
    /** 条目的 mediaKey */
    key: string;
    /** 原生登记的截止时刻（设备墙钟毫秒）：JS 须在此之前生效或放弃，过后原生按失败回给控制器 */
    deadlineMs: number;
    /** 控制器要求的起播位置（毫秒）；0 = 从头 */
    startPositionMs: number;
}

/** 原生放弃的点播 */
export interface PlayRequestCancelEvent {
    requestId: number;
}

export interface Spec extends TurboModule {
    /** 全量替换某列表的快照（原生按上限截取）；fire-and-forget */
    setList(listId: string, entries: MediaLibraryEntry[]): void;

    /**
     * 回报某次点播：slotId 为本次装入当前槽的 occurrence 号，0 = 未装入。
     * 装槽命令在其 Promise 落定前已投递到原生主线程，本回报更晚投递、在其后执行；
     * 原生据此核对当前项确是它后让控制器的请求成功，否则失败
     */
    completePlayRequest(requestId: number, slotId: number): void;

    /** 车机 / 系统从浏览树点播 */
    readonly onPlayRequest: CodegenTypes.EventEmitter<PlayRequestEvent>;
    /** 原生已放弃某次点播（超时 / 引擎停止或清空 / 接管者切换）：JS 尚未生效的部分不得再产生副作用 */
    readonly onPlayRequestCancel: CodegenTypes.EventEmitter<PlayRequestCancelEvent>;
}

// Android-only：用 get（iOS 无此模块，getEnforcing 在 import 期即抛）
export default TurboModuleRegistry.get<Spec>('NativeMediaLibrary');
