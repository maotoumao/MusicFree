jest.mock('cheerio', () => ({}));
jest.mock('webdav', () => ({}));
jest.mock('@/infra/device', () => ({
    appVersion: '1.0.0-test',
    os: 'android',
}));

import { compile, createSandboxEnv } from './sandbox';

describe('plugin sandbox supportedMethods', () => {
    it('只实现旧名 getRecommendSheetsByTag（没有标签方法）→ 照样识别出推荐歌单能力', () => {
        const { supportedMethods } = compile(
            `
            module.exports = {
                platform: 'legacy-recommend',
                async getRecommendSheetsByTag() {
                    return { isEnd: true, data: [] };
                },
            };
            `,
            createSandboxEnv(() => ({})),
        );

        expect(supportedMethods).toContain('getRecommendPlaylistsByTag');
        expect(supportedMethods).not.toContain('getRecommendPlaylistTags');
    });
});
