import { AppState, Linking } from 'react-native';

import { closeBlockingOverlays, showToast } from '@/components/overlay';
import { appWidget } from '@/core/appWidget';
import { localMusic } from '@/core/localMusic';
import { player } from '@/core/player';
import { t } from '@/i18n';
import { navigationRef } from '@/infra/navigation';
import { isSameMediaRef } from '@/utils/media';

const FILE_URL = /^(?:content|file):\/\//i;
/** 桌面小部件点封面 / 标题时打开的应用内入口（原生 WidgetIntents 发出） */
const NOW_PLAYING_URL = 'musicfree://app/now-playing';

let listening = false;
let enabled = false;
let pendingUrls: string[] = [];
let handling = Promise.resolve();

/**
 * 尽早捕获冷 / 热启动的系统文件打开请求与正在播放页入口；播放器就绪前只排队
 * 正在播放页入口由原生记账、只消费一次：React 未就绪时系统那次 url 事件会被丢掉，回到前台时补查一次
 */
export function captureDeepLinks(): void {
    if (listening) {
        return;
    }
    listening = true;
    Linking.addEventListener('url', event => enqueue(event.url));
    AppState.addEventListener('change', state => {
        if (state === 'active') {
            enqueue(NOW_PLAYING_URL);
        }
    });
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
    // 进程先于界面启动（如被播放服务拉起）时，入口的 Intent 在 JS 监听之前就到了
    schedule(NOW_PLAYING_URL);
}

function enqueue(url: string): void {
    if (!FILE_URL.test(url) && url !== NOW_PLAYING_URL) {
        return;
    }
    if (!enabled) {
        pendingUrls.push(url);
        return;
    }
    schedule(url);
}

function schedule(url: string): void {
    if (url === NOW_PLAYING_URL) {
        // 排在已入队的打开文件之后：先换歌再跳页，免得落到旧曲的正在播放页
        handling = handling
            .then(openNowPlayingIfRequested)
            .catch(() => undefined);
        return;
    }
    handling = handling.then(() => openAudio(url)).catch(showOpenFailed);
}

/** url 事件、初始 URL 与回到前台的补查可能指向同一次点击：原生记账保证只跳一次 */
async function openNowPlayingIfRequested(): Promise<void> {
    if (await appWidget.consumeNowPlayingRequest()) {
        openNowPlaying();
    }
}

/** 有当前曲才进正在播放页（会话已在 player.setup 里恢复）；没有就停在启动后的默认页 */
function openNowPlaying(): void {
    if (!player.getCurrentMusic()) {
        return;
    }
    // 栈顶已是正在播放页时 navigate 复用原 key、导航不会清场，外部入口自己清
    closeBlockingOverlays();
    openMusicDetailWhenReady();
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
