import { sourcePluginOf } from './sourcePlugin';

import type { Plugin } from './types';
import type { MediaBase } from '@/types';

const plugin = (platform: string, methods: string[]) =>
    ({ platform, supportedMethods: new Set(methods) } as unknown as Plugin);

const own = plugin('src', ['getMediaSource']);
const item = { platform: 'src', id: '1' } as MediaBase;

function manager(alt: string | null, installed: Plugin[]) {
    const byPlatform = (p: string) => installed.find(x => x.platform === p);
    return {
        getAlternative: () => alt,
        getByPlatform: byPlatform,
        getByMediaItem: (m: MediaBase) => byPlatform(m.platform),
    };
}

describe('sourcePluginOf（播放、下载取源共用）', () => {
    it('设了替代插件且它能解析音源：用替代插件', () => {
        const alt = plugin('alt', ['getMediaSource']);
        expect(sourcePluginOf(manager('alt', [own, alt]), item)).toBe(alt);
    });

    it.each([
        ['没设替代插件', null, []],
        ['替代插件没装', 'alt', []],
        ['替代插件不能解析音源', 'alt', [plugin('alt', ['search'])]],
    ])('%s：用条目自己的插件', (_label, alt, extra) => {
        expect(sourcePluginOf(manager(alt, [own, ...extra]), item)).toBe(own);
    });
});
