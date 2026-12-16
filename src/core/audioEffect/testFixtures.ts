/**
 * 测试夹具（只给 *.test.ts 用）：与引擎 builtinListJson() 同形的内置音效清单、一个音效包风格的音效预设
 * 清单内容取自私有引擎的内置表（cpp/audio-fx/src/Builtins.cpp）里的几项
 */
import type { EffectPreset, EngineSupport } from './spec/types';

const BUILTIN_LIST_JSON = JSON.stringify({
    chainVersion: 1,
    builtins: [
        {
            id: 'bassBoost',
            nameKey: 'bassBoost',
            maxGainDb: 6,
            peakGainDb: 2.5,
            knobs: [
                {
                    id: 'intensity',
                    labelKey: 'intensity',
                    min: 0,
                    max: 1,
                    default: 0.5,
                    step: 0.01,
                },
            ],
        },
        {
            id: 'concert',
            nameKey: 'concert',
            maxGainDb: 0,
            knobs: [
                {
                    id: 'space',
                    labelKey: 'space',
                    min: 0,
                    max: 1,
                    default: 0.5,
                    step: 0.01,
                },
            ],
        },
        {
            id: 'surround',
            nameKey: 'surround',
            maxGainDb: 2,
            peakGainDb: 1,
            knobs: [
                {
                    id: 'width',
                    labelKey: 'width',
                    min: 0,
                    max: 1,
                    default: 0.5,
                    step: 0.01,
                },
                {
                    id: 'space',
                    labelKey: 'space',
                    min: 0,
                    max: 1,
                    default: 0.4,
                    step: 0.01,
                },
            ],
        },
    ],
});

/** 音效包风格的预设：低频搁架 + 立体声，一个旋钮同时推两个参数 */
const PACK_EFFECT: EffectPreset = {
    id: 'pack/warm',
    name: 'Warm',
    kind: 'effect',
    nodes: [
        {
            id: 'shape',
            type: 'eq',
            bypass: false,
            bands: [
                { filter: 'highpass', freq: 25, q: 0.71, gain: 0 },
                { filter: 'lowshelf', freq: 105, q: 0.71, gain: 5.5 },
            ],
        },
        { id: 'wide', type: 'stereo', bypass: false, width: 1.2 },
    ],
    knobs: [
        {
            id: 'intensity',
            label: 'Intensity',
            default: 0.5,
            targets: [
                { node: 'shape', param: 'bands.1.gain', from: 2, to: 9 },
                { node: 'wide', param: 'width', from: 1, to: 1.6 },
            ],
        },
    ],
};

/** 引用内置混响、前面再加一段 EQ 的包内预设（契约 §11：包里的链可以引用 builtin） */
const PACK_WITH_BUILTIN: EffectPreset = {
    id: 'pack/brightHall',
    name: 'Bright hall',
    kind: 'effect',
    nodes: [
        {
            id: 'tilt',
            type: 'eq',
            bypass: false,
            bands: [{ filter: 'highshelf', freq: 6000, q: 0.71, gain: 3 }],
        },
        {
            id: 'concert',
            type: 'builtin',
            bypass: false,
            knobs: { space: 0.8 },
        },
    ],
    knobs: [
        {
            id: 'space',
            label: 'Space',
            default: 0.8,
            targets: [{ node: 'concert', param: 'space', from: 0, to: 1 }],
        },
    ],
};

/** 引擎能力：内置音效 id → 旋钮 id（旋钮都是 0..1） */
function builtinSupport(
    effects: Record<string, string[]>,
    chainVersion = 1,
): EngineSupport {
    return {
        chainVersion,
        builtins: new Map(
            Object.entries(effects).map(([id, knobs]) => [
                id,
                knobs.map(knob => ({
                    id: knob,
                    labelKey: knob,
                    min: 0,
                    max: 1,
                    default: 0.5,
                    step: 0.01,
                })),
            ]),
        ),
    };
}

export { BUILTIN_LIST_JSON, builtinSupport, PACK_EFFECT, PACK_WITH_BUILTIN };
