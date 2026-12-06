import { mixRgba, rgbaString, toRgba } from './rgba';

it('toRgba：十六进制 / rgba 字符串都拆成通道，可再调淡', () => {
    expect(toRgba('#ff8000')).toEqual({ r: 255, g: 128, b: 0, a: 1 });
    expect(toRgba('rgba(255, 255, 255, 0.78)')).toEqual({
        r: 255,
        g: 255,
        b: 255,
        a: 0.78,
    });
    expect(toRgba('rgba(255, 255, 255, 0.5)', 0.6).a).toBeCloseTo(0.3, 9);
});

it('toRgba：认不出的颜色不抛错', () => {
    const color = toRgba('not-a-color');
    expect(Number.isFinite(color.r + color.g + color.b + color.a)).toBe(true);
});

it('mixRgba：两端原样、中间线性', () => {
    const from = toRgba('rgba(255, 255, 255, 0.78)');
    const to = toRgba('#ff8000');
    expect(mixRgba(from, to, 0)).toBe('rgba(255, 255, 255, 0.78)');
    expect(mixRgba(from, to, 1)).toBe('rgba(255, 128, 0, 1)');
    expect(mixRgba(from, to, 0.5)).toBe('rgba(255, 192, 128, 0.89)');
});

it('mixRgba：越界与非有限的进度夹到两端，始终给出合法颜色', () => {
    const from = toRgba('#000000');
    const to = toRgba('#ffffff');
    expect(mixRgba(from, to, -3)).toBe(rgbaString(from));
    expect(mixRgba(from, to, 7)).toBe(rgbaString(to));
    expect(mixRgba(from, to, NaN)).toBe(rgbaString(from));
    expect(mixRgba(from, to, Infinity)).toBe(rgbaString(to));
});
