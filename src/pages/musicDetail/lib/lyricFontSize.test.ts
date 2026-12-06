import { lyricTextSizes } from './lyricFontSize';

jest.mock('@/design', () => ({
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
