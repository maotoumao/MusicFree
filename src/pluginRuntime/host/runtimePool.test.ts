import { RUNTIME_ID } from '../protocol';

import { RuntimePool } from './runtimePool';

import type { HostMessage, InstanceId, RuntimeMessage } from '../protocol';
import type { RuntimeFault, RuntimeListener } from './runtimeBridge';

type Load = Extract<HostMessage, { t: 'load' }>;
type Call = Extract<HostMessage, { t: 'call' }>;

/** 假运行时：记下宿主做了什么，由用例决定回什么 */
function setup() {
    let listener: RuntimeListener;
    let playing: string | undefined;
    const posted: { rt: number; message: HostMessage }[] = [];
    const opened: number[] = [];
    const closed: number[] = [];
    const granted = new Map<string, string>();
    const vars: Record<string, Record<string, string>> = {};
    /** 假的持久存储，按插件 */
    const logs: unknown[] = [];
    const changed: string[] = [];
    const disk: Record<string, Record<string, string>> = {};
    const clearedCookies: string[] = [];
    const host = {
        lang: 'zh-CN',
        broken: false,
        unreadable: false,
        tight: false,
    };
    const key = (rt: number, { pid, igen }: InstanceId) =>
        `${rt}/${pid}/${igen}`;
    const pool = new RuntimePool({
        bridge: {
            setListener: it => (listener = it),
            open: rt => {
                if (host.broken) throw new Error('打不开');
                opened.push(rt);
            },
            post: (rt, message) =>
                posted.push({
                    rt,
                    message: JSON.parse(JSON.stringify(message)),
                }),
            close: rt => closed.push(rt),
            grantNetwork: (rt, id, jar) => granted.set(key(rt, id), jar),
            revokeNetwork: (rt, id) => granted.delete(key(rt, id)),
            clearCookies: jar => clearedCookies.push(jar),
        },
        store: {
            read: platform => {
                if (host.unreadable) throw new Error('读不出来');
                return { ...disk[platform] };
            },
            set: (platform, k, value) => ((disk[platform] ??= {})[k] = value),
            remove: (platform, k) => delete disk[platform]?.[k],
            clear: platform => delete disk[platform],
        },
        getHostInfo: () => ({
            appVersion: '1.0.0',
            os: 'android',
            lang: host.lang,
            capabilities: {},
            verbose: false,
        }),
        getPlayingPlatform: () => playing,
        isMemoryTight: () => host.tight,
        onStatusChange: platform => changed.push(platform),
        onLog: (...log) => logs.push(log),
    });
    const flush = async () => {
        for (let i = 0; i < 10; i++) await null;
    };
    const register = (platform: string, hash = 'v1') =>
        pool.register({
            platform,
            hash,
            readSource: async () => `code:${platform}:${hash}`,
            getUserVariables: () => vars[platform] ?? {},
        });
    const find = <T extends HostMessage>(
        match: (message: HostMessage) => boolean,
    ) => {
        const found = posted.filter(it => match(it.message)).pop();
        if (!found) throw new Error('没有这条消息');
        return found as { rt: number; message: T };
    };
    const lastLoad = (platform: string) =>
        find<Load>(
            m => m.t === 'load' && m.code.startsWith(`code:${platform}:`),
        );
    const lastCall = () => find<Call>(m => m.t === 'call');
    const reply = (
        { rt, message }: { rt: number; message: Load | Call },
        answer: RuntimeMessage,
    ) => listener.onMessage(rt, message, answer);
    const fault = (
        { rt, message }: { rt: number; message: Load | Call },
        kind: RuntimeFault,
    ) => listener.onFault(rt, kind, message, kind);
    const pong = () => {
        const { rt, message } = find<Extract<HostMessage, { t: 'ping' }>>(
            m => m.t === 'ping',
        );
        listener.onMessage(rt, RUNTIME_ID, { t: 'pong', seq: message.seq });
    };
    const finish = async (platform: string) => {
        await flush();
        reply(lastLoad(platform), {
            t: 'loaded',
            meta: { platform },
            supportedMethods: ['search'],
        });
        await flush();
    };
    /** 登记并加载好 */
    const start = async (...platforms: string[]) => {
        for (const platform of platforms) {
            register(platform);
            const loaded = pool.load(platform, 'v1');
            await finish(platform);
            await loaded;
        }
    };
    const call = async (
        platform: string,
        args: unknown[] = [],
        hash = 'v1',
    ) => {
        const result = pool.call(platform, hash, 'search', args);
        result.catch(() => undefined);
        await flush();
        return { result, sent: lastCall() };
    };
    const count = (t: HostMessage['t']) =>
        posted.filter(it => it.message.t === t).length;
    return {
        pool,
        posted,
        opened,
        closed,
        granted,
        vars,
        disk,
        logs,
        changed,
        clearedCookies,
        host,
        flush,
        register,
        lastLoad,
        lastCall,
        reply,
        fault,
        pong,
        finish,
        start,
        call,
        count,
        setPlaying: (platform: string) => (playing = platform),
    };
}

