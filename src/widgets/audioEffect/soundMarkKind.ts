/**
 * 音效预设 → 小图种类：内置音效按引擎 nameKey 对应各自的图；
 * 音效包里的预设（core 不暴露节点类型）和引擎以后新增、界面还不认识的内置音效都用通用图
 */
import type { SoundMarkKind } from '@/components/ui/SoundMark';
import type { PresetSummary } from '@/core/audioEffect';

/** 引擎内置音效 nameKey → 小图 */
const BUILTIN_MARKS: Record<string, SoundMarkKind> = {
    bassBoost: 'bassBoost',
    vocalBoost: 'vocalBoost',
    clarity: 'clarity',
    wideStereo: 'wideStereo',
    crossfeed: 'crossfeed',
    nightMode: 'nightMode',
    concert: 'concert',
    studio: 'studio',
    ktv: 'ktv',
    hall: 'hall',
    surround: 'surround',
};

/** null = 「无」 */
function soundMarkKindOf(
    preset: Pick<PresetSummary, 'builtin' | 'name'> | null,
): SoundMarkKind {
    if (!preset) {
        return 'none';
    }
    // hasOwn：nameKey 来自引擎，`constructor` 之类不能落到原型上
    const known =
        preset.builtin &&
        Object.prototype.hasOwnProperty.call(BUILTIN_MARKS, preset.name);
    return (known && BUILTIN_MARKS[preset.name]) || 'generic';
}

export { soundMarkKindOf };
