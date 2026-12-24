/** 契约用例：axios / fetch / XHR 怎么变成请求、响应和错误怎么还给插件 */
(function (h, { plugin }) {
    const AXIOS = "var axios=require('axios');";
    const load = (body, prefix = AXIOS, options) =>
        h.load(prefix + plugin(body), options);
    // 把 axios 错误里插件会看的字段取出来
    const CAUGHT =
        '.then(r=>r.data,e=>({name:e.name,code:e.code,message:e.message,status:e.response&&e.response.status,cancel:axios.isCancel(e),cause:e.cause&&e.cause.message}))';
    const text = buffer => String.fromCharCode(...new Uint8Array(buffer));

    Object.assign(contractCases, {
        // ───── axios
        '[网络] axios 请求字段': async t => {
            const m = load(
                "search(){return axios.post('/p?x=1',{a:1},{baseURL:'http://a.com/v',params:{q:'中'},headers:{'X-A':'1'},auth:{username:'u',password:'p'},maxRedirects:0,maxContentLength:9,family:4}).then(r=>[r.data,r.status,r.statusText,r.headers['x-b'],r.request.responseURL,r.request.res.responseUrl])}",
            );
            const [r] = await h.request(m, 'search');
            t.equal(
                [r.kind, r.method, r.url, r.body, r.timeout, r.responseType],
                [
                    'axios',
                    'POST',
                    'http://a.com/v/p?x=1&q=%E4%B8%AD',
                    '{"a":1}',
                    2000,
                    'text',
                ],
            );
            t.equal(
                [
                    r.maxRedirects,
                    r.maxContentLength,
                    r.family,
                    r.withCredentials,
                ],
                [0, 9, 4, true],
            );
            t.equal(r.headers, {
                accept: 'application/json, text/plain, */*',
                'content-type': 'application/json',
                'x-a': '1',
                authorization: 'Basic dTpw',
            });
            await h.reply(r, {
                status: 201,
                statusText: 'Created',
                headers: { 'x-b': '2' },
                body: '{"ok":true}',
                finalUrl: 'http://b.com/',
            });
            t.equal(h.last('responseAck').rid, r.rid);
            t.equal(h.result().value, [
                { ok: true },
                201,
                'Created',
                '2',
                'http://b.com/',
                'http://b.com/',
            ]);
        },
        '[网络] axios set-cookie 逐条，x-set-cookie 连成一串': async t => {
            const m = load(
                "search(){return axios.get('http://a').then(r=>[r.headers['set-cookie'],r.headers['x-set-cookie']])},getLyric(){return axios.get('http://a').catch(e=>e.response.headers['x-set-cookie'])}",
            );
            const cookies = [
                'a=1; Expires=Wed, 21 Oct 2099 07:28:00 GMT',
                'b=2',
            ];
            let [r] = await h.request(m, 'search');
            await h.reply(r, { headers: { 'set-cookie': cookies } });
            t.equal(h.result().value, [cookies, [cookies.join(', ')]]);
            [r] = await h.request(m, 'getLyric');
            await h.reply(r, {
                status: 500,
                headers: { 'set-cookie': cookies },
            });
            t.equal(h.result().value, [cookies.join(', ')]);
        },
        '[网络] axios 错误码与原文': async t => {
            const m = load(`search(){return axios.get('http://a')${CAUGHT}}`);
            const run = async response => {
                const [r] = await h.request(m, 'search');
                await h.reply(r, response);
                const { name, code, message, status, cause } = h.result().value;
                return [name, code, message, status, cause];
            };
            t.equal(
                await run({
                    code: 'ERR_NETWORK',
                    message: 'Network Error',
                    cause: 'ECONNREFUSED',
                }),
                [
                    'AxiosError',
                    'ERR_NETWORK',
                    'Network Error',
                    undefined,
                    'ECONNREFUSED',
                ],
            );
            t.equal(
                await run({
                    code: 'ERR_BAD_RESPONSE',
                    message: 'maxContentLength size of 9 exceeded',
                }),
                [
                    'AxiosError',
                    'ERR_BAD_RESPONSE',
                    'maxContentLength size of 9 exceeded',
                    undefined,
                    undefined,
                ],
            );
            t.equal(
                (
                    await run({
                        code: 'ERR_FR_TOO_MANY_REDIRECTS',
                        message: 'Maximum number of redirects exceeded',
                    })
                )[1],
                'ERR_FR_TOO_MANY_REDIRECTS',
            );
            t.equal(await run({ status: 404 }), [
                'AxiosError',
                'ERR_BAD_REQUEST',
                'Request failed with status code 404',
                404,
                undefined,
            ]);
            t.equal((await run({ status: 503 }))[1], 'ERR_BAD_RESPONSE');
        },
        '[网络] maxRedirects: 0 的 3xx 交给 validateStatus（短链写法）':
            async t => {
                const m = load(
                    "search(){return axios.get('http://a.test/x',{maxRedirects:0,validateStatus:s=>s>=200&&s<400}).then(r=>r.headers.location)},getLyric(){return axios.get('http://a.test/x',{maxRedirects:0}).catch(e=>e.response.headers.location)}",
                );
                for (const method of ['search', 'getLyric']) {
                    const [r] = await h.request(m, method);
                    t.equal(r.maxRedirects, 0);
                    await h.reply(r, {
                        status: 302,
                        headers: { location: 'http://b' },
                    });
                    t.equal(h.result().value, 'http://b');
                }
            },
        '[网络] axios 取消：signal 与 CancelToken，迟到的响应只确认':
            async t => {
                const m = load(
                    `search(){var c=new AbortController();setTimeout(()=>c.abort(),5);return axios.get('http://a',{signal:c.signal})${CAUGHT}},` +
                        `getLyric(){var s=axios.CancelToken.source();setTimeout(()=>s.cancel('停'),5);return axios.get('http://a',{cancelToken:s.token})${CAUGHT}}`,
                );
                for (const [method, message] of [
                    ['search', 'canceled'],
                    ['getLyric', '停'],
                ]) {
                    const [r] = await h.request(m, method);
                    await h.tick(10);
                    t.equal(h.last('abort').rid, r.rid);
                    const { value } = h.result();
                    t.equal(
                        [value.code, value.message, value.cancel],
                        ['ERR_CANCELED', message, true],
                    );
                    await h.reply(r, {});
                    t.equal(h.last('responseAck').rid, r.rid);
                }
            },
        '[网络] axios 请求体与二进制响应': async t => {
            const m = load(
                "search(k){var f=new FormData();f.append('a','1');f.append('f',new Blob(['hi'],{type:'text/x'}),'n\"1.txt');" +
                    "var d={form:f,bytes:new Uint8Array([1,2,3]).subarray(1),params:new URLSearchParams({a:'1 2'})}[k];" +
                    "return axios.post('http://a',d,{responseType:'arraybuffer'}).then(r=>[...new Uint8Array(r.data)])}",
            );
            let [r] = await h.request(m, 'search', ['form']);
            const type = r.headers['content-type'];
            const boundary = type.split('boundary=')[1];
            t.equal(type.split(';')[0], 'multipart/form-data');
            t.equal(
                text(r.body),
                `--${boundary}\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n` +
                    `--${boundary}\r\nContent-Disposition: form-data; name="f"; filename="n%221.txt"\r\nContent-Type: text/x\r\n\r\nhi\r\n--${boundary}--\r\n`,
            );
            t.equal(r.responseType, 'binary');
            await h.reply(r, { body: new Uint8Array([7, 8]).buffer });
            t.equal(h.result().value, [7, 8]);
            [r] = await h.request(m, 'search', ['bytes']);
            // axios 自己的行为：视图按整个底层 buffer 发
            t.equal([...new Uint8Array(r.body)], [1, 2, 3]);
            await h.reply(r, { body: new ArrayBuffer(0) });
            [r] = await h.request(m, 'search', ['params']);
            t.equal(
                [r.body, r.headers['content-type'].split(';')[0]],
                ['a=1+2', 'application/x-www-form-urlencoded'],
            );
            await h.reply(r, { body: new ArrayBuffer(0) });
        },
        '[网络] axios 拦截器、子实例和 defaults 生效': async t => {
            const m = load(
                "search(){return api.get('/x').then(r=>r)}",
                AXIOS +
                    "axios.defaults.headers.common.Referer='r';var api=axios.create({baseURL:'http://a',timeout:5000});" +
                    "api.interceptors.request.use(c=>(c.headers['X-I']='1',c));api.interceptors.response.use(r=>r.data.v);var ids=[axios.interceptors.request.use(x=>x)];",
            );
            const [r] = await h.request(m, 'search');
            t.equal(
                [r.url, r.timeout, r.headers['x-i'], r.headers.referer],
                ['http://a/x', 5000, '1', 'r'],
            );
            await h.reply(r, { body: '{"v":3}' });
            t.equal(h.result().value, 3);
            t.equal(
                (
                    await h.call(
                        load(
                            'search(){return axios.interceptors.request.use(x=>x)}',
                        ),
                        'search',
                    )
                ).value,
                1,
            );
        },
        '[网络] 拦截器把 headers 换成普通对象也照常发出': async t => {
            const m = load(
                "search(){return axios.get('http://a').then(r=>r.data)}",
                AXIOS +
                    "axios.interceptors.request.use(c=>{c.headers={...c.headers,'X-I':'1',Cookie:'a=1'};return c});",
            );
            const [r] = await h.request(m, 'search');
            t.equal(
                [r.headers['x-i'], r.headers.cookie, r.withCredentials],
                ['1', 'a=1', false],
            );
            await h.reply(r, { body: '3' });
            t.equal(h.result().value, 3);
        },
        '[网络] 并发请求按插件归属，互不串': async t => {
            const code =
                "search(q){return Promise.all([1,2].map(i=>axios.get('http://a/'+q+i))).then(rs=>rs.map(r=>r.data))}";
            const a = load(code, AXIOS, { pid: 41 });
            const b = load(code, AXIOS, { pid: 42 });
            const ra = await h.request(a, 'search', ['a'], 2);
            const rb = await h.request(b, 'search', ['b'], 2);
            t.equal(
                [...ra, ...rb].map(r => [r.pid, r.url]),
                [
                    [41, 'http://a/a1'],
                    [41, 'http://a/a2'],
                    [42, 'http://a/b1'],
                    [42, 'http://a/b2'],
                ],
            );
            for (const r of [rb[1], ra[0], rb[0], ra[1]])
                await h.reply(r, { body: r.url });
            const results = h.messages.filter(m => m.t === 'result').slice(-2);
            t.equal(
                results.map(m => [m.pid, m.value]),
                [
                    [42, ['http://a/b1', 'http://a/b2']],
                    [41, ['http://a/a1', 'http://a/a2']],
                ],
            );
        },
        '[网络] 卸载后在途请求的响应只确认，不再执行插件代码': async t => {
            const m = load(
                "search(){return axios.get('http://a').then(()=>console.warn('跑了'))}",
            );
            const [r] = await h.request(m, 'search');
            h.send({ t: 'unload', pid: m.pid, igen: m.igen });
            const from = h.messages.length;
            await h.reply(r, {});
            t.equal(
                h.messages.slice(from).map(x => x.t),
                ['responseAck'],
            );
        },

        // ───── Cookie 策略
        '[网络] 手写 Cookie 且没指定凭据时不用 jar': async t => {
            const cases = {
                "axios.get(u,{headers:{Cookie:'a=1'}})": false,
                "axios.get(u,{headers:{cookie:'a=1'},withCredentials:true})": true,
                'axios.get(u,{withCredentials:false})': false,
                'axios.get(u,{headers:{Cookie:undefined}})': true,
                'fetch(u)': true,
                "fetch(u,{credentials:'omit'})": false,
                "fetch(u,{headers:{cookie:'a=1'}})": false,
                "fetch(u,{headers:{cookie:'a=1'},credentials:'include'})": true,
                "(()=>{var x=new XMLHttpRequest();x.open('GET',u);x.setRequestHeader('Cookie','a=1');x.send()})()": false,
            };
            for (const [expression, expected] of Object.entries(cases)) {
                const m = load(`search(){var u='http://a';${expression}}`);
                const [r] = await h.request(m, 'search');
                t.equal(r.withCredentials, expected, expression);
                if (/a=1/.test(expression)) t.equal(r.headers.cookie, 'a=1');
            }
        },

        // ───── fetch
        '[网络] fetch 请求与响应': async t => {
            const m = load(
                "async search(){var r=await fetch('http://a/x',{method:'post',body:'中',headers:new Headers({'X-A':'1'})});var c=r.clone();" +
                    "return [r.ok,r.status,r.url,r.redirected,r.headers.get('Set-Cookie'),typeof r.headers.getSetCookie,await r.json(),await c.text(),r.bodyUsed,await r.text().catch(e=>e.name),r instanceof Response]}",
                '',
            );
            const [r] = await h.request(m, 'search');
            t.equal(
                [
                    r.kind,
                    r.method,
                    r.url,
                    r.body,
                    r.timeout,
                    r.responseType,
                    r.headers,
                ],
                [
                    'fetch',
                    'POST',
                    'http://a/x',
                    '中',
                    0,
                    'binary',
                    { 'x-a': '1', 'content-type': 'text/plain;charset=UTF-8' },
                ],
            );
            const body = new TextEncoder().encode('{"a":"中"}').buffer;
            await h.reply(r, {
                status: 404,
                headers: { 'set-cookie': ['a=1', 'b=2'] },
                body,
                finalUrl: 'http://b/',
            });
            t.equal(h.result().value, [
                false,
                404,
                'http://b/',
                false,
                'a=1, b=2',
                'undefined',
                { a: '中' },
                '{"a":"中"}',
                true,
                'TypeError',
                true,
            ]);
        },
        '[网络] fetch 失败与取消': async t => {
            const m = load(
                "search(){return fetch('http://a').catch(e=>[e.name,e.message])},getLyric(){var c=new AbortController();setTimeout(()=>c.abort(),1);return fetch('http://a',{signal:c.signal}).catch(e=>[e.name,e.code])},getAlbumInfo(){return fetch('http://a',{body:'x'}).catch(e=>e.name)}",
                '',
            );
            let [r] = await h.request(m, 'search');
            await h.reply(r, { code: 'ERR_NETWORK', message: 'Network Error' });
            t.equal(h.result().value, ['TypeError', 'Network request failed']);
            [r] = await h.request(m, 'getLyric');
            await h.tick(2);
            t.equal(
                [h.last('abort').rid, h.result().value],
                [r.rid, ['AbortError', 20]],
            );
            t.equal((await h.call(m, 'getAlbumInfo')).value, 'TypeError');
        },

        // ───── XHR
        '[网络] XHR 事件与字段': async t => {
            const m = load(
                "search(k){return new Promise(res=>{var x=new XMLHttpRequest(),o=[];x.onreadystatechange=()=>o.push(x.readyState);['load','error','abort','loadend'].forEach(n=>x.addEventListener(n,()=>o.push(n)));" +
                    "x.onloadend=()=>res([o,x.status,x.responseText,x.response,x.getResponseHeader('X-A'),x.getAllResponseHeaders()]);x.open('get','http://a');x.responseType=k||'';x.timeout=7;x.send()})}",
                '',
            );
            let [r] = await h.request(m, 'search', ['json']);
            t.equal([r.kind, r.method, r.timeout], ['xhr', 'GET', 7]);
            await h.reply(r, {
                headers: { 'x-a': '1', 'set-cookie': ['a', 'b'] },
                body: '[1]',
            });
            t.equal(h.result().value, [
                [1, 2, 3, 4, 'load', 'loadend'],
                200,
                '[1]',
                [1],
                '1',
                'x-a: 1\r\nset-cookie: a\r\nset-cookie: b\r\n',
            ]);
            [r] = await h.request(m, 'search');
            await h.reply(r, { code: 'ERR_NETWORK', message: 'Network Error' });
            t.equal(h.result().value, [
                [1, 4, 'error', 'loadend'],
                0,
                '',
                '',
                null,
                null,
            ]);
        },

        // ───── 库
        '[网络] webdav 用本插件的 fetch': async t => {
            const m = load(
                "search(){return client.getDirectoryContents('/').then(l=>l.map(f=>f.basename))}",
                "var client=require('webdav').createClient('http://dav',{username:'u',password:'p'});",
                { pid: 43 },
            );
            const [r] = await h.request(m, 'search');
            t.equal(
                [r.pid, r.kind, r.method, r.url, r.headers.authorization],
                [43, 'fetch', 'PROPFIND', 'http://dav/', 'Basic dTpw'],
            );
            const item = (href, extra) =>
                `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${extra}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
            const xml = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${item(
                '/',
                '<d:resourcetype><d:collection/></d:resourcetype>',
            )}${item(
                '/a.mp3',
                '<d:resourcetype/><d:getcontentlength>3</d:getcontentlength>',
            )}</d:multistatus>`;
            await h.reply(r, {
                status: 207,
                body: new TextEncoder().encode(xml).buffer,
            });
            t.equal(h.result().value, ['a.mp3']);
        },
        '[网络] 坑位级 fetch 归当前片段的发起者': async t => {
            const code = plugin('search(){(0,eval)(\'fetch("http://a")\')}');
            const a = h.load(code, { pid: 44 });
            h.load(code, { pid: 45 });
            const [r] = await h.request(a, 'search');
            t.equal(r.pid, 44);
        },
    });
})(contractHost, contractKit);