const code = (value: string) => expect.objectContaining({ code: value });

test('首次调用才加载，并发调用只加载一次', async () => {
    const t = setup();
    t.register('a');
    expect(t.opened).toEqual([]);
    const both = [
        t.pool.call('a', 'v1', 'search', ['x']),
        t.pool.load('a', 'v1'),
    ];
    await t.finish('a');
    expect(t.count('load')).toBe(1);
    expect(t.posted.map(it => it.message.t)).toEqual(['init', 'load', 'call']);
    t.reply(t.lastCall(), {
        t: 'result',
        cid: t.lastCall().message.cid,
        value: [1],
        binaries: [],
    });
    await expect(both[0]).resolves.toEqual([1]);
    await expect(both[1]).resolves.toEqual({
        meta: { platform: 'a' },
        supportedMethods: ['search'],
    });
});

test('末尾的 undefined 参数不发给插件', async () => {
    const t = setup();
    await t.start('a');
    const { sent } = await t.call('a', [{ id: '1' }, undefined]);
    expect(sent.message.args).toEqual([{ id: '1' }]);
});

test('插件抛的错保留名称、文案和 code', async () => {
    const t = setup();
    await t.start('a');
    const { result, sent } = await t.call('a');
    t.reply(sent, {
        t: 'error',
        cid: sent.message.cid,
        name: 'AxiosError',
        message: 'Network Error',
        code: 'ERR_NETWORK',
    });
    await expect(result).rejects.toMatchObject({
        name: 'AxiosError',
        message: 'Network Error',
        code: 'ERR_NETWORK',
    });
});

test('冒用别的实例的 cid 不起作用', async () => {
    const t = setup();
    await t.start('a', 'b');
    const a = await t.call('a');
    const b = await t.call('b');
    const cid = a.sent.message.cid;
    t.reply(b.sent, { t: 'result', cid, value: 'forged', binaries: [] });
    t.reply(a.sent, { t: 'result', cid, value: 'real', binaries: [] });
    await expect(a.result).resolves.toBe('real');
});

test('第 5 个插件起与别人同住，避开正在播放的来源', async () => {
    const t = setup();
    await t.start('a', 'b', 'c', 'd');
    expect(new Set(t.opened).size).toBe(4);
    t.setPlaying('a');
    await t.start('e');
    expect(t.lastLoad('e').rt).toBe(t.lastLoad('b').rt);
    expect(t.opened).toHaveLength(4);
});

test('同时首次加载的插件各占一个坑位', async () => {
    const t = setup();
    ['a', 'b', 'c', 'd'].forEach(it => {
        t.register(it);
        t.pool.load(it, 'v1').catch(() => undefined);
    });
    await t.flush();
    expect(
        new Set(['a', 'b', 'c', 'd'].map(it => t.lastLoad(it).rt)).size,
    ).toBe(4);
});

