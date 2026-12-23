/** 插件方法名：探测插件实现了哪些、按规范名找到实现 */

/** 与 core/plugin 的方法契约一致（wire，冻结） */
const METHOD_NAMES = [
    'search',
    'getMediaSource',
    'getMusicInfo',
    'getLyric',
    'getAlbumInfo',
    'getArtistWorks',
    'getPlaylistInfo',
    'getTopLists',
    'getTopListDetail',
    'getRecommendPlaylistTags',
    'getRecommendPlaylistsByTag',
    'getMusicComments',
    'importMusicItem',
    'importPlaylist',
];

/** 规范名 → 旧名：只实现旧名的插件照样可用 */
const DEPRECATED_NAMES: Record<string, string> = {
    getPlaylistInfo: 'getMusicSheetInfo',
    importPlaylist: 'importMusicSheet',
    getRecommendPlaylistTags: 'getRecommendSheetTags',
    getRecommendPlaylistsByTag: 'getRecommendSheetsByTag',
};

type Method = (...args: unknown[]) => unknown;

function findMethod(
    definition: Record<string, unknown>,
    name: string,
): Method | undefined {
    const direct = definition[name];
    if (typeof direct === 'function') return direct as Method;
    const deprecated = DEPRECATED_NAMES[name];
    const legacy =
        deprecated === undefined ? undefined : definition[deprecated];
    return typeof legacy === 'function' ? (legacy as Method) : undefined;
}

/** 加载结束时取一次；之后再挂到 exports 上的方法不识别 */
function collectMethods(
    definition: Record<string, unknown>,
): Map<string, Method> {
    const methods = new Map<string, Method>();
    for (const name of METHOD_NAMES) {
        const method = findMethod(definition, name);
        if (method) methods.set(name, method);
    }
    return methods;
}

export { collectMethods };
export type { Method };
