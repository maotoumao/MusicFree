/**
 * 插件安装的外部入口：一键安装链接 `musicfree://install/...`、用「打开方式」打开的 .js 插件文件
 * deepLinkHandler 只负责收事件、排队；这里认链接 / 认文件、排到安装链上、弹确认并交给插件页的后台安装编排
 */
import { showToast } from '@/components/overlay';
import { pluginManager, type InstallResult } from '@/core/plugin';
import { t } from '@/i18n';
import { findDisplayName } from '@/infra/sharedStorage';
import { withTimeout } from '@/infra/timer';
import { uriToLocalPath } from '@/utils/media';
import { normalizeHttpUrl } from '@/utils/url';
import { showConfirmDialog } from '@/widgets/overlays/ConfirmDialog';
import { summarizeInstall } from '@/widgets/overlays/installSummary';
import { isPluginOpBusy, startPluginOp } from '@/widgets/overlays/pluginOp';

/** 一键安装插件：`musicfree://install/<url>[,<url>...]`，每个 url 各自做过 URI 编码（与 0.x 一致） */
const INSTALL_URL_PREFIX = 'musicfree://install/';
/** 用「打开方式」打开的插件文件：按文件名后缀认（content:// 取 provider 给的显示名），其余文件仍当音频 */
const PLUGIN_FILE_PATH = /\.js$/i;
/** 插件安装自成一条链：确认弹窗等用户点的时候，不能堵住后来的打开音频 */
let installing = Promise.resolve();
/**
 * 安装确认最多等此前已排队的音频多久：provider 卡死时打开音频可能永远不返回，
 * 不能让安装链跟着挂住（极端情况下确认框被随后的换歌清掉，也比永远不弹好）
 */
const QUEUED_AUDIO_WAIT_MS = 10_000;
/** 问 provider 显示名的上限：问不到就按音频处理，不让「是不是插件」的判断一直悬着 */
const DISPLAY_NAME_TIMEOUT_MS = 3000;
/** 常见音频扩展名：末段是这些就不必再问 provider 显示名 */
const AUDIO_FILE_PATH =
    /\.(mp3|flac|m4a|aac|ogg|oga|opus|wav|ape|wma|alac|aiff?|dsf|dff|mp4|webm|amr|3gp|mka)$/i;

/** 是不是一键安装链接 */
export function isPluginInstallLink(url: string): boolean {
    return url.startsWith(INSTALL_URL_PREFIX);
}

/** 一键安装链接排到安装链上（audioQueue：此刻已排队的打开音频，见 scheduleInstall） */
export function scheduleInstallLink(
    url: string,
    audioQueue: Promise<void>,
): void {
    scheduleInstall(audioQueue, () => installPluginsFromLink(url));
}

/** 可能是插件文件的打开请求在安装链上占位：认出来（pluginName 非空）才装，否则什么都不做 */
export function schedulePluginFileInstall(
    url: string,
    pluginName: Promise<string | null>,
    audioQueue: Promise<void>,
): void {
    scheduleInstall(audioQueue, async () => {
        const name = await pluginName;
        if (name) {
            await installPluginFile(url, name);
        }
    });
}

/**
 * 排到安装链上；但要等**此刻已排队**的打开音频做完再弹确认——换歌成功后会清场，
 * 先弹出来的确认框会被一并关掉、安装请求就此无声无息地没了
 * 之后才来的音频不必等它（用户又去开了别的文件，确认框被清掉也是他自己的选择）
 */
function scheduleInstall(
    audioQueue: Promise<void>,
    task: () => Promise<void>,
): void {
    // 从事件到达起计时：在安装链上排队的时间也算，前面几个请求的等待不能层层叠加
    // 前台 JS 计时（下同）：等的是可能卡在原生 provider 上的调用，原生计时器会排在它后面发不出去
    const queuedAudio = withTimeout(audioQueue, QUEUED_AUDIO_WAIT_MS, {
        runInBackground: false,
    }).catch(() => undefined);
    installing = installing
        .then(() => queuedAudio)
        .then(task)
        .catch(showInstallFailed);
}