test('同时加载的不超过 4 个，含探测', async () => {
    const t = setup();
    t.pool.probe('code:p:1').catch(() => undefined);
    ['a', 'b', 'c', 'd'].forEach(it => {
        t.register(it);
        t.pool.load(it, 'v1').catch(() => undefined);
    });
    await t.flush();
    expect(t.count('load')).toBe(4);
    await t.finish('p');
    expect(t.count('load')).toBe(5);
});

test('卡死：惹事的报 WATCHDOG，室友报重启并在下次调用时回原坑位重新加载', async () => {
    const t = setup();
    await t.start('a', 'b', 'c', 'd', 'e');
    const a = await t.call('a');
    const e = await t.call('e');
    expect(e.sent.rt).toBe(a.sent.rt);
    t.fault(a.sent, 'cpu');
    await expect(a.result).rejects.toEqual(code('WATCHDOG'));
    await expect(e.result).rejects.toEqual(code('RUNTIME_RESTARTED'));
    expect(t.closed).toContain(a.sent.rt);

    const again = t.pool.call('e', 'v1', 'search', []);
    again.catch(() => undefined);
    await t.finish('e');
    const { rt } = t.lastLoad('e');
    expect(rt).not.toBe(a.sent.rt);
    t.pool.load('a', 'v1').catch(() => undefined);
    await t.flush();
    expect(t.lastLoad('a').rt).toBe(rt);
});

test('连续卡死只记次数、照常可用，有一次调用成功或更新后清零；设备繁忙不计次', async () => {
    const t = setup();
    await t.start('a');
    for (const [kind, streak] of [
        ['stalled', 0],
        ['cpu', 1],
        ['cpu', 2],
        ['cpu', 3],
    ] as const) {
        const { sent } = await t.call('a');
        t.fault(sent, kind);
        expect(t.pool.failureStreakOf('a')).toBe(streak);
        t.pool.load('a', 'v1').catch(() => undefined);
        await t.finish('a');
    }
    expect(t.pool.refusalOf('a')).toBeUndefined();
    expect(t.changed).toEqual(['a', 'a', 'a']);

    // 插件自己抛错不算成功
    const failed = await t.call('a');
    const { cid } = failed.sent.message;
    t.reply(failed.sent, { t: 'error', cid, name: 'Error', message: 'x' });
    await expect(failed.result).rejects.toThrow('x');
    expect(t.pool.failureStreakOf('a')).toBe(3);

    const ok = await t.call('a');
    t.reply(ok.sent, {
        t: 'result',
        cid: ok.sent.message.cid,
        value: 1,
        binaries: [],
    });
    await expect(ok.result).resolves.toBe(1);
    expect(t.pool.failureStreakOf('a')).toBe(0);
    expect(t.changed).toHaveLength(4);

    t.fault((await t.call('a')).sent, 'cpu');
    expect(t.pool.failureStreakOf('a')).toBe(1);
    t.register('a', 'v2');
    expect(t.pool.failureStreakOf('a')).toBe(0);
});

test('加载超时：不再自动加载，室友照常重新加载', async () => {
    const t = setup();
    await t.start('b', 'c', 'd', 'e');
    const roommate = t.lastLoad('b');
    t.register('a');
    const loading = t.pool.load('a', 'v1');
    loading.catch(() => undefined);
    await t.flush();
    t.fault(t.lastLoad('a'), 'load');
    await expect(loading).rejects.toEqual(code('LOAD_TIMEOUT'));
    await expect(t.pool.load('a', 'v1')).rejects.toEqual(code('LOAD_TIMEOUT'));
    expect(t.lastLoad('a').rt).toBe(roommate.rt);
    const again = t.pool.load('b', 'v1');
    await t.finish('b');
    await expect(again).resolves.toMatchObject({ meta: { platform: 'b' } });
});

