/** 请求登记表：一个运行时一份，把请求发给宿主、按 rid 找回等它的人 */
import type {
    HostMessage,
    HostPort,
    InstanceId,
    RequestSpec,
} from '../protocol';

/** 在途请求的请求体合计：请求可能排很久的队，请求体在宿主那边占的是 App 的内存 */
const MAX_PENDING_BYTES = 32 * 1024 * 1024;

type ResponseMessage = Extract<HostMessage, { t: 'response' }>;
type FailureMessage = Extract<HostMessage, { t: 'requestError' }>;

interface RequestHandlers {
    onResponse(response: ResponseMessage): void;
    onError(failure: FailureMessage): void;
}

/** 发出请求，返回取消函数；取消后两个回调都不会再来 */
type SendRequest = (spec: RequestSpec, handlers: RequestHandlers) => () => void;

interface NetClient {
    /** owner 每次发送时取值：插件实例固定，坑位级全局取当前片段的发起者 */
    createSender(owner: () => InstanceId): SendRequest;
    receive(message: ResponseMessage | FailureMessage): void;
    /** 实例卸载或加载失败：宿主会取消它的请求，这里清登记，之后它再发的也不登记 */
    dispose(owner: InstanceId): void;
}

/** run：以某个实例的名义执行回调（归因、兜住抛错） */
function createNetClient(
    port: HostPort,
    run: (owner: InstanceId, fn: () => void) => void,
): NetClient {
    const pending = new Map<
        number,
        { owner: InstanceId; handlers: RequestHandlers; size: number }
    >();
    let pendingBytes = 0;
    const take = (rid: number) => {
        const request = pending.get(rid);
        if (pending.delete(rid)) pendingBytes -= request!.size;
        return request;
    };
    const disposed = new WeakSet<InstanceId>();
    let lastRid = 0;

    const settle = (message: ResponseMessage | FailureMessage) => {
        const { rid, pid, igen } = message;
        const request = pending.get(rid);
        if (request?.owner.pid !== pid || request.owner.igen !== igen) return;
        take(rid);
        const { owner, handlers } = request;
        run(owner, () =>
            message.t === 'response'
                ? handlers.onResponse(message)
                : handlers.onError(message),
        );
    };

    return {
        createSender: getOwner => (spec, handlers) => {
            const owner = getOwner();
            if (disposed.has(owner)) return () => undefined;
            const rid = ++lastRid;
            const { body } = spec;
            const size =
                typeof body === 'string' ? body.length : body?.byteLength ?? 0;
            if (pendingBytes + size > MAX_PENDING_BYTES) {
                const failure = {
                    t: 'requestError',
                    ...owner,
                    rid,
                    code: 'ERR_NETWORK',
                    message: 'Network Error',
                    cause: 'too many request bytes in flight',
                } as const;
                pending.set(rid, { owner, handlers, size: 0 });
                Promise.resolve().then(() => settle(failure));
                return () => {
                    take(rid);
                };
            }
            // 先发再登记：发送抛错时不会留下登记
            port.post(owner, { ...spec, t: 'request', rid });
            pending.set(rid, { owner, handlers, size });
            pendingBytes += size;
            return () => {
                if (take(rid)) port.post(owner, { t: 'abort', rid });
            };
        },
        receive(message) {
            const { rid, pid, igen } = message;
            // 先确认收到再处理：宿主据此释放响应占的额度，请求已取消也要回
            if (message.t === 'response')
                port.post({ pid, igen }, { t: 'responseAck', rid });
            settle(message);
        },
        dispose(owner) {
            disposed.add(owner);
            for (const [rid, request] of pending)
                if (request.owner === owner) take(rid);
        },
    };
}

export { createNetClient };
export type { FailureMessage, NetClient, ResponseMessage, SendRequest };
