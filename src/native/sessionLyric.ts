/**
 * 车机 / 蓝牙歌词原生桥适配层：包裹裸 codegen spec（`./specs/NativeSessionLyric`）。
 * 纯桥、无副作用；正式代码经 core/sessionLyric 用，禁直接 import `./specs`
 * Android-only：非 Android 桥为 no-op；Android 缺模块（注册/打包错误）调用时抛错暴露、不静默
 */
import { Platform } from 'react-native';

import Native from './specs/NativeSessionLyric';

const supported = Platform.OS === 'android';

function requireNative(): NonNullable<typeof Native> {
    if (!Native) {
        throw new Error(
            'NativeSessionLyric 未注册：Android 期望存在此 TurboModule',
        );
    }
    return Native;
}

/** 会话歌词桥把手：Android 透传原生；非 Android no-op */
export const sessionLyric = {
    setEnabled: (enabled: boolean): void => {
        if (supported) {
            requireNative().setEnabled(enabled);
        }
    },
    setLine: (platform: string, id: string, line: string | null): void => {
        if (supported) {
            requireNative().setLine(platform, id, line);
        }
    },
    setWholeLyric: (platform: string, id: string, lrc: string | null): void => {
        if (supported) {
            requireNative().setWholeLyric(platform, id, lrc);
        }
    },
};
