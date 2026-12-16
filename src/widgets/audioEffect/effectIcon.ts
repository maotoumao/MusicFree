/**
 * 音效预设 → 图标（音效专用的自绘线条图标 fx-*，与 lucide 同为 24 画布、currentColor；尺寸 / 线宽 / 颜色由 Icon 的 token 统一）
 * 认识的内置音效按引擎 nameKey 各取一个含义直观的图标；
 * 导入的音效（音效包里的预设，core 不暴露节点类型）和引擎以后新增、界面还不认识的内置音效统一用通用图标
 */
import type { IconName } from '@/components/ui/icons.generated';
import type { PresetSummary } from '@/core/audioEffect';

/** 引擎内置音效 nameKey → 图标 */
const BUILTIN_ICONS: Record<string, IconName> = {
    bassBoost: 'fx-bass-boost',
    vocalBoost: 'fx-vocal-boost',
    clarity: 'fx-clarity',
    wideStereo: 'fx-wide-stereo',
    crossfeed: 'fx-crossfeed',
    nightMode: 'fx-night-mode',
    concert: 'fx-concert',
    studio: 'fx-studio',
    ktv: 'fx-ktv',
    hall: 'fx-hall',
    surround: 'fx-surround',
};

/** 「无」 */
const NONE_ICON: IconName = 'fx-none';
/** 导入的音效、界面不认识的内置音效 */
const GENERIC_ICON: IconName = 'fx-generic';

/** null = 「无」 */
function effectIconOf(
    preset: Pick<PresetSummary, 'builtin' | 'name'> | null,
): IconName {
    if (!preset) {
        return NONE_ICON;
    }
    // hasOwn：nameKey 来自引擎，`constructor` 之类不能落到原型上
    const known =
        preset.builtin &&
        Object.prototype.hasOwnProperty.call(BUILTIN_ICONS, preset.name);
    return (known && BUILTIN_ICONS[preset.name]) || GENERIC_ICON;
}

export { effectIconOf };
