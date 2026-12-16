/**
 * 音效旋钮的展示换算：调节面板与当前音效条共用
 */
import type { KnobView } from '@/core/audioEffect';

/** 旋钮位置 0..1 → 百分比 */
function formatKnobPercent(value: number): string {
    return `${Math.round(value * 100)}%`;
}

/** 引擎给了步进就按步进吸附（换算到 0..1）；音效包的旋钮连续 */
function knobStep(knob: Pick<KnobView, 'range'>): number | undefined {
    const range = knob.range;
    if (!range || range.step <= 0 || !(range.max > range.min)) {
        return undefined;
    }
    return range.step / (range.max - range.min);
}

export { formatKnobPercent, knobStep };
