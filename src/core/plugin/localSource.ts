/**
 * 读本地路径或 Android content:// URI 上的插件文件（RNFS 读 content:// 走 ContentResolver），带超时
 */
import { readFile } from '@dr.pogodin/react-native-fs';

import { withTimeout } from '@/infra/timer';

/**
 * 读本地 / content:// 插件文件的上限：provider 打开或读取时卡住，不能让安装一直占着忙碌态。
 * 超时按读失败处理；迟到的内容随之丢弃，不会再被装上
 */
const LOCAL_SOURCE_READ_TIMEOUT_MS = 15_000;

/** 前台 JS 计时：卡住的 RNFS 读取占着原生模块队列，原生计时器的注册会排在它后面、永远发不出去 */
export function readLocalSource(path: string): Promise<string> {
    return withTimeout(readFile(path, 'utf8'), LOCAL_SOURCE_READ_TIMEOUT_MS, {
        runInBackground: false,
    });
}
