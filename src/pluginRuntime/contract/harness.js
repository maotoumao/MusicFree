/**
 * 契约测试的假宿主：和前导跑在同一个 JS 环境里，既能在 Node 的 vm 里跑，也能直接交给 Hermes
 * 整份测试包在一个函数里执行：前导会把不认识的全局变量全部裁掉，包括测试自己的
 * 时钟是虚拟的：tick() 推进时间并逐个触发到期的定时器
 */
var contractHost = (function () {
    var messages = [];
    var timers = new Map();
    var clock = 0;
    var deliver = null;
    var cid = 0;
    var igen = 0;
    // 有的用例会改写 JSON
    var { parse } = JSON;

    // 等微任务排空：用例里的 Promise 链都不长
    async function flush() {
        for (var i = 0; i < 50; i++) await null;
    }
    function receive(pid, gen, message) {
        messages.push(Object.assign({ pid: pid, igen: gen }, message));
    }
    function send(message) {
        deliver.message(message);
    }
    function last(type) {
        return messages.filter(m => m.t === type).pop();
    }

    /** 测试环境给的 buffer 来自外层上下文，换成这里的；真宿主没有这个问题 */
    const localBody = body =>
        body && typeof body === 'object'
            ? new Uint8Array(new Uint8Array(body)).buffer
            : body;

    /** 给手机入口用的原生函数 */
    function installNative() {
        var emit = (pid, gen, json, binary) =>
            receive(pid, gen, Object.assign(parse(json), { binary }));
        globalThis.__mfNative = {
            send: emit,
            sendNetwork: emit,
            setTimer: (id, ms) => timers.set(id, clock + ms),
            clearTimer: id => timers.delete(id),
            fillRandom: (buffer, offset, length) =>
                new Uint8Array(buffer, offset, length).fill(7),
            nowMs: () => clock,
        };
    }
    function connectNative() {
        // C++ 取走后立即删掉，插件看不到
        var api = globalThis.__mfPreludeExport;
        delete globalThis.__mfPreludeExport;
        deliver = {
            // 响应体单独传，不进 JSON
            message: ({ body, ...m }) =>
                api.onMessage(JSON.stringify(m), localBody(body)),
            timer: id => api.onTimer(id),
        };
    }

    /** 给桌面入口用的 Worker 环境；libs 是库脚本内容 */
    function installWorker(libs, clone) {
        var callbacks = new Map();
        var sequence = 0;
        // 模拟 Worker：能力一部分在自身、一部分在原型上
        var proto = Object.create(Object.prototype, {
            fetch: { value: () => 'native fetch', configurable: true },
            indexedDB: { get: () => ({}), configurable: true },
        });
        Object.setPrototypeOf(globalThis, proto);
        Object.assign(globalThis, {
            // 和真 postMessage 一样克隆并转移；structuredClone 由测试环境提供
            postMessage: (data, transfer) => {
                var copy = clone(data, { transfer: transfer });
                receive(
                    copy.pid,
                    copy.igen,
                    Object.assign(parse(copy.json), {
                        binary: copy.binary,
                    }),
                );
            },
            importScripts: url => (0, eval)(libs[url]),
            setTimeout: (fn, ms) => {
                var id = ++sequence;
                callbacks.set(id, fn);
                timers.set(id, clock + ms);
                return id;
            },
            clearTimeout: id => timers.delete(id),
            crypto: { getRandomValues: bytes => bytes.fill(7), subtle: {} },
            performance: { now: () => clock },
            WebSocket: function WebSocket() {},
        });
        // 真 Worker 里它是存取器：删掉属性不影响已经挂上的监听
        Object.defineProperty(globalThis, 'onmessage', {
            set: listener => {
                deliver.message = ({ body, ...m }) => {
                    // 文本也以字节送到，由入口自己解码
                    var isText = typeof body === 'string';
                    listener({
                        data: {
                            json: JSON.stringify(m),
                            body: isText
                                ? new TextEncoder().encode(body).buffer
                                : localBody(body),
                            charset: isText ? '' : undefined,
                        },
                    });
                };
            },
            configurable: true,
        });
        deliver = { timer: id => callbacks.get(id)() };
    }

    return {
        messages: messages,
        flush: flush,
        send: send,
        last: last,
        installNative: installNative,
        connectNative: connectNative,
        installWorker: installWorker,
        init: function (extra) {
            send(
                Object.assign(
                    {
                        t: 'init',
                        appVersion: '1.1.0',
                        os: 'android',
                        lang: 'zh-CN',
                        capabilities: { structuredLyric: true },
                        verbose: true,
                    },
                    extra,
                ),
            );
        },
        /**
         * 开始调用并等它发出 count 个请求；reply 回应一个请求，result 取调用结果
         * 请求体的二进制在两端走不同通道，统一放到 body
         */
        request: async function (target, method, args, count) {
            var from = messages.length;
            var id = ++cid;
            send({
                t: 'call',
                cid: id,
                pid: target.pid,
                igen: target.igen,
                method: method,
                args: args || [],
            });
            await flush();
            var requests = messages
                .slice(from)
                .filter(m => m.t === 'request')
                .map(m => (m.binary ? { ...m, body: m.binary } : m));
            if (requests.length !== (count || 1))
                throw new Error('请求数 ' + requests.length);
            return requests;
        },
        reply: async function (request, response = {}) {
            send({
                t: response.code ? 'requestError' : 'response',
                pid: request.pid,
                igen: request.igen,
                rid: request.rid,
                ...(response.code
                    ? {}
                    : {
                          status: 200,
                          statusText: 'OK',
                          headers: {},
                          body: '',
                          finalUrl: request.url,
                      }),
                ...response,
            });
            await flush();
        },
        /** 最近一次调用的结果 */
        result: () => messages.find(m => m.cid === cid && m.t !== 'call'),
        /** 加载一个插件，返回 loaded / loadError；body 是插件源码 */
        load: function (body, options) {
            var o = Object.assign(
                { pid: 1, storage: {}, session: {}, vars: {} },
                options,
            );
            var id = { pid: o.pid, igen: o.igen || ++igen };
            send(Object.assign({ t: 'load', code: body }, o, id));
            return messages
                .filter(
                    m =>
                        m.igen === id.igen &&
                        (m.t === 'loaded' || m.t === 'loadError'),
                )
                .pop();
        },
        /** 调用方法，返回对应的 result / error / resultInvalid；没有返回时为 undefined */
        call: async function (target, method, args) {
            var id = ++cid;
            send({
                t: 'call',
                cid: id,
                pid: target.pid,
                igen: target.igen,
                method: method,
                args: args || [],
            });
            await flush();
            return messages.find(m => m.cid === id);
        },
        tick: async function (ms) {
            // 真宿主先排空微任务再取下一个宏任务
            await flush();
            var end = clock + ms;
            for (;;) {
                var due = [...timers]
                    .filter(t => t[1] <= end)
                    .sort((a, b) => a[1] - b[1] || a[0] - b[0])[0];
                if (!due) break;
                timers.delete(due[0]);
                clock = Math.max(clock, due[1]);
                deliver.timer(due[0]);
                await flush();
            }
            clock = end;
        },
    };
})();

/** 用例表与写用例的小工具；各 cases.*.js 往里加 */
var contractCases = {};
var contractKit = (function (h) {
    const P = "platform:'p'";
    const plugin = body => `module.exports={${P},${body}}`;
    // 在插件里算一个表达式，返回纯数据结果
    const evaluate = async (expression, options, prefix = '') => {
        const loaded = h.load(
            prefix + plugin(`search(){return ${expression}}`),
            options,
        );
        if (loaded.t !== 'loaded') return loaded;
        const r = await h.call(loaded, 'search');
        return r.t === 'result' ? r.value : r;
    };

    return { plugin: plugin, P: P, evaluate: evaluate };
})(contractHost);
