/** 各端的插件运行时要提供给运行时池的接口（两端共用） */
import type { HostMessage, InstanceId, RuntimeMessage } from '../protocol';

/**
 * start：运行时起不来；crash：宿主进程崩溃；load：加载超时；cpu：卡死
 * stalled：拖过硬顶而 CPU 没超，多半是设备繁忙，不算插件的错
 */
type RuntimeFault = 'start' | 'crash' | 'load' | 'cpu' | 'stalled';

interface RuntimeListener {
    onMessage(rt: number, from: InstanceId, message: RuntimeMessage): void;
    onFault(
        rt: number,
        kind: RuntimeFault,
        by: InstanceId,
        detail: string,
    ): void;
}

/** 各端的插件运行时；rt 每次新建都用新号，不存在的 rt 一律忽略 */
interface RuntimeBridge {
    setListener(listener: RuntimeListener): void;
    open(rt: number): void;
    post(rt: number, message: HostMessage): void;
    /** 立即打断正在跑的代码、取消全部在途请求 */
    close(rt: number): void;
    /** 允许实例发请求；cookieJar 为空串表示不用 Cookie 罐 */
    grantNetwork(rt: number, id: InstanceId, cookieJar: string): void;
    revokeNetwork(rt: number, id: InstanceId): void;
    clearCookies(cookieJar: string): void;
}

export type { RuntimeBridge, RuntimeFault, RuntimeListener };
