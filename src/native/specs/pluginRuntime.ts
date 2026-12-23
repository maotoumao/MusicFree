import { TurboModuleRegistry, type TurboModule } from 'react-native';

/**
 * 插件运行时桥：手写的 C++ TurboModule（cpp/plugin-runtime/PluginRuntimeModule），不经 codegen——
 * 消息带 ArrayBuffer，codegen 表达不了，所以文件名也不带 Native 前缀
 * 原生只管线程、超时和网络；消息内容（json）的含义见 src/pluginRuntime/protocol.ts，由上层编解码
 * rt 由调用方分配，每次新建都用新号；pid / igen 是运行时内的插件实例身份，0 / 0 表示运行时本身
 */

/** 不填用原生缺省值 */
export interface PluginRuntimeLimits {
    /** 一个片段的 CPU 时间，毫秒 */
    sliceCpuMs?: number;
    /** 一个片段、一次加载最多跨过几次看门狗扫描（每 50 ms 一次） */
    sliceScans?: number;
    loadScans?: number;
    maxHeapMB?: number;
}

/**
 * start：运行时起不来；load：加载超时；cpu：片段 CPU 超限
 * stalled：片段拖过硬顶而 CPU 没超，多半是设备繁忙，不算插件的错
 */
export type PluginRuntimeFault = 'start' | 'load' | 'cpu' | 'stalled';

export interface Spec extends TurboModule {
    /** 全局只有一对接收方，在主 JS 线程调用；onFault / close 之后，已在途的消息仍可能到，由上层按 rt 丢弃 */
    setListener(
        onMessage: (
            rt: number,
            pid: number,
            igen: number,
            json: string,
            binary?: ArrayBuffer,
        ) => void,
        onFault: (
            rt: number,
            kind: PluginRuntimeFault,
            pid: number,
            igen: number,
            detail: string,
        ) => void,
    ): void;
    open(rt: number, limits: PluginRuntimeLimits): void;
    /** isLoad：按加载预算计时；rt 不存在时忽略 */
    post(
        rt: number,
        pid: number,
        igen: number,
        json: string,
        isLoad: boolean,
    ): void;
    /** 立即返回：打断正在跑的代码、取消全部在途请求 */
    close(rt: number): void;
    /** 允许实例发请求；pluginId 决定用哪个 Cookie 罐，空串表示不用 */
    grantNetwork(rt: number, pid: number, igen: number, pluginId: string): void;
    revokeNetwork(rt: number, pid: number, igen: number): void;
    /** 卸载插件时删除它的 Cookie */
    clearCookies(pluginId: string): void;
    /** 全部插件运行时占用的堆，字节；采样值，最多每秒更新一次 */
    heapBytes(): number;
}

export default TurboModuleRegistry.get<Spec>('PluginRuntime');
