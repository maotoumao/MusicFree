import { AppState, Linking } from 'react-native';

import { closeBlockingOverlays, showToast } from '@/components/overlay';
import { appWidget } from '@/core/appWidget';
import { localMusic } from '@/core/localMusic';
import { player } from '@/core/player';
import { t } from '@/i18n';
import { navigationRef } from '@/infra/navigation';
import { isSameMediaRef } from '@/utils/media';

import {
    isEffectInstallLink,
    scheduleEffectInstallLink,
} from './effectInstallLink';
import {
    isPluginInstallLink,
    pluginFileNameOf,
    scheduleInstallLink,
    schedulePluginFileInstall,
} from './pluginInstallLink';

const FILE_URL = /^(?:content|file):\/\//i;
/** 桌面小部件点封面 / 标题时打开的应用内入口（原生 WidgetIntents 发出） */
const NOW_PLAYING_URL = 'musicfree://app/now-playing';

let listening = false;
let enabled = false;
let pendingUrls: string[] = [];
/** 打开音频 / 正在播放页入口的串行链 */
let handling = Promise.resolve();
/** 跳页后等焦点变化落定的上限：导航异常没发 state 事件时，别让后面的请求一直等 */
const NAVIGATION_SETTLE_TIMEOUT_MS = 1000;
/** 冷启动等导航就绪的上限：超时就取消这次跳页，不再拖住后面的请求 */
const NAVIGATION_READY_TIMEOUT_MS = 5000;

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
    if (
        !FILE_URL.test(url) &&
        url !== NOW_PLAYING_URL &&
        !isPluginInstallLink(url) &&
        !isEffectInstallLink(url)
    ) {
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
    if (isPluginInstallLink(url)) {
        scheduleInstallLink(url, handling);
        return;
    }
    if (isEffectInstallLink(url)) {
        // 不进打开音频的串行链：只下载解析，确认由界面按 pendingImport 弹出
        scheduleEffectInstallLink(url);
        return;
    }
    // 是不是插件文件可能要问 provider（异步）：音频链与安装链都在事件到达时就占好位置，
    // 认出来以后各走各的。否则先开的 .js 会被随后点的安装链接插队、装反顺序
    const pluginName = pluginFileNameOf(url);
    handling = handling
        .then(async () => {
            if (!(await pluginName)) {
                await openAudio(url);
            }
        })
        .catch(showOpenFailed);
    schedulePluginFileInstall(url, pluginName, handling);
}

/** url 事件、初始 URL 与回到前台的补查可能指向同一次点击：原生记账保证只跳一次 */
async function openNowPlayingIfRequested(): Promise<void> {
    if (await appWidget.consumeNowPlayingRequest()) {
        await openNowPlaying();
    }
}

/** 有当前曲才进正在播放页（会话已在 player.setup 里恢复）；没有就停在启动后的默认页 */
async function openNowPlaying(): Promise<void> {
    if (!player.getCurrentMusic()) {
        return;
    }
    // 栈顶已是正在播放页时 navigate 复用原 key、导航不会清场，外部入口自己清
    closeBlockingOverlays();
    await openMusicDetailWhenReady();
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
    await openMusicDetailWhenReady();
}

/**
 * 跳到正在播放页；导航已就绪时等这次跳转引起的焦点变化落定才返回
 * 焦点一变，导航层会清掉所有阻塞浮层（providers 里的焦点过滤）——那发生在 navigate 之后的
 * 某次 state 回调里。排在后面的安装确认框若在那之前弹出，会被一并关掉
 * 导航未就绪（冷启动）时等它就绪再跳、同样等落定；但最多等 NAVIGATION_READY_TIMEOUT_MS，
 * 不让整条链挂在上面。超时就放弃这次跳页：之后才跳的话，焦点变化会把那时已弹出的安装确认框清掉
 */
async function openMusicDetailWhenReady(): Promise<void> {
    if (navigationRef.isReady()) {
        await navigateAndSettle();
        return;
    }
    await new Promise<void>(resolve => {
        const timer = setTimeout(() => {
            unsubscribe();
            resolve();
        }, NAVIGATION_READY_TIMEOUT_MS);
        const unsubscribe = navigationRef.addListener('state', () => {
            if (navigationRef.isReady()) {
                unsubscribe();
                // 已开始跳就等它落定再放行，不再受上限约束（落定本身有 1 秒上限）
                clearTimeout(timer);
                navigateAndSettle().then(resolve);
            }
        });
    });
}

/** 跳页并等焦点变化落定；栈顶已是正在播放页时焦点不变、没有要等的 */
function navigateAndSettle(): Promise<void> {
    if (navigationRef.getCurrentRoute()?.name === 'MusicDetail') {
        navigationRef.navigate('MusicDetail');
        return Promise.resolve();
    }
    return new Promise(resolve => {
        let settled = false;
        const finish = () => {
            if (settled) {
                return;
            }
            settled = true;
            unsubscribe();
            clearTimeout(timer);
            // state 事件与容器的 onStateChange（清浮层）同一轮派发，先后不保证：再让一拍
            setTimeout(resolve, 0);
        };
        const unsubscribe = navigationRef.addListener('state', finish);
        const timer = setTimeout(finish, NAVIGATION_SETTLE_TIMEOUT_MS);
        navigationRef.navigate('MusicDetail');
    });
}

function showOpenFailed(): void {
    showToast(t('localMusic.openFileFailed'), { type: 'error' });
}
