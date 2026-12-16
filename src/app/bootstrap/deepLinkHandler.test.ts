/**
 * 外部入口（音频「打开方式」）换歌要自己清场：栈顶已是正在播放页时 navigate 复用原 key，
 * 焦点不变、导航层不会清场，旧曲目上开着的面板必须在接管播放前关掉
 */
import { AppState, Linking } from 'react-native';

import { closeBlockingOverlays, showToast } from '@/components/overlay';
import { appWidget } from '@/core/appWidget';
import { audioEffect } from '@/core/audioEffect';
import { localMusic } from '@/core/localMusic';
import { player } from '@/core/player';
import { navigationRef } from '@/infra/navigation';

import { activateDeepLinkHandling, captureDeepLinks } from './deepLinkHandler';
import { parseEffectInstallLink } from './effectInstallLink';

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
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
jest.mock('@/core/audioEffect', () => ({
    audioEffect: { importFromLink: jest.fn(async () => undefined) },
}));
// 插件安装入口另见 pluginInstallLink.test.ts；这里只测音频与正在播放页入口
jest.mock('./pluginInstallLink', () => ({
    isPluginInstallLink: () => false,
    pluginFileNameOf: async () => null,
    scheduleInstallLink: () => undefined,
    schedulePluginFileInstall: () => undefined,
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
        addListener: jest.fn(),
    },
}));

let emitUrl: (url: string) => void = () => {};
let emitAppState: (state: string) => void = () => {};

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
        handler: (state: string) => void,
    ) => {
        emitAppState = handler;
        return { remove: jest.fn() };
    }) as unknown as typeof AppState.addEventListener);
    captureDeepLinks();
    activateDeepLinkHandling();
});

