import { setLocale, t } from '@/i18n';
import { LOCAL_MEDIA_PLATFORM } from '@/utils/media';

import { sourceLabel } from './sourceLabel';

afterEach(() => setLocale('zh-CN'));

it.each([
    ['zh-CN', '本地'],
    ['zh-TW', '本機'],
    ['en-US', 'Local'],
] as const)('%s 下本地来源显示为「%s」', (locale, label) => {
    setLocale(locale);
    expect(sourceLabel(LOCAL_MEDIA_PLATFORM, t)).toBe(label);
});

it('插件来源原样显示', () => {
    setLocale('en-US');
    expect(sourceLabel('示例音源', t)).toBe('示例音源');
});