/** 文件 URL 的路径部分（去掉 query / fragment、解开百分号编码）；解不开就按原样 */
function filePathOf(url: string): string {
    const path = url.replace(/[?#].*$/, '');
    try {
        return decodeURIComponent(path);
    } catch {
        return path;
    }
}

/**
 * 是插件文件就返回它的文件名（确认框里给人看），否则 null；恒 resolve
 * content:// 的路径段常是不透明 id、看不出后缀，改问 provider 的显示名；问不到按音频处理
 */
export async function pluginFileNameOf(url: string): Promise<string | null> {
    const name = filePathOf(url).split('/').pop() ?? '';
    if (PLUGIN_FILE_PATH.test(name)) {
        return name;
    }
    // 末段已是音频扩展名就不必再问 provider；不透明 id、或 .json 之类末段与实名不符的才问
    if (!/^content:\/\//i.test(url) || AUDIO_FILE_PATH.test(name)) {
        return null;
    }
    // 超时或出错都当问不到；迟到的结果丢弃
    const displayName = await withTimeout(
        findDisplayName(url),
        DISPLAY_NAME_TIMEOUT_MS,
        { runInBackground: false },
    ).catch(() => null);
    return displayName && PLUGIN_FILE_PATH.test(displayName)
        ? displayName
        : null;
}

/**
 * 从一键安装链接里取出要装的 http(s) 地址：逐个解码、规范化，丢掉坏的、去重
 * 整体编码过的（`https%3A%2F%2F...`）解一层；直接嵌入的 `https://...` 原样用——
 * 再解一层会把查询参数里的 `%26` 之类变成分隔符，改掉签名
 */
function parseInstallLink(url: string): string[] {
    const urls: string[] = [];
    for (const part of url.slice(INSTALL_URL_PREFIX.length).split(',')) {
        let decoded: string;
        try {
            decoded = /^https?:\/\//i.test(part)
                ? part
                : decodeURIComponent(part);
        } catch {
            continue;
        }
        const normalized = normalizeHttpUrl(decoded);
        if (normalized && !urls.includes(normalized)) {
            urls.push(normalized);
        }
    }
    return urls;
}

/** 外部链接触发的安装一律先确认：网页能随手拼出这种链接，不能让它静默装上插件 */
async function installPluginsFromLink(url: string): Promise<void> {
    const urls = parseInstallLink(url);
    if (urls.length === 0) {
        showInstallFailed();
        return;
    }
    if (rejectWhenBusy()) {
        return;
    }
    const ok = await showConfirmDialog({
        title: t('pluginManager.installConfirm.title'),
        message: t('pluginManager.installConfirm.fromUrls', {
            urls: urls.join('\n'),
        }),
        confirmText: t('pluginManager.installConfirm.confirm'),
    });
    if (!ok) {
        return;
    }
    await runInstall(async () => {
        const results: InstallResult[] = [];
        for (const pluginUrl of urls) {
            results.push(...(await pluginManager.installFromUrl(pluginUrl)));
        }
        return results;
    });
}

async function installPluginFile(url: string, name: string): Promise<void> {
    if (rejectWhenBusy()) {
        return;
    }
    const ok = await showConfirmDialog({
        title: t('pluginManager.installConfirm.title'),
        message: t('pluginManager.installConfirm.fromFile', { name }),
        confirmText: t('pluginManager.installConfirm.confirm'),
    });
    if (!ok) {
        return;
    }
    // file:// 解成本地路径（含百分号解码）；content:// 原样交给 RNFS 走 ContentResolver
    // 文件名交给安装器判类型：content:// 的 URI 末段未必是真实文件名
    await runInstall(() =>
        pluginManager.installFromFile(uriToLocalPath(url), { fileName: name }),
    );
}

/** 已有插件操作在跑时先提示、不弹确认：免得用户确认后才被告知装不了 */
function rejectWhenBusy(): boolean {
    if (!isPluginOpBusy()) {
        return false;
    }
    showToast(t('pluginManager.opInProgress'), { type: 'info' });
    return true;
}

/**
 * 交给插件页同一套后台安装编排：页顶横幅、完成后汇总 toast
 * 等这次安装结束才返回，安装链上的下一个请求不会撞上忙碌态；确认期间被别处抢先占用则提示稍后再试
 */
function runInstall(install: () => Promise<InstallResult[]>): Promise<void> {
    return new Promise(resolve => {
        const started = startPluginOp(
            'installing',
            async () => summarizeInstall(await install()),
            resolve,
        );
        if (!started) {
            showToast(t('pluginManager.opInProgress'), { type: 'info' });
            resolve();
        }
    });
}

function showInstallFailed(): void {
    showToast(t('pluginManager.installResult.invalid'), { type: 'error' });
}
