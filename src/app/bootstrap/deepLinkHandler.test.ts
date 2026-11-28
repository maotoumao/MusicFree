/**
 * 外部入口（音频「打开方式」）换歌要自己清场：栈顶已是正在播放页时 navigate 复用原 key，
 * 焦点不变、导航层不会清场，旧曲目上开着的面板必须在接管播放前关掉
 */
import { Linking } from 'react-native';

import { closeBlockingOverlays } from '@/components/overlay';
import { localMusic } from '@/core/localMusic';
import { player } from '@/core/player';
import { navigationRef } from '@/infra/navigation';

import { activateDeepLinkHandling, captureDeepLinks } from './deepLinkHandler';

import type { MusicItem } from '@/types';

jest.mock('@/components/overlay', () => ({
    closeBlockingOverlays: jest.fn(),
    showToast: jest.fn(),
}));
jest.mock('@/core/localMusic', () => ({
    localMusic: { resolveMusicFile: jest.fn() },
}));
jest.mock('@/core/player', () => ({ player: { play: jest.fn() } }));
jest.mock('@/i18n', () => ({ t: (key: string) => key }));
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

beforeAll(() => {
    jest.spyOn(Linking, 'addEventListener').mockImplementation(((
        _type: string,
        handler: (event: { url: string }) => void,
    ) => {
        emitUrl = url => handler({ url });
        return { remove: jest.fn() };
    }) as unknown as typeof Linking.addEventListener);
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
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

    emitUrl('content://media/x.mp3');
    await flush();

    expect(closeBlockingOverlays).toHaveBeenCalledTimes(1);
    expect(player.play).toHaveBeenCalledWith(item, {
        preferredLocalPath: '/sdcard/x.mp3',
    });
    expect(
        jest.mocked(closeBlockingOverlays).mock.invocationCallOrder[0],
    ).toBeLessThan(jest.mocked(player.play).mock.invocationCallOrder[0] ?? 0);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MusicDetail');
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
