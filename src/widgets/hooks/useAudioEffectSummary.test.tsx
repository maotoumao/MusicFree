/** 音效入口行的摘要：有音量提升时追加「音量 +3 dB」，单独开着也不显示「已关闭」 */
import { act, create } from 'react-test-renderer';

import { useAudioEffectSummary } from './useAudioEffectSummary';

const mockState = { active: false, effectId: null as string | null, boost: 0 };

jest.mock('@/core/audioEffect', () => ({
    useAudioEffectAvailable: () => true,
    useEngineStatus: () => 'ready',
    useAudioEffectActive: () => mockState.active,
    useEqPresetId: () => 'flat',
    useEqPresets: () => [{ id: 'flat', name: '原声' }],
    useCurrentEffectId: () => mockState.effectId,
    useEffectPresets: () => [{ id: 'ktv', name: 'KTV' }],
    useVolumeBoost: () => mockState.boost,
}));
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: { value: string }) =>
        params ? `${key}(${params.value})` : key,
}));
jest.mock('./usePresetLabel', () => ({
    usePresetLabel: () => (preset: { name: string }) => preset.name,
}));

function summary(state: Partial<typeof mockState>): string | undefined {
    Object.assign(mockState, { active: true, effectId: null, boost: 0 }, state);
    let result: string | undefined;
    const Probe = () => {
        result = useAudioEffectSummary();
        return null;
    };
    act(() => {
        create(<Probe />);
    });
    return result;
}

it('按均衡 · 音效 · 音量拼接，没有的那段省掉', () => {
    expect(summary({ active: false })).toBe('media.audioEffect.off');
    expect(summary({ boost: 3 })).toBe('原声 · volumeBoostRow.summary(+3 dB)');
    expect(summary({ effectId: 'ktv' })).toBe('原声 · KTV');
    expect(summary({ effectId: 'ktv', boost: 6 })).toBe(
        '原声 · KTV · volumeBoostRow.summary(+6 dB)',
    );
});
