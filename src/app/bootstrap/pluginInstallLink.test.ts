/**
 * 插件安装的外部入口（pluginInstallLink）：经 deepLinkHandler 收事件、排队，与音频链 / 导航的先后一并验证
 * 依赖桩与 deepLinkHandler.test.ts 同一套
 */
import { AppState, Linking } from 'react-native';

import { showToast } from '@/components/overlay';
import { localMusic } from '@/core/localMusic';
import { player } from '@/core/player';
import { pluginManager } from '@/core/plugin';
import { navigationRef } from '@/infra/navigation';
import { findDisplayName } from '@/infra/sharedStorage';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';
import { isPluginOpBusy, startPluginOp } from '@/widgets/overlays/pluginOp';

import { activateDeepLinkHandling, captureDeepLinks } from './deepLinkHandler';

import type { MusicItem } from '@/types';

jest.mock('@/components/overlay', () => ({
    closeBlockingOverlays: jest.fn(),
    showToast: jest.fn(),
}));
jest.mock('@/core/appWidget', () => ({
    appWidget: { consumeNowPlayingRequest: jest.fn(async () => false) },
}));
jest.mock('@/core/localMusic', () => ({
    localMusic: { resolveMusicFile: jest.fn() },
}));
jest.mock('@/core/player', () => ({
    player: { play: jest.fn(), getCurrentMusic: jest.fn() },
}));
jest.mock('@/core/audioEffect', () => ({
    audioEffect: { importFromLink: jest.fn(async () => undefined) },
}));
jest.mock('@/core/plugin', () => ({
    pluginManager: {
        installFromUrl: jest.fn(async (url: string) => [
            { ok: true, platform: url },
        ]),
        installFromFile: jest.fn(async () => [{ ok: true, platform: 'f' }]),
    },
}));
jest.mock('@/widgets/overlays/pluginOp', () => ({
    // 直接跑 op，完成后回调 onSettled；返回值决定是否「已有操作在跑」
    startPluginOp: jest.fn(
        (_kind: string, op: () => Promise<unknown>, onSettled?: () => void) => {
            op()
                .catch(() => undefined)
                .finally(() => onSettled?.());
            return true;
        },
    ),
    isPluginOpBusy: jest.fn(() => false),
}));
// 超时走前台 JS 计时器；原生计时器给最小替身（只为能 import infra/timer）
jest.mock('@/native/specs/NativeTimer', () => ({
    __esModule: true,
    default: {
        onTimerFire: () => undefined,
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
    },
}));
jest.mock('@/infra/sharedStorage', () => ({
    findDisplayName: jest.fn(async () => null),
}));
jest.mock('@/widgets/overlays/installSummary', () => ({
    summarizeInstall: jest.fn(() => ({ message: 'ok', type: 'success' })),
}));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(async () => true),
}));
jest.mock('@/i18n', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${JSON.stringify(params)}` : key,
}));
jest.mock('@/infra/navigation', () => ({
    navigationRef: {
        isReady: jest.fn(() => true),
        navigate: jest.fn(),
        // 栈顶已是正在播放页
        getCurrentRoute: jest.fn(() => ({
            key: 'detail',
            name: 'MusicDetail',
        })),
        addListener: jest.fn(() => jest.fn()),
    },
}));

let emitUrl: (url: string) => void = () => {};

beforeAll(() => {
    jest.spyOn(Linking, 'addEventListener').mockImplementation(((
        _type: string,
        handler: (event: { url: string }) => void,
    ) => {
        emitUrl = url => handler({ url });
        return { remove: jest.fn() };
    }) as unknown as typeof Linking.addEventListener);
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
        _type: string,
        _handler: (state: string) => void,
    ) => {
        return { remove: jest.fn() };
    }) as unknown as typeof AppState.addEventListener);
    captureDeepLinks();
    activateDeepLinkHandling();
});

async function flush() {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

describe('插件一键安装', () => {
    beforeEach(() => {
        jest.mocked(pluginManager.installFromUrl).mockClear();
        jest.mocked(pluginManager.installFromFile).mockClear();
        jest.mocked(showConfirmDialog).mockClear();
        jest.mocked(showConfirmDialog).mockResolvedValue(true);
        jest.mocked(showToast).mockClear();
        jest.mocked(localMusic.resolveMusicFile).mockClear();
        jest.mocked(navigationRef.navigate).mockClear();
    });

    it('musicfree://install/ 多个地址：逗号分隔、逐个解码，确认后依次安装', async () => {
        const a = 'https://ex.com/a.js';
        const b = 'https://ex.com/b.js?x=1,2';
        emitUrl(
            `musicfree://install/${encodeURIComponent(a)},${encodeURIComponent(
                b,
            )}`,
        );
        await flush();

        expect(showConfirmDialog).toHaveBeenCalledTimes(1);
        const message =
            jest.mocked(showConfirmDialog).mock.calls[0]?.[0].message;
        expect(message).toContain(JSON.stringify({ urls: `${a}\n${b}` }));
        expect(
            jest.mocked(pluginManager.installFromUrl).mock.calls.map(c => c[0]),
        ).toEqual([a, b]);
        expect(localMusic.resolveMusicFile).not.toHaveBeenCalled();
    });

    it('直接嵌入的地址不再多解一层：查询参数里的转义原样保留', async () => {
        const raw = 'https://ex.com/a.js?token=one%26two';
        emitUrl(`musicfree://install/${raw}`);
        await flush();

        expect(pluginManager.installFromUrl).toHaveBeenCalledWith(raw);
    });

    it('换歌还没完成时来的安装：等它清完场再弹确认，免得确认框被关掉', async () => {
        const item = { platform: '本地', id: 'w', title: 'w' } as MusicItem;
        jest.mocked(localMusic.resolveMusicFile).mockResolvedValueOnce({
            item,
            path: '/sdcard/w.mp3',
        } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
        jest.mocked(player.getCurrentMusic).mockReturnValue(item);
        let commit: () => void = () => {};
        jest.mocked(player.play).mockReturnValueOnce(
            new Promise<void>(resolve => {
                commit = resolve;
            }) as never,
        );

        emitUrl('content://media/w.mp3');
        await flush();
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fa.js');
        await flush();
        expect(showConfirmDialog).not.toHaveBeenCalled();

        commit();
        await flush();
        expect(showConfirmDialog).toHaveBeenCalledTimes(1);
        expect(pluginManager.installFromUrl).toHaveBeenCalledWith(
            'https://ex.com/a.js',
        );
    });

    it('未编码的单个地址也能装；坏地址丢掉、重复去重', async () => {
        emitUrl(
            'musicfree://install/https://ex.com/a.js,not-a-url,%E0%A4%A,https://ex.com/a.js',
        );
        await flush();

        expect(
            jest.mocked(pluginManager.installFromUrl).mock.calls.map(c => c[0]),
        ).toEqual(['https://ex.com/a.js']);
    });

    it('用户取消：不安装', async () => {
        jest.mocked(showConfirmDialog).mockResolvedValue(undefined as never);
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fa.js');
        await flush();

        expect(showConfirmDialog).toHaveBeenCalled();
        expect(pluginManager.installFromUrl).not.toHaveBeenCalled();
    });

    it('一个可用地址都没有：不弹确认，直接提示无效', async () => {
        emitUrl('musicfree://install/javascript%3Aalert(1)');
        await flush();

        expect(showConfirmDialog).not.toHaveBeenCalled();
        expect(pluginManager.installFromUrl).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith(
            'pluginManager.installResult.invalid',
            { type: 'error' },
        );
    });

    it('已有插件操作在跑：不弹确认，直接提示稍候', async () => {
        jest.mocked(isPluginOpBusy).mockReturnValueOnce(true);
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fa.js');
        await flush();

        expect(showConfirmDialog).not.toHaveBeenCalled();
        expect(pluginManager.installFromUrl).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith('pluginManager.opInProgress', {
            type: 'info',
        });
    });

    it('确认期间被别处抢先占用：不重复安装，提示稍候', async () => {
        jest.mocked(startPluginOp).mockReturnValueOnce(false);
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fa.js');
        await flush();

        expect(pluginManager.installFromUrl).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith('pluginManager.opInProgress', {
            type: 'info',
        });
    });

    it('打开 .js 文件：按文件名确认后从文件安装，不当音频打开', async () => {
        const url = 'content://downloads/my%20plugin.JS';
        emitUrl(url);
        await flush();

        const message =
            jest.mocked(showConfirmDialog).mock.calls[0]?.[0].message;
        expect(message).toContain(JSON.stringify({ name: 'my plugin.JS' }));
        expect(pluginManager.installFromFile).toHaveBeenCalledWith(url, {
            fileName: expect.any(String),
        });
        expect(localMusic.resolveMusicFile).not.toHaveBeenCalled();
    });

    it('content:// 看不出后缀：provider 显示名是 .js 也按插件装，原 URI 交给安装', async () => {
        jest.mocked(findDisplayName).mockResolvedValueOnce('p.js');
        const url = 'content://com.android.providers.downloads/document/42';
        emitUrl(url);
        await flush();

        const message =
            jest.mocked(showConfirmDialog).mock.calls[0]?.[0].message;
        expect(message).toContain(JSON.stringify({ name: 'p.js' }));
        expect(pluginManager.installFromFile).toHaveBeenCalledWith(url, {
            fileName: expect.any(String),
        });
        expect(localMusic.resolveMusicFile).not.toHaveBeenCalled();
    });

    it('file:// 插件：解成百分号解码后的本地路径再安装', async () => {
        emitUrl('file:///sdcard/my%20plugin.js');
        await flush();

        expect(pluginManager.installFromFile).toHaveBeenCalledWith(
            '/sdcard/my plugin.js',
            { fileName: 'my plugin.js' },
        );
    });

    it('两次安装请求排队：前一次装完才弹下一次的确认', async () => {
        let finishFirst: () => void = () => {};
        jest.mocked(pluginManager.installFromUrl).mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    finishFirst = () => resolve([{ ok: true, platform: 'a' }]);
                }) as never,
        );
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fa.js');
        await flush();
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fb.js');
        await flush();
        expect(showConfirmDialog).toHaveBeenCalledTimes(1);

        finishFirst();
        await flush();
        expect(showConfirmDialog).toHaveBeenCalledTimes(2);
        expect(
            jest.mocked(pluginManager.installFromUrl).mock.calls.map(c => c[0]),
        ).toEqual(['https://ex.com/a.js', 'https://ex.com/b.js']);
    });

    it('确认弹窗挂着时，后来的音频照常打开', async () => {
        // 用户迟迟没点：弹窗句柄先挂着，断言完再以「取消」结算，免得堵住后续用例的安装链
        let dismiss: () => void = () => {};
        jest.mocked(showConfirmDialog).mockReturnValueOnce(
            Object.assign(
                new Promise<boolean | undefined>(resolve => {
                    dismiss = () => resolve(undefined);
                }),
                { close: jest.fn() },
            ),
        );
        jest.mocked(localMusic.resolveMusicFile).mockResolvedValue(
            null as never,
        );
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fa.js');
        await flush();
        emitUrl('content://media/after.mp3');
        await flush();

        expect(localMusic.resolveMusicFile).toHaveBeenCalledWith(
            'content://media/after.mp3',
        );
        dismiss();
        await flush();
    });

    it('content:// 末段已是别的扩展名：不再问 provider 显示名，直接当音频', async () => {
        jest.mocked(findDisplayName).mockClear();
        jest.mocked(localMusic.resolveMusicFile).mockResolvedValue(
            null as never,
        );
        emitUrl('content://media/song.mp3');
        await flush();

        expect(findDisplayName).not.toHaveBeenCalled();
        expect(localMusic.resolveMusicFile).toHaveBeenCalled();
    });

    it('从别的页跳到正在播放页：等焦点变化落定再弹安装确认（否则会被导航清场关掉）', async () => {
        const item = { platform: '本地', id: 'v', title: 'v' } as MusicItem;
        jest.mocked(localMusic.resolveMusicFile).mockResolvedValueOnce({
            item,
            path: '/sdcard/v.mp3',
        } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
        jest.mocked(player.play).mockResolvedValueOnce(undefined as never);
        jest.mocked(player.getCurrentMusic).mockReturnValue(item);
        jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({
            key: 'home',
            name: 'Home',
        } as never);
        let emitState: () => void = () => {};
        jest.mocked(navigationRef.addListener).mockImplementationOnce(((
            _type: string,
            cb: () => void,
        ) => {
            emitState = cb;
            return jest.fn();
        }) as never);

        emitUrl('content://media/v.mp3');
        await flush();
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fv.js');
        await flush();
        expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
        expect(showConfirmDialog).not.toHaveBeenCalled();

        emitState();
        await new Promise(resolve => setTimeout(resolve, 0));
        await flush();
        expect(showConfirmDialog).toHaveBeenCalledTimes(1);
        jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({
            key: 'detail',
            name: 'MusicDetail',
        } as never);
    });

    it('content:// 末段是 .json 等非音频扩展名：仍问显示名，实名 .js 就按插件装', async () => {
        jest.mocked(findDisplayName).mockResolvedValueOnce('plugin.js');
        const url = 'content://provider/42.json';
        emitUrl(url);
        await flush();

        expect(findDisplayName).toHaveBeenCalledWith(url);
        expect(pluginManager.installFromFile).toHaveBeenCalledWith(url, {
            fileName: 'plugin.js',
        });
        expect(localMusic.resolveMusicFile).not.toHaveBeenCalled();
    });

    it('冷启动导航未就绪：等就绪跳页并落定后才弹安装确认', async () => {
        const item = { platform: '本地', id: 'c', title: 'c' } as MusicItem;
        jest.mocked(localMusic.resolveMusicFile).mockResolvedValueOnce({
            item,
            path: '/sdcard/c.mp3',
        } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
        jest.mocked(player.play).mockResolvedValueOnce(undefined as never);
        jest.mocked(player.getCurrentMusic).mockReturnValue(item);
        jest.mocked(navigationRef.isReady).mockReturnValue(false);
        jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({
            key: 'home',
            name: 'Home',
        } as never);
        const listeners: (() => void)[] = [];
        jest.mocked(navigationRef.addListener).mockImplementation(((
            _type: string,
            cb: () => void,
        ) => {
            listeners.push(cb);
            return jest.fn();
        }) as never);

        emitUrl('content://media/c.mp3');
        await flush();
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fc.js');
        await flush();
        expect(navigationRef.navigate).not.toHaveBeenCalled();
        expect(showConfirmDialog).not.toHaveBeenCalled();

        // 就绪：跳页，但焦点变化还没落定
        jest.mocked(navigationRef.isReady).mockReturnValue(true);
        listeners[0]?.();
        await flush();
        expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
        expect(showConfirmDialog).not.toHaveBeenCalled();

        // 焦点变化落定
        listeners[1]?.();
        await new Promise(resolve => setTimeout(resolve, 0));
        await flush();
        expect(showConfirmDialog).toHaveBeenCalledTimes(1);

        jest.mocked(navigationRef.addListener).mockImplementation((() =>
            jest.fn()) as never);
        jest.mocked(navigationRef.getCurrentRoute).mockReturnValue({
            key: 'detail',
            name: 'MusicDetail',
        } as never);
    });

    it('冷启动导航迟迟不就绪：最多等一会儿，不拖住后面的安装；超时后就绪也不再跳页（免得清掉确认框）', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        try {
            const item = { platform: '本地', id: 'd', title: 'd' } as MusicItem;
            jest.mocked(localMusic.resolveMusicFile).mockResolvedValueOnce({
                item,
                path: '/sdcard/d.mp3',
            } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
            jest.mocked(player.play).mockResolvedValueOnce(undefined as never);
            jest.mocked(player.getCurrentMusic).mockReturnValue(item);
            jest.mocked(navigationRef.isReady).mockReturnValue(false);
            const listeners = new Set<() => void>();
            jest.mocked(navigationRef.addListener).mockImplementation(((
                _type: string,
                cb: () => void,
            ) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            }) as never);

            emitUrl('content://media/d.mp3');
            await flush();
            emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fd.js');
            await flush();
            jest.advanceTimersByTime(4999);
            await flush();
            expect(showConfirmDialog).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);
            await flush();
            expect(showConfirmDialog).toHaveBeenCalledTimes(1);

            jest.mocked(navigationRef.isReady).mockReturnValue(true);
            listeners.forEach(cb => cb());
            await flush();
            expect(navigationRef.navigate).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
            jest.mocked(navigationRef.isReady).mockReturnValue(true);
            jest.mocked(navigationRef.addListener).mockImplementation((() =>
                jest.fn()) as never);
        }
    });

    it('先开的插件文件要问显示名、随后点了安装链接：仍按到达顺序先确认文件', async () => {
        let answer: (name: string) => void = () => {};
        jest.mocked(findDisplayName).mockReturnValueOnce(
            new Promise<string>(resolve => {
                answer = resolve;
            }),
        );
        emitUrl('content://com.android.providers.downloads/document/77');
        await flush();
        emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fq.js');
        await flush();
        expect(showConfirmDialog).not.toHaveBeenCalled();

        answer('first.js');
        await flush();
        await flush();
        const messages = jest
            .mocked(showConfirmDialog)
            .mock.calls.map(c => c[0].message);
        expect(messages[0]).toContain(JSON.stringify({ name: 'first.js' }));
        expect(messages[1]).toContain('https://ex.com/q.js');
    });

    it('provider 迟迟不回显示名：最多等 3 秒按音频处理，不卡住两条链', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        try {
            jest.mocked(findDisplayName).mockReturnValueOnce(
                new Promise<string>(() => {}),
            );
            jest.mocked(localMusic.resolveMusicFile).mockResolvedValue(
                null as never,
            );
            const url = 'content://stuck.provider/doc/9';
            emitUrl(url);
            await flush();
            emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fz.js');
            await flush();
            jest.advanceTimersByTime(2999);
            await flush();
            expect(localMusic.resolveMusicFile).not.toHaveBeenCalled();
            expect(showConfirmDialog).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);
            await flush();
            await flush();
            expect(localMusic.resolveMusicFile).toHaveBeenCalledWith(url);
            expect(showConfirmDialog).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
        }
    });

    it('排在前面的音频打开卡死：安装确认最多等 10 秒就弹', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
        try {
            // 卡住的打开在用例结束时放行，免得堵住后续用例的音频链
            let unstick: () => void = () => {};
            jest.mocked(localMusic.resolveMusicFile).mockReturnValueOnce(
                new Promise(resolve => {
                    unstick = () => resolve(null);
                }),
            );
            emitUrl('content://stuck.provider/song.mp3');
            await flush();
            emitUrl('musicfree://install/https%3A%2F%2Fex.com%2Fw.js');
            await flush();
            jest.advanceTimersByTime(9999);
            await flush();
            expect(showConfirmDialog).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1);
            await flush();
            expect(showConfirmDialog).toHaveBeenCalledTimes(1);
            unstick();
            await flush();
        } finally {
            jest.useRealTimers();
        }
    });

    it('非 .js 文件照旧当音频打开', async () => {
        jest.mocked(localMusic.resolveMusicFile).mockResolvedValue(
            null as never,
        );
        emitUrl('file:///sdcard/song.mp3?x=a.js');
        await flush();

        expect(showConfirmDialog).not.toHaveBeenCalled();
        expect(localMusic.resolveMusicFile).toHaveBeenCalled();
    });
});
