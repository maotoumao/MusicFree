/** 契约用例：插件写错、返回怪东西、在不该的时候发请求，都要有结果且不留下东西 */
(function (h, { plugin, evaluate }) {
    const AXIOS = "var axios=require('axios');";
    const load = (body, prefix = AXIOS, options) =>
        h.load(prefix + plugin(body), options);
    const count = type => h.messages.filter(m => m.t === type).length;

    Object.assign(contractCases, {
        '[健壮] 返回值按内存占用设限': async t => {
            const invalid = {
                // 21 层、每层引用两次：展开成两百万个数组
                '(()=>{var x={};for(var i=0;i<21;i++)x=[x,x];return x})()':
                    'size',
                'Array(4000000).fill(NaN)': 'size',
                'Array(96000).fill(new Uint8ClampedArray(100))': 'size',
                'Array(100000).fill(new Uint8Array(0))': 'size',
            };
            for (const [expression, reason] of Object.entries(invalid)) {
                const m = await evaluate(expression);
                t.equal([m.t, m.reason], ['resultInvalid', reason], expression);
            }
            t.equal(
                (await evaluate('Array(20000).fill({id:1,a:[{n:1}]})')).length,
                20000,
            );
        },
        '[健壮] 二进制返回值不受插件改写影响': async t => {
            const run = async expression => {
                const m = load(`search(){return ${expression}}`, '');
                const r = await h.call(m, 'search');
                return [r.t, r.binaries && r.binaries.length];
            };
            for (const expression of [
                '(()=>{var b=new ArrayBuffer(1);b.slice=()=>b;return [b,b]})()',
                "(()=>{var u=new Uint8Array(8);Object.defineProperty(u,Symbol.toStringTag,{value:'Array'});return [u,1,u]})()",
                '(()=>{var b=new ArrayBuffer(1);b.slice=()=>new ArrayBuffer(9000000);return [b,b]})()',
            ])
                t.equal(await run(expression), ['result', 2], expression);
        },
        '[健壮] 日志和错误里的怪对象不影响调用结果': async t => {
            t.equal(await evaluate("(console.warn({toJSON(){}}),'ok')"), 'ok');
            const m = load(
                "search(){throw Object.assign(function(){},{toString(){throw new Error('bad')}})},getLyric(){throw undefined}",
                '',
            );
            const { t: type, name, message } = await h.call(m, 'search');
            t.equal(
                [type, name, message],
                ['error', 'Error', 'unknown plugin error'],
            );
            t.equal((await h.call(m, 'getLyric')).message, 'undefined');
            const reader = load(
                "search(){return new Promise(r=>{var f=new FileReader();f.onloadstart=()=>{throw {toJSON(){}}};f.onloadend=()=>r(f.result);f.readAsText(new Blob(['abc']))})}",
                '',
            );
            await h.call(reader, 'search');
            await h.tick(1);
            t.equal(h.result().value, 'abc');
        },
        '[健壮] 改写 JSON.parse 不影响接收宿主消息': async t => {
            const m = load(
                "search(){var p=JSON.parse;JSON.parse=()=>({t:'none'});return fetch('http://a').then(r=>r.text()).finally(()=>{JSON.parse=p})}",
                '',
            );
            const [r] = await h.request(m, 'search');
            await h.reply(r, { body: 'ok' });
            t.equal(h.result().value, 'ok');
        },
        '[健壮] 在途请求体合计有上限，结束后让出': async t => {
            const m = load(
                "search(n){var body='x'.repeat(16<<20);return Promise.all(Array.from({length:n},()=>fetch('http://a',{method:'POST',body}).then(()=>'ok',e=>e.message)))}",
                '',
            );
            const first = await h.request(m, 'search', [3], 2);
            for (const r of first) await h.reply(r);
            t.equal(h.result().value, ['ok', 'ok', 'Network request failed']);
            const again = await h.request(m, 'search', [2], 2);
            for (const r of again) await h.reply(r);
            t.equal(h.result().value, ['ok', 'ok']);
        },
        '[健壮] 加载失败后不再发请求、起定时器': async t => {
            const [requests, logs] = [count('request'), count('log')];
            const m = h.load(
                AXIOS +
                    "axios.get('http://a');Promise.resolve().then(()=>{setInterval(()=>console.warn('tick'),10);setImmediate(()=>console.warn('im'))});throw new Error('x')",
                { pid: 60 },
            );
            t.equal(m.t, 'loadError');
            await h.tick(50);
            t.equal([count('request'), count('log')], [requests, logs]);
        },
        '[健壮] validateStatus 抛错时请求照样结束': async t => {
            const m = load(
                "search(){return axios.get('http://a',{validateStatus(){throw new Error('bad status')}})},getLyric(){return axios.get('http://a',{validateStatus:true})},getAlbumInfo(){return axios.get('http://a',{adapter:'fetch',validateStatus(){throw new Error('bad status')}})}",
            );
            for (const [method, name] of [
                ['search', 'Error'],
                ['getLyric', 'TypeError'],
                ['getAlbumInfo', 'Error'],
            ]) {
                const [r] = await h.request(m, method);
                await h.reply(r);
                t.equal([h.result().t, h.result().name], ['error', name]);
            }
        },
        '[健壮] 请求的数字参数只发有效值': async t => {
            const m = load(
                "search(o){return axios.get('http://a',o)},getLyric(){return axios.get('http://a',{maxContentLength:Infinity,timeout:Infinity,maxRedirects:Infinity,family:1n})},getAlbumInfo(){return axios.get('http://a',{maxRedirects:()=>1})},getArtistWorks(){return new Promise(r=>{var x=new XMLHttpRequest({rid:1000,kind:'axios'});x.onload=()=>r('ok');x.open('GET','http://a');x.timeout=-5;x.send()})}",
            );
            const sent = async (...args) => {
                const [r] = await h.request(m, ...args);
                return [
                    r.maxRedirects,
                    r.maxContentLength,
                    r.family,
                    r.timeout,
                ];
            };
            const none = [undefined, undefined, undefined];
            t.equal(
                await sent('search', [
                    { maxRedirects: '5', maxContentLength: '9', family: 'x' },
                ]),
                [...none, 2000],
            );
            t.equal(
                await sent('search', [{ maxContentLength: 0, family: 6 }]),
                [undefined, 0, 6, 2000],
            );
            t.equal(await sent('getLyric'), [...none, 0]);
            t.equal(await sent('getAlbumInfo'), [...none, 2000]);
            const [r] = await h.request(m, 'getArtistWorks');
            t.equal([r.kind, r.timeout], ['xhr', 0]);
            await h.reply(r);
            t.equal(h.result().value, 'ok');
        },
        '[健壮] 对不上实例的响应不生效': async t => {
            const m = load(
                "search(){return axios.get('http://a').then(r=>r.status)}",
            );
            const [r] = await h.request(m, 'search');
            await h.reply({ ...r, igen: r.igen + 1 }, { status: 201 });
            t.equal(h.result(), undefined);
            await h.reply(r, { status: 202 });
            t.equal(h.result().value, 202);
        },
        '[健壮] 监听器里取消或重开': async t => {
            const m = load(
                "search(){return new Promise(res=>{var x=new XMLHttpRequest(),o=[];['load','abort','loadend'].forEach(n=>x.addEventListener(n,()=>{o.push(n);if(n==='loadend')res([o,x.status,x.readyState])}));x.onreadystatechange=()=>{if(x.readyState===2)x.abort()};x.open('GET','http://a');x.send()})}," +
                    "getLyric(){return new Promise(res=>{var x=new XMLHttpRequest(),n=0;x.onreadystatechange=()=>{if(x.readyState===4&&!n++){x.open('GET','http://b');x.send()}};x.onload=()=>res([n,x.responseText]);x.open('GET','http://a');x.send()})}",
                '',
            );
            let [r] = await h.request(m, 'search');
            await h.reply(r);
            t.equal(h.result().value, [['abort', 'loadend'], 0, 4]);
            [r] = await h.request(m, 'getLyric');
            await h.reply(r, { body: '1' });
            r = h.last('request');
            t.equal(r.url, 'http://b');
            await h.reply(r, { body: '2' });
            t.equal(h.result().value, [2, '2']);
        },
        '[健壮] FormData 拒绝 { uri }': async t => {
            t.equal(
                await evaluate(
                    "(()=>{try{new FormData().append('f',{uri:'file:///a',name:'a'})}catch(e){return e.name}})()",
                ),
                'TypeError',
            );
        },

        // ───── 插件自己指定 adapter
        '[网络] axios 显式 adapter 与默认一致': async t => {
            const m = load(
                "search(a){return axios.create({adapter:a}).get('http://a',{maxRedirects:0,maxContentLength:99,headers:{cookie:'a=1'},onDownloadProgress(){}}).then(r=>[r.data,r.headers['x-set-cookie']])},getLyric(){return axios.get('http://a',{adapter:'fetch',withCredentials:false})},getAlbumInfo(){return axios.get('http://a',{adapter:'fetch',maxContentLength:1}).catch(e=>e.code)},getArtistWorks(){return axios.get('http://a',{headers:{Cookie:''},adapter:c=>Promise.resolve({data:c.withCredentials,status:200,headers:{},config:c})}).then(r=>r.data)}",
                AXIOS,
                { pid: 61 },
            );
            const body = '{"ok":1}';
            const bytes = new TextEncoder().encode(body).buffer;
            for (const adapter of ['xhr', ['http', 'xhr', 'fetch']]) {
                const [r] = await h.request(m, 'search', [adapter]);
                t.equal(
                    [r.pid, r.kind, r.maxRedirects, r.withCredentials],
                    [61, 'axios', 0, false],
                );
                await h.reply(r, { body, headers: { 'set-cookie': ['b=2'] } });
                t.equal(h.result().value, [{ ok: 1 }, ['b=2']]);
            }
            let [r] = await h.request(m, 'search', ['fetch']);
            t.equal([r.pid, r.kind, r.withCredentials], [61, 'fetch', false]);
            await h.reply(r, { body: bytes });
            t.equal(h.result().value[0], { ok: 1 });
            [r] = await h.request(m, 'getLyric');
            t.equal(r.withCredentials, false);
            [r] = await h.request(m, 'getAlbumInfo');
            t.equal(r.withCredentials, true);
            await h.reply(r, { body: bytes });
            t.equal(h.result().value, 'ERR_BAD_RESPONSE');
            t.equal((await h.call(m, 'getArtistWorks')).value, false);
        },
        '[网络] 进度在完成时给一次': async t => {
            const m = load(
                "search(){var p=[];return axios.post('http://a','abc',{onUploadProgress:e=>p.push(e.loaded),onDownloadProgress:e=>p.push([e.loaded,e.total])}).then(()=>p)}",
            );
            const [r] = await h.request(m, 'search');
            await h.reply(r, {
                body: 'abcd',
                headers: { 'content-length': '4' },
            });
            t.equal(h.result().value, [3, [4, 4]]);
        },
        '[网络] XHR 同名头合并、json 只解析一次': async t => {
            const m = load(
                "search(){return new Promise(res=>{var x=new XMLHttpRequest();x.onload=()=>res(x.response===x.response);x.open('GET','http://a');x.responseType='json';x.setRequestHeader('X-A','1');x.setRequestHeader('x-a','2');x.send()})}",
                '',
            );
            const [r] = await h.request(m, 'search');
            t.equal(r.headers['x-a'], '1, 2');
            await h.reply(r, { body: '{"a":1}' });
            t.equal(h.result().value, true);
        },
        '[网络] Request 发送后即已读，clone 后可再用': async t => {
            const m = load(
                "async search(){var q=new Request('http://a',{method:'POST',body:'abc'}),c=q.clone();var r=await fetch(q);var d=r.clone();var a=await r.arrayBuffer();new Uint8Array(a)[0]=0;return [q.bodyUsed,q.signal.aborted,q.headers.get('content-type'),q.credentials,await c.text(),await d.text(),r.bodyUsed]}",
                '',
            );
            const [r] = await h.request(m, 'search');
            await h.reply(r, { body: new TextEncoder().encode('xyz').buffer });
            t.equal(h.result().value, [
                true,
                false,
                'text/plain;charset=UTF-8',
                'same-origin',
                'abc',
                'xyz',
                true,
            ]);
        },
    });
})(contractHost, contractKit);
