import { Linking } from 'react-native';

import { closeBlockingOverlays, showToast } from '@/components/overlay';
import { localMusic } from '@/core/localMusic';
import { player } from '@/core/player';
import { t } from '@/i18n';
import { navigationRef } from '@/infra/navigation';
import { isSameMediaRef } from '@/utils/media';

const FILE_URL = /^(?:content|file):\/\//i;

let listening = false;
let enabled = false;
let pendingUrls: string[] = [];
let handling = Promise.resolve();

/** 尽早捕获冷 / 热启动的系统文件打开请求；播放器就绪前只排队 */
export function captureDeepLinks(): void {
    if (listening) {
        return;
    }
    listening = true;
    Linking.addEventListener('url', event => enqueue(event.url));
    Linking.getInitialURL()
        .then(url => {
            if (url) {
                enqueue(url);
            }
        })
        .catch(() => undefined);
}

/** player setup 完成后放行已捕获请求；后续请求随到随处理 */
export function activateDeepLinkHandling(): void {
    if (enabled) {
        return;
    }
    enabled = true;
    const queued = pendingUrls;
    pendingUrls = [];
    queued.forEach(schedule);
}

function enqueue(url: string): void {
    if (!FILE_URL.test(url)) {
        return;
    }
    if (!enabled) {
        pendingUrls.push(url);
        return;
    }
    schedule(url);
}

function schedule(url: string): void {
    handling = handling.then(() => openAudio(url)).catch(showOpenFailed);
}

async function openAudio(url: string): Promise<void> {
    const resolved = await localMusic.resolveMusicFile(url);
    if (!resolved) {
        showOpenFailed();
        return;
    }
    // 外部入口换歌要自己清场：栈顶已是正在播放页时 navigate 复用原 key，焦点不变、导航不会清场，
    // 旧曲目上开着的面板（如歌词搜索）会继续对上一首生效。换歌等待期间仍可能重新打开旧曲的面板，
    // 故新曲确实成为当前曲后、导航前再清一次；换歌被拒（播放器回滚）时既不清场也不跳页，
    // 留住用户刚打开的面板，也不把人带到仍显示旧曲的播放页
    closeBlockingOverlays();
    await player.play(resolved.item, {
        preferredLocalPath: resolved.path,
    });
    const current = player.getCurrentMusic();
    if (!current || !isSameMediaRef(current, resolved.item)) {
        showOpenFailed();
        return;
    }
    closeBlockingOverlays();
    openMusicDetailWhenReady();
}

function openMusicDetailWhenReady(): void {
    if (navigationRef.isReady()) {
        navigationRef.navigate('MusicDetail');
        return;
    }
    const unsubscribe = navigationRef.addListener('state', () => {
        if (navigationRef.isReady()) {
            unsubscribe();
            navigationRef.navigate('MusicDetail');
        }
    });
}

function showOpenFailed(): void {
    showToast(t('localMusic.openFileFailed'), { type: 'error' });
}
