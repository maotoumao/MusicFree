/**
 * 系统 / 车机浏览树原生桥适配层：包裹裸 codegen spec（`./specs/NativeMediaLibrary`）。
 * 纯桥、无副作用——只做「事件解包成 Unsubscribe / 裸 string 回填语义类型」。
 * 正式代码经 core/mediaLibrary 用，禁直接 import `./specs`。快照组装与点播决策留 core
 * Android-only：非 Android 桥为 no-op；Android 缺模块（注册/打包错误）调用时抛错暴露、不静默
 */
import { Platform } from 'react-native';

import Native from './specs/NativeMediaLibrary';

// DTO 无需回填语义类型，直接 re-export（不重定义，避免第二真相源）
export type { MediaLibraryEntry } from './specs/NativeMediaLibrary';

import type { MediaLibraryEntry } from './specs/NativeMediaLibrary';

/** 浏览树根下的列表：正在播放（当前队列）/ 我喜欢 / 最近播放；值与原生约定一致 */
export type MediaLibraryListId = 'queue' | 'favorite' | 'history';

export const MEDIA_LIBRARY_LIST_IDS: readonly MediaLibraryListId[] = [
    'queue',
    'favorite',
    'history',
];

/** 点播请求：从 listId 列表里身份为 key 的那条开始；须在截止时刻 deadlineMs 之前以 requestId 回报 */
export interface MediaLibraryPlayRequest {
    requestId: number;
    listId: MediaLibraryListId;
    key: string;
    /** 原生登记的截止时刻（设备墙钟毫秒） */
    deadlineMs: number;
    /** 起播位置（毫秒）；0 = 从头 */
    startPositionMs: number;
}

export type Unsubscribe = () => void;

const supported = Platform.OS === 'android';
const noop: Unsubscribe = () => {};

function requireNative(): NonNullable<typeof Native> {
    if (!Native) {
        throw new Error(
            'NativeMediaLibrary 未注册：Android 期望存在此 TurboModule',
        );
    }
    return Native;
}

function isListId(value: string): value is MediaLibraryListId {
    return (MEDIA_LIBRARY_LIST_IDS as readonly string[]).includes(value);
}

/** 浏览树桥把手：Android 透传原生 + 事件解包；非 Android no-op */
export const mediaLibrary = {
    setList: (
        listId: MediaLibraryListId,
        entries: MediaLibraryEntry[],
    ): void => {
        if (supported) {
            requireNative().setList(listId, entries);
        }
    },
    /** slotId 为 0 表示未装入 */
    completePlayRequest: (requestId: number, slotId: number): void => {
        if (supported) {
            requireNative().completePlayRequest(requestId, slotId);
        }
    },
    /** 原生给出未知列表时直接回报失败（两端约定漂移不应变成错误的播放动作） */
    onPlayRequest: (
        cb: (request: MediaLibraryPlayRequest) => void,
    ): Unsubscribe => {
        if (!supported) {
            return noop;
        }
        const native = requireNative();
        const sub = native.onPlayRequest(
            ({ requestId, listId, key, deadlineMs, startPositionMs }) => {
                if (isListId(listId)) {
                    cb({ requestId, listId, key, deadlineMs, startPositionMs });
                } else {
                    native.completePlayRequest(requestId, 0);
                }
            },
        );
        return () => sub.remove();
    },
    /** 原生已放弃某次点播（超时 / 引擎停止或清空 / 接管者切换） */
    onPlayRequestCancel: (cb: (requestId: number) => void): Unsubscribe => {
        if (!supported) {
            return noop;
        }
        const sub = requireNative().onPlayRequestCancel(e => cb(e.requestId));
        return () => sub.remove();
    },
};
