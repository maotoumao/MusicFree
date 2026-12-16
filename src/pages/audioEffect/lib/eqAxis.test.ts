import { GRAPHIC_EQ } from '@/core/audioEffect';

import {
    bandPosition,
    EQ_AXIS_FREQS,
    EQ_AXIS_POSITIONS,
    hzAtPosition,
} from './eqAxis';

jest.mock('@/core/audioEffect', () => ({
    GRAPHIC_EQ: {
        freqs: [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    },
}));

it('两端是 20 Hz / 20 kHz，每段中心正对推杆中心', () => {
    expect(hzAtPosition(0)).toBeCloseTo(20);
    expect(hzAtPosition(1)).toBeCloseTo(20000);
    GRAPHIC_EQ.freqs.forEach((hz, i) => {
        expect(hzAtPosition(bandPosition(i))).toBeCloseTo(hz);
    });
});

it('段间按对数插值：两段正中是两者的几何平均', () => {
    const mid = (bandPosition(4) + bandPosition(5)) / 2;
    expect(hzAtPosition(mid)).toBeCloseTo(Math.sqrt(500 * 1000));
});

it('取样点等距、频率单调递增，越界夹住', () => {
    expect(EQ_AXIS_POSITIONS[0]).toBe(0);
    expect(EQ_AXIS_POSITIONS[EQ_AXIS_POSITIONS.length - 1]).toBe(1);
    for (let i = 1; i < EQ_AXIS_FREQS.length; i += 1) {
        expect(EQ_AXIS_FREQS[i]!).toBeGreaterThan(EQ_AXIS_FREQS[i - 1]!);
    }
    expect(hzAtPosition(-1)).toBeCloseTo(20);
    expect(hzAtPosition(2)).toBeCloseTo(20000);
});
