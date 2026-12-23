/** 音量提升的读数（+3 dB）；0 由调用方显示「已关闭」或不显示 */
function formatVolumeBoost(db: number): string {
    return `+${db} dB`;
}

export { formatVolumeBoost };
