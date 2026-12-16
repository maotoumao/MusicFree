/**
 * 音效页的数值展示：频段增益、中心频率、旋钮位置
 */

/** dB → 紧凑展示（+3.5 / 0 / −2）：频段列只有三十来 dp 宽，单位交给读屏文案 */
function formatDb(db: number): string {
    const rounded = Math.round(db * 10) / 10;
    if (rounded > 0) {
        return `+${rounded}`;
    }
    if (rounded < 0) {
        return `−${-rounded}`;
    }
    return '0';
}

/** 中心频率 → 展示（31 / 500 / 1k / 16k） */
function formatHz(hz: number): string {
    return hz >= 1000 ? `${Math.round(hz / 100) / 10}k` : `${hz}`;
}

/** 中心频率 → 带单位的完整写法（读屏用：31 Hz / 1 kHz） */
function formatHzWithUnit(hz: number): string {
    return hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`;
}

/** 旋钮位置 0..1 → 百分比 */
function formatPercent(value: number): string {
    return `${Math.round(value * 100)}%`;
}

export { formatDb, formatHz, formatHzWithUnit, formatPercent };