test('源码错误：不再重试，坑位让出来', async () => {
    const t = setup();
    t.register('a');
    const loading = t.pool.load('a', 'v1');
    loading.catch(() => undefined);
    await t.flush();
    const load = t.lastLoad('a');
    t.reply(load, {
        t: 'loadError',
        kind: 'source',
        name: 'SyntaxError',
        message: 'x',
    });
    await expect(loading).rejects.toEqual(code('SOURCE_ERROR'));
    expect(t.closed).toEqual([load.rt]);
    expect(t.granted.size).toBe(0);
});

test('加载出来的 platform 与登记的不符按源码错误处理', async () => {
    const t = setup();
    t.register('a');
    const loading = t.pool.load('a', 'v1');
    await t.flush();
    t.reply(t.lastLoad('a'), {
        t: 'loaded',
        meta: { platform: 'b' },
        supportedMethods: [],
    });
    await expect(loading).rejects.toEqual(code('SOURCE_ERROR'));
});

test('读源码失败可以重试', async () => {
    const t = setup();
    const readSource = jest
        .fn()
        .mockRejectedValueOnce(new Error('EIO'))
        .mockResolvedValue('code:a:v1');
    t.pool.register({
        platform: 'a',
        hash: 'v1',
        readSource,
        getUserVariables: () => ({}),
    });
    await expect(t.pool.load('a', 'v1')).rejects.toEqual(
        code('SOURCE_UNAVAILABLE'),
    );
    const again = t.pool.load('a', 'v1');
    await t.finish('a');
    await expect(again).resolves.toBeTruthy();
});

test('更新：在途调用立即结清，旧对象不能再用，新版本回原坑位', async () => {
    const t = setup();
    await t.start('a', 'b');
    const { result, sent } = await t.call('a');
    t.register('a', 'v2');
    await expect(result).rejects.toEqual(code('RUNTIME_RESTARTED'));
    await expect(t.pool.load('a', 'v1')).rejects.toEqual(
        code('RUNTIME_RESTARTED'),
    );
    t.pool.load('a', 'v2').catch(() => undefined);
    await t.flush();
    expect(t.lastLoad('a').rt).toBe(sent.rt);
    // 旧实例的迟到结果不认
    t.reply(sent, {
        t: 'result',
        cid: sent.message.cid,
        value: 1,
        binaries: [],
    });
});

test('同一份源码重新登记不影响正在用的实例', async () => {
    const t = setup();
    await t.start('a');
    const { result, sent } = await t.call('a');
    t.register('a');
    t.reply(sent, {
        t: 'result',
        cid: sent.message.cid,
        value: 'ok',
        binaries: [],
    });
    await expect(result).resolves.toBe('ok');
    expect(t.count('load')).toBe(1);
});

test('还在排队的插件被卸载：等的人立即得到回应，名额给下一个', async () => {
    const t = setup();
    ['a', 'b', 'c', 'd', 'e', 'f'].forEach(it => t.register(it));
    const loads = ['a', 'b', 'c', 'd', 'e', 'f'].map(it =>
        t.pool.load(it, 'v1'),
    );
    loads.forEach(it => it.catch(() => undefined));
    await t.flush();
    t.pool.remove('e');
    await expect(loads[4]).rejects.toEqual(code('RUNTIME_RESTARTED'));
    t.pool.remove('a');
    await t.flush();
    expect(t.lastLoad('f')).toBeTruthy();
    expect(t.count('load')).toBe(5);
});

test('卸载、停用：坑位里没有别的插件就关掉运行时', async () => {
    const t = setup();
    await t.start('a', 'b');
    t.pool.remove('a');
    expect(t.closed).toEqual([t.lastLoad('a').rt]);
    t.pool.setEnabled('b', false);
    expect(t.closed).toHaveLength(2);
    t.pool.load('b', 'v1').catch(() => undefined);
    await t.flush();
    expect(t.count('load')).toBe(3);
});

