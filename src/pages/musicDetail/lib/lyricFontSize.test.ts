import { lyricFontScaleFor, lyricTextSizes } from './lyricFontSize';

jest.mock('@/design', () => ({
    breakpoints: { tabletMinEdge: 600 },
    space: { lg: 16 },
    fontSize: { xs: 12, sm: 13, md: 15, lg: 17, xl: 20, '2xl': 24, '3xl': 30 },
    lineHeightMultiplier: { normal: 1.4 },
}));

it('主行沿用档位字号；音译与背景人声小一档，背景人声的音译再小一档', () => {
    const standard = lyricTextSizes('standard');
    expect(standard.main.fontSize).toBe(17);
    expect(standard.romanization.fontSize).toBe(15);
    expect(standard.background.fontSize).toBe(15);
    expect(standard.backgroundRomanization.fontSize).toBe(13);
    expect(lyricTextSizes('xlarge').main.fontSize).toBe(24);
    expect(lyricTextSizes('xlarge').romanization.fontSize).toBe(20);
});

it('最小档：往下不越过最小字号', () => {
    const small = lyricTextSizes('small');
    expect(small.main.fontSize).toBe(15);
    expect(small.background.fontSize).toBe(13);
    expect(small.backgroundRomanization.fontSize).toBe(12);
});

it('行高随各自字号', () => {
    const { main, romanization } = lyricTextSizes('large');
    expect(main.lineHeight).toBeCloseTo(20 * 1.4, 9);
    expect(romanization.lineHeight).toBeCloseTo(17 * 1.4, 9);
});

describe('大屏放大（#750）', () => {
    // 最大档基准 24dp × 每行 11 字 = 264，再加两侧内距 32：歌词画布宽于 296 才按栏宽放大
    it('手机任何朝向都不放大，歌词栏再宽也一样', () => {
        expect(lyricFontScaleFor(412, 915, 380)).toBe(1);
        expect(lyricFontScaleFor(915, 412, 800)).toBe(1);
        expect(lyricFontScaleFor(599, 1280, 567)).toBe(1);
    });

    it('车机 1280×720 横屏（歌词栏约 616）：按最小边放大', () => {
        expect(lyricFontScaleFor(1280, 720, 616)).toBeCloseTo(720 / 412, 9);
        expect(lyricTextSizes('xlarge', 720 / 412).main.fontSize).toBe(42);
    });

    it('车机 / 7 寸平板 1024×600 横屏（歌词栏约 368）：按栏宽封顶，最大档一行约 11 字', () => {
        const scale = lyricFontScaleFor(1024, 600, 368);
        expect(scale).toBeCloseTo(336 / 264, 9);
        expect(lyricTextSizes('xlarge', scale).main.fontSize).toBe(31);
    });

    it('上限 2 倍；栏比基准还窄（含还没量到宽度）时不放大', () => {
        expect(lyricFontScaleFor(1366, 1024, 1300)).toBe(2);
        expect(lyricFontScaleFor(1024, 600, 290)).toBe(1);
        expect(lyricFontScaleFor(1280, 720, 0)).toBe(1);
    });

    it('放大后字号取整，行高随字号', () => {
        const sizes = lyricTextSizes('large', 1.5);
        expect(sizes.main.fontSize).toBe(30);
        expect(sizes.main.lineHeight).toBeCloseTo(30 * 1.4, 9);
        expect(sizes.romanization.fontSize).toBe(26);
        expect(lyricTextSizes('standard', 1).main.fontSize).toBe(17);
    });
});
