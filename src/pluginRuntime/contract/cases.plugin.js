/** 契约用例：包装、加载、调用、返回值、env、require、存储、定时器。每条在每个目标环境里各跑一遍 */
(function (h, { P, plugin, evaluate }) {
    Object.assign(contractCases, {
        // ───── 包装
        '严格模式，顶层 this 为 undefined，arguments 为空': async t => {
            const v = await evaluate(
                'v',
                {},
                'var v=[this===undefined,arguments.length,(function(){return this===undefined})()];',
            );
            t.equal(v, [true, 0, true]);
        },
        顶层可以声明与注入名同名的变量: async t => {
            for (const name of [
                'fetch',
                'setTimeout',
                'URL',
                'console',
                'env',
                'process',
                'Buffer',
                'require',
            ])
                for (const kind of ['const', 'let', 'var'])
                    t.equal(
                        h.load(`${kind} ${name}=1;${plugin('')}`).t,
                        'loaded',
                        name,
                    );
            t.equal(h.load(`class Buffer{};${plugin('')}`).t, 'loaded');
        },
        '[块级作用域] for (let) 循环闭包取每轮的值': async t => {
            t.equal(
                await evaluate(
                    'f.map(x=>x())',
                    {},
                    'var f=[];for(let i=0;i<3;i++)f.push(()=>i);',
                ),
                [0, 1, 2],
            );
        },
        源码以行注释结尾也能加载: async t => {
            t.equal(h.load(plugin('') + '// 结尾').t, 'loaded');
        },
        'exports.default 与 module.exports 都认': async t => {
            t.equal(
                h.load("exports.default={platform:'d'}").meta.platform,
                'd',
            );
            t.equal(h.load("exports.platform='e'").meta.platform, 'e');
        },
        'eval 与 new Function 可用': async t => {
            t.equal(
                await evaluate("[eval('1+1'),new Function('return 3')()]"),
                [2, 3],
            );
        },

        // ───── 加载
        '加载失败上报 loadError': async t => {
            const errors = [
                ['var a = ;', 'SyntaxError'],
                ["throw new TypeError('坏了')", 'TypeError'],
                ['module.exports={}', 'Error'],
                ['module.exports={platform:1}', 'Error'],
                ['module.exports=null', 'Error'],
                ['throw null', 'Error'],
            ];
            for (const [code, name] of errors) {
                const m = h.load(code);
                t.equal(
                    [m.t, m.kind, m.name],
                    ['loadError', 'source', name],
                    code,
                );
            }
        },
        '元数据只含宿主读的字段，坏字段跳过': async t => {
            const m = h.load(
                `module.exports={${P},version:'1',srcUrl:'u',userVariables:[{key:'k'}],secret:1,` +
                    `get author(){throw new Error('x')},search(){},cacheControl:'no-cache'}`,
            );
            t.equal(m.meta, {
                platform: 'p',
                version: '1',
                srcUrl: 'u',
                userVariables: [{ key: 'k' }],
                cacheControl: 'no-cache',
            });
        },
        '旧方法名归到规范名，调用走旧实现': async t => {
            const m = h.load(
                plugin('getMusicSheetInfo(a){return a+1},getLyric(){}'),
            );
            t.equal(m.supportedMethods, ['getLyric', 'getPlaylistInfo']);
            t.equal((await h.call(m, 'getPlaylistInfo', [1])).value, 2);
        },
        加载后再挂的方法不识别: async t => {
            const m = h.load(plugin('search(){module.exports.getLyric=()=>1}'));
            await h.call(m, 'search');
            t.equal((await h.call(m, 'getLyric')).code, 'UNSUPPORTED_METHOD');
        },
        'loadStart 先于 loaded，消息带实例身份': async t => {
            const from = h.messages.length;
            h.load(plugin(''), { pid: 5, igen: 900 });
            t.equal(
                h.messages
                    .slice(from)
                    .filter(m => m.t !== 'slice')
                    .map(m => [m.t, m.pid, m.igen]),
                [
                    ['loadStart', 5, 900],
                    ['loaded', 5, 900],
                ],
            );
        },

        'platform 只读一次': async t => {
            const m = h.load(
                "var n=0;module.exports={get platform(){if(n++)throw 1;return 'once'}}",
            );
            t.equal([m.t, m.meta], ['loaded', { platform: 'once' }]);
        },

        // ───── 调用
        '方法的 this 是插件对象，入参原样': async t => {
            const m = h.load(
                plugin('n:2,async search(q,p){return [q,p,this.n]}'),
            );
            t.equal((await h.call(m, 'search', ['a', 1])).value, ['a', 1, 2]);
        },
        '抛错带 name / message / code': async t => {
            const m = h.load(
                plugin(
                    "search(){var e=new RangeError('m');e.code='C';throw e},async getLyric(){throw 'text'}," +
                        'getTopLists(){return Promise.reject({get message(){throw 1},code:401})},' +
                        'getAlbumInfo(){throw new Proxy({},{get(){throw 1},getPrototypeOf(){throw 1}})}',
                ),
            );
            const a = await h.call(m, 'search');
            t.equal(
                [a.t, a.name, a.message, a.code],
                ['error', 'RangeError', 'm', 'C'],
            );
            t.equal((await h.call(m, 'getLyric')).message, 'text');
            const b = await h.call(m, 'getTopLists');
            t.equal([b.message, b.code], ['unknown plugin error', '401']);
            // 连类型都不让查的对象也要有回包
            t.equal((await h.call(m, 'getAlbumInfo')).t, 'error');
        },
        '发给旧实例的 vars / unload 不影响新实例': async t => {
            const old = h.load(
                plugin('search(){return env.getUserVariables()}'),
            );
            const now = h.load(
                plugin('search(){return env.getUserVariables()}'),
            );
            const id = { pid: old.pid, igen: old.igen };
            h.send({ t: 'vars', ...id, vars: { a: '1' } });
            h.send({ t: 'unload', ...id });
            t.equal((await h.call(now, 'search')).value, {});
        },
        发给旧实例的调用被丢弃: async t => {
            const old = h.load(plugin('search(){return 1}'));
            const now = h.load(plugin('search(){return 2}'));
            t.equal(await h.call(old, 'search'), undefined);
            t.equal((await h.call(now, 'search')).value, 2);
        },
        '卸载后定时器停、调用丢弃': async t => {
            const m = h.load(
                // 加载时从全局创建的也归它
                "(0,eval)('setInterval(()=>console.warn(1),10)');" +
                    plugin(
                        'search(){setInterval(()=>console.warn("tick"),10);setTimeout(()=>console.warn("tick"),5)}',
                    ),
            );
            await h.call(m, 'search');
            h.send({ t: 'unload', pid: m.pid, igen: m.igen });
            const from = h.messages.length;
            await h.tick(100);
            t.equal(h.messages.length, from);
            t.equal(await h.call(m, 'search'), undefined);
        },

        // ───── 返回值
        '返回值按 JSON 语义转成纯数据': async t => {
            t.equal(
                await evaluate(
                    '{a:undefined,b:()=>1,c:[undefined,Symbol()],d:new Date(0),e:NaN,f:new Map([[1,2]]),' +
                        "g:Object.create({inherited:1}),h:new String('s'),i:null,j:{toJSON(){return 'j'}},'__proto__x':1}",
                ),
                {
                    c: [null, null],
                    d: '1970-01-01T00:00:00.000Z',
                    e: null,
                    f: {},
                    g: {},
                    h: 's',
                    i: null,
                    j: 'j',
                    __proto__x: 1,
                },
            );
            t.equal(await evaluate('undefined'), undefined);
        },
        '__proto__ 键当普通数据': async t => {
            t.equal(
                await evaluate(
                    'Object.keys(JSON.parse(\'{"__proto__":{"x":1}}\'))',
                ),
                ['__proto__'],
            );
            const m = h.load(
                plugin(
                    'search(){return JSON.parse(\'{"__proto__":{"x":1}}\')}',
                ),
            );
            const { value } = await h.call(m, 'search');
            t.equal(Object.getPrototypeOf(Object.getPrototypeOf(value)), null);
            t.equal(Object.entries(value), [['__proto__', { x: 1 }]]);
        },
        '转不成纯数据时报 resultInvalid 和原因': async t => {
            const reasons = {
                '(()=>{var a={};a.a=a;return a})()': 'cycle',
                '({get x(){throw new Error("no")}})': 'getter',
                '10n': 'getter',
                '(()=>{var r={},c=r;for(var i=0;i<70;i++)c=c.n={};return r})()':
                    'depth',
                "'x'.repeat(17*1024*1024)": 'size',
                '(()=>{var a=[];a.length=4294967295;return a})()': 'size',
                // 每层引用两次同一个对象：展开后指数级增长
                '(()=>{var a={};for(var i=0;i<60;i++)a={l:a,r:a};return a})()':
                    'size',
                // 消息按实际写出的长度算：长数字、带长路径的二进制、大量空二进制
                'Array(8e5).fill(Number.MAX_VALUE)': 'size',
                "({['k'.repeat(16384)]:Array(1100).fill(new Uint8Array(1))})":
                    'size',
                'Array(3e5).fill(new Uint8Array(0))': 'size',
            };
            for (const [expression, reason] of Object.entries(reasons)) {
                const m = await evaluate(expression);
                t.equal([m.t, m.reason], ['resultInvalid', reason], expression);
            }
        },
        'maxAge: Infinity（永久有效）换成 -1': async t => {
            t.equal(await evaluate('{maxAge:Infinity,a:Infinity}'), {
                maxAge: -1,
                a: null,
            });
        },
        同一对象出现多次不算循环: async t => {
            t.equal(await evaluate('(()=>{var a={x:1};return [a,a]})()'), [
                { x: 1 },
                { x: 1 },
            ]);
        },
        二进制单独列出路径: async t => {
            const m = h.load(
                plugin(
                    "search(){return {a:[new Uint8Array([1,2,3]).subarray(1),new ArrayBuffer(2)],b:Buffer.from('hi')}}",
                ),
            );
            const r = await h.call(m, 'search');
            t.equal(r.value, { a: [null, null], b: null });
            t.equal(
                r.binaries.map(b => b.path),
                [['a', '0'], ['a', '1'], ['b']],
            );
            const bytes = r.binary
                ? r.binaries.map(b => [
                      b.type,
                      ...new Uint8Array(r.binary, b.offset, b.length),
                  ])
                : r.binaries.map(b => [
                      Object.prototype.toString.call(b.data).slice(8, -1),
                      ...new Uint8Array(b.data.buffer || b.data),
                  ]);
            t.equal(bytes, [
                ['Uint8Array', 2, 3],
                ['ArrayBuffer', 0, 0],
                ['Uint8Array', 104, 105],
            ]);
        },

        // ───── env / process
        'env 的字段、只读能力与语言推送': async t => {
            const m = h.load(
                plugin(
                    'search(){return [env.os,env.appVersion,env.lang,env.capabilities.structuredLyric,env.getUserVariables(),env.userVariables]},' +
                        "getLyric(){env.lang='xx';env.capabilities={};return [env.lang,env.capabilities.structuredLyric]}",
                ),
                { vars: { k: 'v' } },
            );
            t.equal((await h.call(m, 'search')).value, [
                'android',
                '1.1.0',
                'zh-CN',
                true,
                { k: 'v' },
                { k: 'v' },
            ]);
            h.send({ t: 'env', lang: 'en-US' });
            h.send({ t: 'vars', pid: m.pid, igen: m.igen, vars: { k: 'w' } });
            t.equal((await h.call(m, 'search')).value.slice(2), [
                'en-US',
                true,
                { k: 'w' },
                { k: 'w' },
            ]);
            t.equal((await h.call(m, 'getLyric')).value, ['xx', true]);
            h.send({ t: 'env', lang: 'zh-CN' });
        },
        'process：包装参数与全局各一份': async t => {
            t.equal(
                await evaluate(
                    "[process.platform,process.version,process.env===env,(0,eval)('JSON.stringify(process)'),typeof process.env.AG_DEBUG]",
                ),
                ['android', '1.1.0', true, '{"env":{}}', 'undefined'],
            );
        },
        'ensurePluginInitialized 在加载完成后兑现': async t => {
            const from = h.messages.length;
            h.load(
                "process.ensurePluginInitialized.then(()=>console.warn('ready'));" +
                    plugin(''),
            );
            t.equal(
                h.messages.slice(from).some(m => m.t === 'log'),
                false,
            );
            await h.flush();
            t.equal(h.last('log').args, ['ready']);
        },

        // ───── require
        'require 白名单都能取到，未知模块抛错': async t => {
            const names = [
                'axios',
                'cheerio',
                'crypto-js',
                'dayjs',
                'big-integer',
                'qs',
                'he',
                'webdav',
                '@react-native-cookies/cookies',
                'musicfree/storage',
            ];
            t.equal(
                await evaluate(
                    `${JSON.stringify(
                        names,
                    )}.map(n=>{var m=require(n);return m===require(n)&&!!m.default})`,
                ),
                names.map(() => true),
            );
            t.equal(
                (await evaluate("require('fs')")).message,
                '[plugin] 不支持的模块: fs',
            );
            t.equal((await evaluate("require('constructor')")).t, 'error');
            t.equal(await evaluate('require===__musicfree_require'), true);
        },
        库能正常工作: async t => {
            t.equal(
                await evaluate(
                    "[require('cheerio').load('<ul><li class=a>x</li><li>y</li></ul>')('li').eq(1).text()," +
                        "require('crypto-js').MD5('a').toString(),require('dayjs')(0).valueOf()," +
                        "require('big-integer')(2).pow(100).toString(),require('qs').stringify({a:[1,2]})," +
                        "require('he').decode('&lt;&#20013;'),typeof require('webdav').createClient]",
                ),
                [
                    'y',
                    '0cc175b9c0f1b6a831c399e269772661',
                    0,
                    '1267650600228229401496703205376',
                    'a%5B0%5D=1&a%5B1%5D=2',
                    '<中',
                    'function',
                ],
            );
        },
        '共享库同一份，axios / webdav / 存储按插件': async t => {
            const code = plugin(
                "search(){return globalThis.seen=globalThis.seen||[],seen.push([...['dayjs','axios','webdav','musicfree/storage'].map(n=>require(n)),require('axios').AxiosError]),seen.length<2?0:seen[0].map((m,i)=>m===seen[1][i])}",
            );
            const a = h.load(code, { pid: 21 });
            const b = h.load(code, { pid: 22 });
            await h.call(a, 'search');
            t.equal((await h.call(b, 'search')).value, [
                true,
                false,
                false,
                false,
                true,
            ]);
        },
        'axios 实例：默认超时、静态成员、create 继承': async t => {
            t.equal(
                await evaluate(
                    "(()=>{var a=require('axios');a.defaults.headers.common['X-A']='1';a.defaults.timeout=9;var c=a.create({baseURL:'http://x'});" +
                        "return [c.defaults.timeout,c.defaults.headers.common['X-A'],c.defaults.baseURL,typeof c.create,typeof a.CancelToken.source," +
                        "a.isCancel(new a.CanceledError()),a.default===a,new a.AxiosError('m','C').name,a.getUri({url:'/p',params:{q:1}})]})()",
                ),
                [
                    9,
                    '1',
                    'http://x',
                    'function',
                    'function',
                    true,
                    true,
                    'AxiosError',
                    '/p?q=1',
                ],
            );
            t.equal(await evaluate("require('axios').defaults.timeout"), 2000);
        },

        // ───── 存储
        '存储：读快照、写入逐条上报、值转字符串': async t => {
            const m = h.load(
                "var s=require('musicfree/storage');" +
                    plugin(
                        "search(){s.setItem('n',1);s.removeItem('a');s.removeItem('没有');s.setItem('b','old');return [s.getItem('a'),s.getItem('b'),s.getItem('n'),s===require('@musicfree/storage')]}",
                    ),
                { storage: { a: '1', b: 'old' } },
            );
            const from = h.messages.length;
            t.equal((await h.call(m, 'search')).value, [
                null,
                'old',
                '1',
                true,
            ]);
            t.equal(
                h.messages
                    .slice(from)
                    .filter(x => x.t === 'storage')
                    .map(x => [x.scope, x.op, x.key, x.value]),
                [
                    ['local', 'set', 'n', '1'],
                    ['local', 'remove', 'a', undefined],
                ],
            );
        },
        'storage.session 独立于持久存储': async t => {
            const m = h.load(
                plugin(
                    "search(){var s=require('musicfree/storage');s.session.setItem('k','2');return [s.getItem('k'),s.session.getItem('k'),s.session.getItem('p')]}",
                ),
                { storage: { k: '1' }, session: { p: '3' } },
            );
            t.equal((await h.call(m, 'search')).value, ['1', '2', '3']);
            t.equal(h.last('storage').scope, 'session');
        },
        '超过上限的写入不生效、记日志、不抛错': async t => {
            const m = h.load(
                plugin(
                    "search(){var s=require('musicfree/storage').session,k=1024*1024;s.setItem('a','x'.repeat(k-9));var ok=s.getItem('a').length;" +
                        "s.setItem('a','x'.repeat(k-8));s.setItem('b','');var kept=[s.getItem('a').length===ok,s.getItem('b')];s.setItem('a','y');s.setItem('b','z');return [ok,...kept,s.getItem('b')]}",
                ),
            );
            const from = h.messages.length;
            // {"a":"…"} 正好 1 MB：8 个符号字符 + 值
            t.equal((await h.call(m, 'search')).value, [
                1024 * 1024 - 9,
                false,
                null,
                'z',
            ]);
            t.equal(
                h.messages.slice(from).filter(x => x.t === 'log').length,
                1,
            );
        },

        '持久存储上限 10 MB，按 UTF-8 算': async t => {
            const m = h.load(
                plugin(
                    // {"a":"…"}：8 个符号字符 + 值；「中」占 3 字节
                    "search(){var s=require('musicfree/storage'),n=10*1024*1024-8,r=n%3;s.setItem('a','中'.repeat((n-r)/3)+'x'.repeat(r+1));var over=s.getItem('a');s.setItem('a','中'.repeat((n-r)/3)+'x'.repeat(r));return [over,s.getItem('a').length>0]}",
                ),
            );
            t.equal((await h.call(m, 'search')).value, [null, true]);
        },

        // ───── 定时器与执行顺序
        '执行顺序 sync > immediate > promise > microtask > timeout0':
            async t => {
                const m = h.load(
                    "var o=[];setTimeout(()=>o.push('timeout0'),0);setImmediate(()=>o.push('immediate'));Promise.resolve().then(()=>o.push('promise'));queueMicrotask(()=>o.push('microtask'));o.push('sync');" +
                        plugin('search(){return o}'),
                );
                await h.tick(0);
                t.equal((await h.call(m, 'search')).value, [
                    'sync',
                    'immediate',
                    'promise',
                    'microtask',
                    'timeout0',
                ]);
            },
        '定时器返回数字，能清除，参数透传，间隔重复': async t => {
            const m = h.load(
                "var o=[];var a=setTimeout(()=>o.push('no'),5);clearTimeout(a);setTimeout((x,y)=>o.push(x+y),5,1,2);" +
                    "var n=0,i=setInterval(()=>{o.push('i');if(++n===3)clearInterval(i)},10);var im=setImmediate(()=>o.push('no'));clearImmediate(im);clearTimeout();clearTimeout(null);" +
                    plugin('search(){return [typeof a,typeof im,o]}'),
            );
            await h.tick(100);
            t.equal((await h.call(m, 'search')).value, [
                'number',
                'number',
                [3, 'i', 'i', 'i'],
            ]);
        },
        定时器回调抛错只记日志: async t => {
            for (const start of [
                'setTimeout',
                'setImmediate',
                'queueMicrotask',
            ]) {
                const m = h.load(
                    `${start}(()=>{throw new Error('炸了 ${start}')},1);` +
                        plugin('search(){return 1}'),
                );
                await h.tick(5);
                const log = h.last('log');
                t.equal(
                    [log.pid, log.igen, log.level, log.args[0].includes(start)],
                    [m.pid, m.igen, 'error', true],
                );
                t.equal((await h.call(m, 'search')).value, 1);
            }
        },
        '卸载、加载失败后，加载期经全局起的定时器也停': async t => {
            const top =
                "(0,eval)('setInterval(()=>console.warn(\\'还在跑\\'),0)');";
            const m = h.load(top + plugin(''), { pid: 33 });
            await h.tick(9);
            t.equal(h.last('log').args, ['还在跑']);
            h.send({ t: 'unload', pid: m.pid, igen: m.igen });
            h.load(`${top}throw new Error('坏')`, { pid: 34 });
            const from = h.messages.length;
            await h.tick(50);
            t.equal(h.messages.slice(from), []);
        },
        坑位级全局归属当前片段的发起者: async t => {
            const code = plugin(
                'search(){(0,eval)(\'setTimeout(()=>console.warn("来自全局"),1)\')}',
            );
            const a = h.load(code, { pid: 31 });
            h.load(code, { pid: 32 });
            await h.call(a, 'search');
            await h.tick(5);
            t.equal(
                [h.last('log').pid, h.last('log').args],
                [31, ['来自全局']],
            );
        },
    });
})(contractHost, contractKit);