test('探测：不给 Cookie 罐和用户变量，拿到结果就销毁', async () => {
    const t = setup();
    t.vars.a = { token: 'secret' };
    const probing = t.pool.probe('code:a:x');
    await t.flush();
    const { rt, message } = t.lastLoad('a');
    expect(message.vars).toEqual({});
    expect([...t.granted.values()]).toEqual(['']);
    await t.finish('a');
    await expect(probing).resolves.toMatchObject({ meta: { platform: 'a' } });
    expect(t.closed).toEqual([rt]);
    expect(t.granted.size).toBe(0);
});

test('探测时卡死按加载超时算，不影响已装的同名插件', async () => {
    const t = setup();
    await t.start('a');
    const probing = t.pool.probe('code:p:x');
    await t.flush();
    t.fault(t.lastLoad('p'), 'cpu');
    await expect(probing).rejects.toEqual(code('LOAD_TIMEOUT'));
    await expect(t.pool.load('a', 'v1')).resolves.toBeTruthy();
});

test('用户变量：加载时下发，之后变化推送给已加载的实例', async () => {
    const t = setup();
    t.vars.a = { token: '1' };
    await t.start('a');
    expect(t.lastLoad('a').message.vars).toEqual({ token: '1' });
    t.vars.a = { token: '2' };
    t.pool.pushUserVariables('a');
    expect(t.posted.at(-1)?.message).toMatchObject({
        t: 'vars',
        vars: { token: '2' },
    });
});

test('宿主崩溃：全部报故障，可以重新加载', async () => {
    const t = setup();
    await t.start('a', 'b');
    const a = await t.call('a');
    const b = await t.call('b');
    t.fault(a.sent, 'crash');
    t.fault(b.sent, 'crash');
    await expect(a.result).rejects.toEqual(code('RUNTIME_FAULT'));
    await expect(b.result).rejects.toEqual(code('RUNTIME_FAULT'));
    t.pool.load('a', 'v1').catch(() => undefined);
    await t.flush();
    expect(t.count('load')).toBe(3);
});

test('宿主反复崩溃：有调用在跑的记一笔，闲着的不记', async () => {
    const t = setup();
    t.register('idle');
    t.register('busy');
    const crash = async (platform: string, isBusy: boolean) => {
        const loaded = t.pool.load(platform, 'v1');
        await t.finish(platform);
        await loaded;
        if (isBusy) await t.call(platform);
        t.fault(t.lastLoad(platform), 'crash');
    };
    for (let i = 0; i < 3; i++) await crash('idle', false);
    expect(t.pool.failureStreakOf('idle')).toBe(0);
    for (let i = 0; i < 2; i++) await crash('busy', true);
    expect(t.pool.failureStreakOf('busy')).toBe(2);

    // 还没加载完就崩的也算它的
    t.register('loading');
    for (let i = 0; i < 2; i++) {
        t.pool.load('loading', 'v1').catch(() => undefined);
        await t.flush();
        t.fault(t.lastLoad('loading'), 'crash');
    }
    expect(t.pool.failureStreakOf('loading')).toBe(2);
});

const write = (
    key: string,
    value: string,
    scope: 'local' | 'session' = 'local',
): RuntimeMessage => ({ t: 'storage', scope, op: 'set', key, value });

test('存储：写了就落盘，重建后带回；session 重建后还在，更新后清空，都不落盘', async () => {
    const t = setup();
    await t.start('a');
    t.reply(t.lastLoad('a'), write('k', '1'));
    t.reply(t.lastLoad('a'), write('gone', '1'));
    t.reply(t.lastLoad('a'), {
        t: 'storage',
        scope: 'local',
        op: 'remove',
        key: 'gone',
    });
    t.reply(t.lastLoad('a'), write('s', '2', 'session'));
    expect(t.disk).toEqual({ a: { k: '1' } });

    t.fault(t.lastLoad('a'), 'cpu');
    t.pool.load('a', 'v1').catch(() => undefined);
    await t.finish('a');
    expect(t.lastLoad('a').message).toMatchObject({
        storage: { k: '1' },
        session: { s: '2' },
    });

    t.register('a', 'v2');
    t.pool.load('a', 'v2').catch(() => undefined);
    await t.finish('a');
    expect(t.lastLoad('a').message).toMatchObject({
        storage: { k: '1' },
        session: {},
    });
});

