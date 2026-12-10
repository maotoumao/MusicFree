/**
 * 交给原生音频引擎的展示字段（通知栏 / 锁屏 / 车机）
 *
 * 原生按固定类型读这些字段（Android toSlotItem 用 getString / getDouble），类型不对会拒掉整次 setAudio / setNext，
 * JS 侧表现为点歌没反应、播完一首就停（#746、#751）。插件条目和 0.x 迁移来的歌单都不保证这些字段的类型，
 * 这里把类型不对的字段丢掉：只影响通知栏显示，不改队列 / 歌单里存的数据
 */
import { isFiniteNumber, isString } from '@/utils/guards';

import type { AudioItem } from '@/native/audioEngine';
import type { MusicItem } from '@/types';

/** 原生 AudioItem 上的展示字段 */
type NativeDisplayFields = Pick<
    AudioItem,
    'title' | 'artist' | 'album' | 'artwork' | 'duration'
>;

/** 取 item 的展示字段，string 字段不是字符串、duration 不是有限数的一律丢掉 */
export function nativeDisplayFields(item: MusicItem): NativeDisplayFields {
    return {
        title: isString(item.title) ? item.title : undefined,
        artist: isString(item.artist) ? item.artist : undefined,
        album: isString(item.album) ? item.album : undefined,
        artwork: isString(item.artwork) ? item.artwork : undefined,
        duration: isFiniteNumber(item.duration) ? item.duration : undefined,
    };
}
