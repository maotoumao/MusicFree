import {
    TurboModuleRegistry,
    type CodegenTypes,
    type TurboModule,
} from 'react-native';

/** 歌词卡小部件实例从无到有 / 从有到无 */
export interface LyricWidgetPresenceEvent {
    present: boolean;
}

/** 小部件收藏键被点：原生已核对过身份与当前曲一致，JS 写入前再核一次 */
export interface FavoriteRequestEvent {
    platform: string;
    id: string;
}

/**
 * 桌面小部件桥（Android-only）：全局设置 + 当前曲的收藏态与歌词卡两行
 * 曲目、播放态、进度、封面由原生从播放器自取，不经此桥
 * 收藏态与歌词都带曲目身份（platform + id）：原生只在它与播放器当前曲一致时采用，切歌途中的旧值不会画到新歌上
 * 设置的真相源在原生（进程被杀后小部件仍要读），JS 只读写
 */
export interface Spec extends TurboModule {
    /** 背景风格 AppWidgetBackgroundStyle（spec 收发裸 string，桥层回填语义类型） */
    getBackgroundStyle(): Promise<string>;
    /** 写入背景风格并重画全部小部件；未知值以 E_INVALID_STYLE 拒绝 */
    setBackgroundStyle(style: string): Promise<void>;
    /** 背景不透明度（百分比 40–100） */
    getBackgroundOpacity(): Promise<number>;
    /** 写入背景不透明度并重画全部小部件；超出范围时夹到边界 */
    setBackgroundOpacity(percent: number): Promise<void>;
    /** 推送某首歌的收藏态；收藏变化或切歌时推送，不 await */
    setFavorite(platform: string, id: string, favorited: boolean): void;
    /** 推送某首歌此刻的当前句与下一句（没有则空串）；随换句推送，不 await */
    setLyricLines(
        platform: string,
        id: string,
        current: string,
        next: string,
    ): void;
    /** 桌面上此刻有没有歌词卡实例：没有就不必推歌词 */
    hasLyricWidget(): Promise<boolean>;
    /** 歌词卡实例从无到有 / 从有到无 */
    readonly onLyricWidgetPresenceChange: CodegenTypes.EventEmitter<LyricWidgetPresenceEvent>;
    /** 小部件收藏键（带按下时那首歌的身份） */
    readonly onFavoriteRequest: CodegenTypes.EventEmitter<FavoriteRequestEvent>;
    /** 小部件 / 外部是否点过「正在播放页」入口且尚未处理；读一次即清 */
    consumeNowPlayingRequest(): Promise<boolean>;
}

// Android-only：用 get（iOS 无此模块，getEnforcing 在 import 期即抛）
export default TurboModuleRegistry.get<Spec>('NativeAppWidget');