test('存储：作废的实例、探测中的插件写的不算，超过上限和字段类型不对的也不算', async () => {
    const t = setup();
    await t.start('a');
    const old = t.lastLoad('a');
    t.pool.setEnabled('a', false);
    t.reply(old, write('late', '1'));

    t.pool.probe('code:p:').catch(() => undefined);
    await t.flush();
    t.reply(t.lastLoad('p'), write('k', '1'));

    t.pool.load('a', 'v1').catch(() => undefined);
    await t.finish('a');
    t.reply(t.lastLoad('a'), write('big', 'x'.repeat(10 * 1024 * 1024)));
    t.reply(t.lastLoad('a'), write('k', 1 as never));
    t.reply(t.lastLoad('a'), write(null as never, '1'));
    expect(t.disk).toEqual({});
});

test('存储读不出来：这次加载失败，不能当成空的给插件；好了之后照常加载', async () => {
    const t = setup();
    t.disk.a = { k: '1' };
    t.host.unreadable = true;
    t.register('a');
    await expect(t.pool.load('a', 'v1')).rejects.toMatchObject({
        code: 'RUNTIME_FAULT',
    });
    t.host.unreadable = false;
    await t.start('a');
    expect(t.lastLoad('a').message).toMatchObject({ storage: { k: '1' } });
});

test('日志：级别或参数不成样子的丢掉', async () => {
    const t = setup();
    await t.start('a');
    const log = (level: string, args: unknown) =>
        t.reply(t.lastLoad('a'), { t: 'log', level, args } as never);
    log('warn', ['x']);
    log('table', ['x']);
    log('error', 'x');
    log('error', null);
    expect(t.logs).toEqual([['a', 'warn', ['x']]]);
});

test('卸载时删掉存储、session 和 Cookie', async () => {
    const t = setup();
    await t.start('a');
    t.reply(t.lastLoad('a'), write('k', '1'));
    t.reply(t.lastLoad('a'), write('s', '2', 'session'));
    t.pool.remove('a');
    expect(t.disk).toEqual({});
    expect(t.clearedCookies).toEqual(['a']);
    await t.start('a');
    expect(t.lastLoad('a').message).toMatchObject({ storage: {}, session: {} });
});

test('更新前排空：等到 pong；运行时没了或 1 秒没反应也往下走；没加载时不等', async () => {
    const t = setup();
    await t.pool.drain('a');
    t.register('a');
    await t.pool.drain('a');
    expect(t.count('ping')).toBe(0);

    await t.start('a');
    let drained = false;
    const first = t.pool.drain('a').then(() => (drained = true));
    await t.flush();
    expect(drained).toBe(false);
    t.reply(t.lastLoad('a'), write('last', '1'));
    t.pong();
    await first;
    expect(t.disk).toEqual({ a: { last: '1' } });

    const dead = t.pool.drain('a');
    t.fault(t.lastLoad('a'), 'cpu');
    await dead;

    t.pool.load('a', 'v1').catch(() => undefined);
    await t.finish('a');
    jest.useFakeTimers();
    const silent = t.pool.drain('a');
    jest.advanceTimersByTime(1000);
    await silent;
    jest.useRealTimers();
});

test('界面语言变了：每个运行时通知一次，之后新建的直接用新语言', async () => {
    const t = setup();
    await t.start('a', 'b', 'c', 'd', 'e');
    t.host.lang = 'en-US';
    t.pool.pushLang();
    expect(t.posted.slice(-4).map(it => it.message)).toEqual(
        Array(4).fill({ t: 'env', lang: 'en-US' }),
    );
    expect(new Set(t.posted.slice(-4).map(it => it.rt)).size).toBe(4);
});

