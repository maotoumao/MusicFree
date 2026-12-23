/**
 * 桌面小部件原生桥适配层：包裹裸 codegen spec（`./specs/NativeAppWidget`）
 * 纯桥：只做平台守卫、裸 string → 语义类型的回填与事件解包；正式代码经 core/appWidget 用
 * Android-only：非 Android 读回默认值、写入 no-op；Android 缺模块（注册/打包错误）调用时抛错暴露
 */
import { Platform } from 'react-native';

import Native from './specs/NativeAppWidget';

import type { MediaRef } from '@/types';

/** 背景风格：跟随系统深浅 / 封面取色（无封面时退回深色） */
export type AppWidgetBackgroundStyle = 'system' | 'cover';

export type Unsubscribe = () => void;

const supported = Platform.OS === 'android';

function requireNative(): NonNullable<typeof Native> {
    if (!Native) {
        throw new Error(
            'NativeAppWidget 未注册：Android 期望存在此 TurboModule',
        );
    }
    return Native;
}

/** 原生持久值不认识（更高版本写入等）时按默认处理 */
function toStyle(raw: string): AppWidgetBackgroundStyle {
    return raw === 'cover' ? 'cover' : 'system';
}

export const appWidget = {
    supported,
    getBackgroundStyle: async (): Promise<AppWidgetBackgroundStyle> =>
        supported
            ? toStyle(await requireNative().getBackgroundStyle())
            : 'system',
    setBackgroundStyle: (style: AppWidgetBackgroundStyle): Promise<void> =>
        supported
            ? requireNative().setBackgroundStyle(style)
            : Promise.resolve(),
    getBackgroundOpacity: (): Promise<number> =>
        supported
            ? requireNative().getBackgroundOpacity()
            : Promise.resolve(100),
    setBackgroundOpacity: (percent: number): Promise<void> =>
        supported
            ? requireNative().setBackgroundOpacity(percent)
            : Promise.resolve(),
    setFavorite: (platform: string, id: string, favorited: boolean): void => {
        if (supported) {
            requireNative().setFavorite(platform, id, favorited);
        }
    },
    setLyricLines: (
        platform: string,
        id: string,
        current: string,
        next: string,
    ): void => {
        if (supported) {
            requireNative().setLyricLines(platform, id, current, next);
        }
    },
    hasLyricWidget: (): Promise<boolean> =>
        supported ? requireNative().hasLyricWidget() : Promise.resolve(false),
    onLyricWidgetPresenceChange: (
        cb: (present: boolean) => void,
    ): Unsubscribe => {
        if (!supported) {
            return () => {};
        }
        const sub = requireNative().onLyricWidgetPresenceChange(e =>
            cb(e.present),
        );
        return () => sub.remove();
    },
    onFavoriteRequest: (cb: (ref: MediaRef) => void): Unsubscribe => {
        if (!supported) {
            return () => {};
        }
        const sub = requireNative().onFavoriteRequest(e =>
            cb({ platform: e.platform, id: e.id }),
        );
        return () => sub.remove();
    },
    consumeNowPlayingRequest: (): Promise<boolean> =>
        supported
            ? requireNative().consumeNowPlayingRequest()
            : Promise.resolve(false),
};
