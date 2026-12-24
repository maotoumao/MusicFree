/** 契约用例：console、全局对象、运行时级消息 */
(function (h, { P, plugin, evaluate }) {
    // 引擎的语言内置：各引擎有多有少，只要求不超出
    const LANGUAGE =
        'globalThis undefined NaN Infinity eval isFinite isNaN parseFloat ' +
        'parseInt decodeURI decodeURIComponent encodeURI ' +
        'encodeURIComponent escape unescape Object Function Boolean ' +
        'Symbol Number BigInt Math Date String RegExp JSON Reflect Proxy ' +
        'Promise Array Map Set WeakMap WeakSet WeakRef Iterator ' +
        'FinalizationRegistry ArrayBuffer DataView Intl Int8Array ' +
        'Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array ' +
        'Uint32Array BigInt64Array BigUint64Array Float16Array ' +
        'Float32Array Float64Array Error AggregateError EvalError ' +
        'RangeError TypeError ReferenceError SyntaxError URIError ' +
        'SuppressedError Temporal DisposableStack AsyncDisposableStack';
    // 前导保证提供的
    const PUBLIC_API =
        'fetch XMLHttpRequest Headers Request Response window self setTimeout setInterval setImmediate clearTimeout ' +
        'clearInterval clearImmediate queueMicrotask ' +
        'requestAnimationFrame cancelAnimationFrame requestIdleCallback ' +
        'cancelIdleCallback Blob File FileReader FormData ReadableStream ' +
        'WritableStream TransformStream CountQueuingStrategy ' +
        'TextEncoderStream TextDecoderStream TextEncoder TextDecoder atob ' +
        'btoa structuredClone Buffer URL URLSearchParams Event ' +
        'EventTarget CustomEvent DOMException AbortController AbortSignal ' +
        'crypto performance navigator console process ' +
        'ByteLengthQueuingStrategy ReadableByteStreamController ' +
        'ReadableStreamBYOBReader ReadableStreamBYOBRequest ' +
        'ReadableStreamDefaultController ReadableStreamDefaultReader ' +
        'TransformStreamDefaultController WritableStreamDefaultController ' +
        'WritableStreamDefaultWriter';

    Object.assign(contractCases, {
        // ───── console
        'console 级别、格式化与静默': async t => {
            const code = plugin(
                "search(){var c={};c.c=c;console.log('a',{b:1},c);console.table([1]);console.time('x');console.warn(new Error('e'),'x'.repeat(9000))}",
            );
            const m = h.load(code);
            let from = h.messages.length;
            await h.call(m, 'search');
            const logs = h.messages.slice(from).filter(x => x.t === 'log');
            t.equal(
                logs.map(x => x.level),
                ['log', 'warn'],
            );
            t.equal(logs[0].args, ['a', '{"b":1}', '[object]']);
            t.equal(logs[1].args[1].length, 8193);
            h.init({ verbose: false });
            from = h.messages.length;
            await h.call(m, 'search');
            t.equal(
                h.messages
                    .slice(from)
                    .filter(x => x.t === 'log')
                    .map(x => x.level),
                ['warn'],
            );
            h.init();
        },

        'console 限频，死循环里打日志撑不爆宿主': async t => {
            const m = h.load(
                plugin(
                    'search(){for(var i=0;i<5000;i++)console.error(i);return 1}',
                ),
            );
            const from = h.messages.length;
            t.equal((await h.call(m, 'search')).value, 1);
            const logs = h.messages.slice(from).filter(x => x.t === 'log');
            t.equal(logs.length <= 200, true);
            await h.tick(1000);
        },

        'console 遇到巨大或抛错的参数只写类型，不拖慢': async t => {
            const m = h.load(
                plugin(
                    'search(){var n=0,a={get x(){n++;return 1}};for(var i=0;i<30;i++)a=[a,a];' +
                        "console.warn(a,{get [Symbol.toStringTag](){throw 1},get x(){throw 1}},10n);console.warn(...Array(100).fill('x'));return n<20000}",
                ),
            );
            const from = h.messages.length;
            t.equal((await h.call(m, 'search')).value, true);
            const logs = h.messages.slice(from).filter(x => x.t === 'log');
            t.equal(logs[0].args, ['[object]', '[object]', '10']);
            t.equal(logs[1].args.length, 32);
        },

        // ───── 全局
        全局只剩允许的名字: async t => {
            const names = await evaluate(
                '(()=>{var o=new Set();for(var g=globalThis;g&&g!==Object.prototype;g=Object.getPrototypeOf(g))Object.getOwnPropertyNames(g).forEach(k=>{try{if(g[k]!==undefined)o.add(k)}catch(e){}});return [...o].sort()})()',
            );
            // HermesInternal 删不掉（不可配置且冻结），没有能力可滥用；seen 是别的用例写的
            const allowed =
                `${LANGUAGE} ${PUBLIC_API} HermesInternal seen`.split(' ');
            t.equal(
                names.filter(n => !allowed.includes(n)),
                [],
            );
            t.equal(
                await evaluate(
                    'typeof Object.getPrototypeOf(globalThis).fetch',
                ),
                'undefined',
            );
        },
        '公共 API 都在': async t => {
            const names = PUBLIC_API;
            t.equal(
                await evaluate(
                    `'${names}'.split(' ').filter(n=>globalThis[n]===undefined)`,
                ),
                [],
            );
            t.equal(
                await evaluate(
                    '[window===globalThis,self===globalThis,URL===globalThis.URL,typeof crypto.subtle,navigator.product,typeof performance.now(),queueMicrotask(()=>{})===undefined]',
                ),
                [true, true, true, 'undefined', 'ReactNative', 'number', true],
            );
        },
        'Buffer 含 base64url': async t => {
            t.equal(
                await evaluate(
                    "[Buffer.from([251,255]).toString('base64url'),[...Buffer.from('-_8','base64url')],Buffer.from('中').toString('hex'),Buffer.isEncoding('base64url'),Buffer.byteLength('-_8','base64url'),Buffer.alloc(2).write('-_8','base64url'),Buffer.from('ab').toString('utf8',1)]",
                ),
                ['-_8', [251, 255], 'e4b8ad', true, 2, 2, 'b'],
            );
        },
        '[编码] atob / btoa / TextDecoder 与安卓一致': async t => {
            const attempt = e =>
                `(()=>{try{return ${e}}catch(e){return e.name+': '+e.message}})()`;
            t.equal(
                await evaluate(
                    `[${[
                        "atob('aGk=')",
                        "atob(' aGk ')",
                        "atob('a!')",
                        "atob('Y')",
                        "btoa('é')",
                        "btoa('你')",
                        "new TextDecoder('gbk')",
                        "new TextDecoder('nope')",
                        "new TextDecoder('latin1').encoding",
                        'new TextDecoder().decode(new Uint8Array([228,189,160]))',
                    ].map(attempt)}]`,
                ),
                [
                    'hi',
                    'hi',
                    'Error: Found invalid character when decoding base64 string',
                    'Error: Not a valid base64 encoded string length',
                    '6Q==',
                    'Error: Found invalid character when converting to base64',
                    'RangeError: Unknown encoding: gbk',
                    'RangeError: Unknown encoding: nope',
                    'windows-1252',
                    '你',
                ],
            );
        },
        'URL 解析': async t => {
            t.equal(
                await evaluate(
                    "(()=>{var u=new URL('../b?x=1&y=中#h','http://a.com/p/q');u.searchParams.append('z','2');return [u.href,u.searchParams.get('y'),URL.canParse('/a'),URL.canParse('/a','http://b')]})()",
                ),
                ['http://a.com/b?x=1&y=%E4%B8%AD&z=2#h', '中', false, true],
            );
        },
        getRandomValues: async t => {
            t.equal(
                await evaluate(
                    '[...crypto.getRandomValues(new Uint8Array(4).subarray(1,3))]',
                ),
                [7, 7],
            );
            t.equal(
                (
                    await evaluate(
                        'crypto.getRandomValues(new Uint8Array(65537))',
                    )
                ).name,
                'QuotaExceededError',
            );
        },
        'structuredClone 保留类型和循环': async t => {
            t.equal(
                await evaluate(
                    '(()=>{var a={d:new Date(0),m:new Map([[1,{x:1}]])};a.self=a;var b=structuredClone(a);return [b!==a,b.self===b,b.d instanceof Date,b.m.get(1).x]})()',
                ),
                [true, true, true, 1],
            );
        },
        'AbortController 与事件': async t => {
            t.equal(
                await evaluate(
                    "(()=>{var o=[],c=new AbortController(),s=c.signal;s.onabort=()=>o.push('on');s.addEventListener('abort',()=>o.push('once'),{once:true});s.addEventListener('abort',{handleEvent(e){o.push(e.type,e.target===s)}});" +
                        'c.abort();c.abort();var any=AbortSignal.any([s]);return [o,s.aborted,s.reason.name,any.aborted,any.reason===s.reason,String(s)]})()',
                ),
                [
                    ['on', 'once', 'abort', true],
                    true,
                    'AbortError',
                    true,
                    true,
                    '[object AbortSignal]',
                ],
            );
            t.equal(
                await evaluate(
                    "(()=>{var o=[],e=new EventTarget();e.addEventListener('x',()=>{o.push(1);throw new Error('l')});e.addEventListener('x',v=>{o.push(v.detail);v.preventDefault();v.stopImmediatePropagation()});e.addEventListener('x',()=>o.push(3));return [e.dispatchEvent(new CustomEvent('x',{detail:2,cancelable:true})),o]})()",
                ),
                [false, [1, 2]],
            );
        },
        'Blob / FileReader / FormData': async t => {
            t.equal(
                await evaluate(
                    "(async()=>{var b=new Blob(['ab',new Uint8Array([99])],{type:'Text/Plain'}),f=new FormData();f.append('a',1);f.append('a','2');f.append('f',b,'n.txt');" +
                        "return [b.size,b.type,await b.text(),await b.slice(1).text(),f.getAll('a'),f.get('f').name,f.get('f') instanceof File,[...f.keys()],String(f)]})()",
                ),
                [
                    3,
                    'text/plain',
                    'abc',
                    'bc',
                    ['1', '2'],
                    'n.txt',
                    true,
                    ['a', 'a', 'f'],
                    '[object FormData]',
                ],
            );
            const m = h.load(
                'var o=[];' +
                    plugin(
                        "search(){var r=new FileReader();r.onload=()=>o.push(r.result);r.readAsDataURL(new Blob(['hi']))},getLyric(){return o}",
                    ),
            );
            await h.call(m, 'search');
            await h.tick(1);
            t.equal((await h.call(m, 'getLyric')).value, [
                'data:application/octet-stream;base64,aGk=',
            ]);
        },
        'FileReader 失败和取消都会收尾': async t => {
            const m = h.load(
                'var o=[];' +
                    plugin(
                        "search(){var r=new FileReader();['load','error','abort','loadend'].forEach(n=>r.addEventListener(n,()=>o.push(n)));" +
                            "r.readAsText(new Blob(['a']),'nope');setTimeout(()=>{o.push(r.readyState,r.error.name);r.onloadstart=()=>r.abort();r.readAsText(new Blob(['a']))},5)},getLyric(){return o}",
                    ),
            );
            await h.call(m, 'search');
            await h.tick(20);
            t.equal((await h.call(m, 'getLyric')).value, [
                'error',
                'loadend',
                2,
                'RangeError',
                'abort',
                'loadend',
            ]);
        },
        '流与 Blob.stream': async t => {
            t.equal(
                await evaluate(
                    "(async()=>{var r=new Blob(['你好']).stream().pipeThrough(new TextDecoderStream()).getReader(),s='';for(;;){var x=await r.read();if(x.done)return s;s+=x.value}})()",
                ),
                '你好',
            );
        },

        // ───── 运行时级
        'ping 按序回 pong': async t => {
            h.send({ t: 'ping', seq: 42 });
            const { t: type, seq, pid } = h.last('pong');
            t.equal([type, seq, pid], ['pong', 42, 0]);
        },
    });
})(contractHost, contractKit);