test('运行时建不起来：每个等待者都收到 RUNTIME_FAULT，名额归还，好了之后照常加载', async () => {
    const t = setup();
    t.host.broken = true;
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    names.forEach(name => t.register(name));
    const failed = await Promise.allSettled([
        ...names.map(name => t.pool.load(name, 'v1')),
        ...names.map(name => t.pool.probe(`code:${name}:`)),
    ]);
    expect(failed).toHaveLength(12);
    for (const it of failed)
        expect(it).toMatchObject({ reason: { code: 'RUNTIME_FAULT' } });

    t.host.broken = false;
    const loaded = t.pool.load('a', 'v1');
    await t.finish('a');
    await expect(loaded).resolves.toMatchObject({ meta: { platform: 'a' } });
});

test('内存紧张：正在读源码、等着加载完成的插件所在坑位不关', async () => {
    const t = setup();
    t.register('a');
    const loading = t.pool.load('a', 'v1');
    t.pool.trim();
    await t.flush();
    t.pool.trim();
    expect(t.closed).toEqual([]);
    await t.finish('a');
    await expect(loading).resolves.toMatchObject({ meta: { platform: 'a' } });
    t.pool.trim();
    expect(t.closed).toEqual([t.lastLoad('a').rt]);
});

test('内存紧张：闲着的坑位关掉，播放中的来源和有在途调用的留着；之后照常用', async () => {
    const t = setup();
    await t.start('a', 'b', 'c', 'd', 'e');
    t.setPlaying('a');
    const busy = await t.call('b');
    const rtOf = (name: string) => t.lastLoad(name).rt;
    t.reply(t.lastLoad('c'), write('s', '1', 'session'));
    const [cOld, dOld] = [rtOf('c'), rtOf('d')];
    t.pool.trim();
    expect(t.closed).toEqual([cOld, dOld]);

    t.reply(busy.sent, {
        t: 'result',
        cid: busy.sent.message.cid,
        value: 1,
        binaries: [],
    });
    await expect(busy.result).resolves.toBe(1);
    const again = t.pool.load('c', 'v1');
    await t.finish('c');
    await again;
    expect(rtOf('c')).not.toBe(cOld);
    expect(t.lastLoad('c').message).toMatchObject({ session: { s: '1' } });

    // 调用结束时超过水位也会触发，结果照常返回
    t.host.tight = true;
    const last = await t.call('c');
    t.reply(last.sent, {
        t: 'result',
        cid: last.sent.message.cid,
        value: 2,
        binaries: [],
    });
    await expect(last.result).resolves.toBe(2);
    expect(t.closed).toContain(rtOf('c'));
    expect(t.closed).not.toContain(rtOf('a'));
});

test('加载超时能查到原因并通知；关闭再打开后可以重试，源码错误的不行', async () => {
    const t = setup();
    for (const platform of ['slow', 'bad']) {
        t.register(platform);
        t.pool.load(platform, 'v1').catch(() => undefined);
    }
    await t.flush();
    t.fault(t.lastLoad('slow'), 'load');
    t.reply(t.lastLoad('bad'), {
        t: 'loadError',
        kind: 'source',
        name: 'SyntaxError',
        message: 'x',
    });
    expect(t.pool.refusalOf('slow')).toBe('LOAD_TIMEOUT');
    expect(t.pool.refusalOf('bad')).toBe('SOURCE_ERROR');
    expect(t.changed).toEqual(['slow', 'bad']);

    t.pool.setEnabled('slow', false);
    t.pool.setEnabled('bad', false);
    await expect(t.pool.load('slow', 'v1')).rejects.toEqual(
        code('LOAD_TIMEOUT'),
    );
    t.pool.setEnabled('slow', true);
    t.pool.setEnabled('bad', true);
    expect(t.pool.refusalOf('slow')).toBeUndefined();
    expect(t.pool.refusalOf('bad')).toBe('SOURCE_ERROR');
    expect(t.changed).toEqual(['slow', 'bad', 'slow']);
    const again = t.pool.load('slow', 'v1');
    await t.finish('slow');
    await expect(again).resolves.toBeDefined();
});