async function flush() {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

it('栈顶已是正在播放页时深链换歌：接管播放前先清场，再导航', async () => {
    const item = { platform: '本地', id: 'x', title: 'x' } as MusicItem;
    jest.mocked(localMusic.resolveMusicFile).mockResolvedValue({
        item,
        path: '/sdcard/x.mp3',
    } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
    jest.mocked(player.play).mockResolvedValue(undefined as never);
    jest.mocked(player.getCurrentMusic).mockReturnValue(item);

    emitUrl('content://media/x.mp3');
    await flush();

    expect(closeBlockingOverlays).toHaveBeenCalledTimes(2);
    expect(player.play).toHaveBeenCalledWith(item, {
        preferredLocalPath: '/sdcard/x.mp3',
    });
    const [beforePlay, afterPlay] = jest.mocked(closeBlockingOverlays).mock
        .invocationCallOrder;
    const playAt = jest.mocked(player.play).mock.invocationCallOrder[0] ?? 0;
    const navigateAt =
        jest.mocked(navigationRef.navigate).mock.invocationCallOrder[0] ?? 0;
    expect(beforePlay).toBeLessThan(playAt);
    expect(afterPlay).toBeGreaterThan(playAt);
    expect(afterPlay).toBeLessThan(navigateAt);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
});

it('换歌等待期间重新打开的旧曲面板：新曲提交后、导航前被关掉', async () => {
    jest.mocked(closeBlockingOverlays).mockClear();
    jest.mocked(navigationRef.navigate).mockClear();
    const item = { platform: '本地', id: 'y', title: 'y' } as MusicItem;
    jest.mocked(localMusic.resolveMusicFile).mockResolvedValue({
        item,
        path: '/sdcard/y.mp3',
    } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
    jest.mocked(player.getCurrentMusic).mockReturnValue(item);
    let commit: () => void = () => {};
    jest.mocked(player.play).mockReturnValue(
        new Promise<void>(resolve => {
            commit = resolve;
        }) as never,
    );

    emitUrl('content://media/y.mp3');
    await flush();
    // 换歌尚未提交：只清过一次，此时用户可能又打开了旧曲的面板
    expect(closeBlockingOverlays).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    commit();
    await flush();
    expect(closeBlockingOverlays).toHaveBeenCalledTimes(2);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
});

it('换歌被拒（当前曲仍是旧曲）：只在接管前清一次，不再清场也不跳页', async () => {
    jest.mocked(closeBlockingOverlays).mockClear();
    jest.mocked(navigationRef.navigate).mockClear();
    const item = { platform: '本地', id: 'z', title: 'z' } as MusicItem;
    jest.mocked(localMusic.resolveMusicFile).mockResolvedValue({
        item,
        path: '/sdcard/z.mp3',
    } as Awaited<ReturnType<typeof localMusic.resolveMusicFile>>);
    jest.mocked(player.play).mockResolvedValue(undefined as never);
    jest.mocked(player.getCurrentMusic).mockReturnValue({
        platform: '本地',
        id: 'old',
        title: 'old',
    } as MusicItem);

    emitUrl('content://media/z.mp3');
    await flush();
    expect(closeBlockingOverlays).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('localMusic.openFileFailed', {
        type: 'error',
    });
});

it('文件解析失败：不清场、不换歌', async () => {
    jest.mocked(closeBlockingOverlays).mockClear();
    jest.mocked(player.play).mockClear();
    jest.mocked(localMusic.resolveMusicFile).mockResolvedValue(null as never);
    emitUrl('content://media/bad.mp3');
    await flush();
    expect(closeBlockingOverlays).not.toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
});

it('小部件的正在播放页入口：有当前曲时清场并跳页，不走换歌', async () => {
    jest.mocked(closeBlockingOverlays).mockClear();
    jest.mocked(navigationRef.navigate).mockClear();
    jest.mocked(player.play).mockClear();
    jest.mocked(player.getCurrentMusic).mockReturnValue({
        platform: '本地',
        id: 'cur',
        title: 'cur',
    } as MusicItem);
    jest.mocked(appWidget.consumeNowPlayingRequest).mockResolvedValueOnce(true);

    emitUrl('musicfree://app/now-playing');
    await flush();

    expect(player.play).not.toHaveBeenCalled();
    expect(closeBlockingOverlays).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
});

it('小部件的正在播放页入口：没有当前曲时停在原页', async () => {
    jest.mocked(closeBlockingOverlays).mockClear();
    jest.mocked(navigationRef.navigate).mockClear();
    jest.mocked(player.getCurrentMusic).mockReturnValue(null as never);
    jest.mocked(appWidget.consumeNowPlayingRequest).mockResolvedValueOnce(true);

    emitUrl('musicfree://app/now-playing');
    await flush();

    expect(closeBlockingOverlays).not.toHaveBeenCalled();
    expect(navigationRef.navigate).not.toHaveBeenCalled();
});

it('正在播放页入口已被处理过（原生记账已清）：同一次点击的重复通知不再跳页', async () => {
    jest.mocked(navigationRef.navigate).mockClear();
    jest.mocked(player.getCurrentMusic).mockReturnValue({
        platform: '本地',
        id: 'cur',
        title: 'cur',
    } as MusicItem);
    jest.mocked(appWidget.consumeNowPlayingRequest).mockResolvedValue(false);

    emitUrl('musicfree://app/now-playing');
    await flush();

    expect(navigationRef.navigate).not.toHaveBeenCalled();
});

it('url 事件被丢掉（React 未就绪）：回到前台时补查原生记账并跳页', async () => {
    jest.mocked(navigationRef.navigate).mockClear();
    jest.mocked(player.getCurrentMusic).mockReturnValue({
        platform: '本地',
        id: 'cur',
        title: 'cur',
    } as MusicItem);
    jest.mocked(appWidget.consumeNowPlayingRequest).mockResolvedValueOnce(true);

    emitAppState('active');
    await flush();

    expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
    jest.mocked(appWidget.consumeNowPlayingRequest).mockResolvedValue(false);
});

it('其它 musicfree:// 地址照旧忽略', async () => {
    jest.mocked(navigationRef.navigate).mockClear();
    jest.mocked(localMusic.resolveMusicFile).mockClear();
    emitUrl('musicfree://app/unknown');
    await flush();
    expect(localMusic.resolveMusicFile).not.toHaveBeenCalled();
    expect(navigationRef.navigate).not.toHaveBeenCalled();
});

it('音效包链接：取出地址交给 audioEffect.importFromLink，不碰播放', async () => {
    jest.mocked(player.play).mockClear();
    emitUrl(
        `musicfree://effect/${encodeURIComponent(
            'https://example.com/a.mfeffect?x=1&y=2',
        )}`,
    );
    await flush();
    expect(audioEffect.importFromLink).toHaveBeenCalledWith(
        'https://example.com/a.mfeffect?x=1&y=2',
    );
    expect(player.play).not.toHaveBeenCalled();
});

it('音效包链接参数不是 http(s) 地址：提示链接无效，不交给 core', async () => {
    jest.mocked(audioEffect.importFromLink).mockClear();
    jest.mocked(showToast).mockClear();
    emitUrl('musicfree://effect/notaurl');
    await flush();
    expect(audioEffect.importFromLink).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(
        'audioEffect.pack.linkPrompt.invalid',
        { type: 'error' },
    );
});

it('parseEffectInstallLink：编码过的解一层，直接嵌入的原样保留', () => {
    expect(
        parseEffectInstallLink('musicfree://effect/https://a.com/p?s=%26'),
    ).toBe('https://a.com/p?s=%26');
    expect(
        parseEffectInstallLink('musicfree://effect/https%3A%2F%2Fa.com%2Fp'),
    ).toBe('https://a.com/p');
    expect(parseEffectInstallLink('musicfree://effect/%E0%A4%A')).toBe(
        '%E0%A4%A',
    );
});
