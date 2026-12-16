/**
 * 均衡预设顺序：原声、其余内置预设、音效包里的均衡预设、自定义（最后）
 */
import { act, create } from 'react-test-renderer';

import { useEqPresetOptions } from './useEqPresetOptions';

import type { EqPresetOption } from './useEqPresetOptions';

const mockPresets = [
    { id: 'builtin/pop', builtin: true, name: 'pop' },
    { id: 'builtin/flat', builtin: true, name: 'flat' },
    { id: 'builtin/rock', builtin: true, name: 'rock' },
    { id: 'demo/warm', builtin: false, name: 'Warm', packName: 'Demo' },
];

jest.mock('@/core/audioEffect', () => ({
    FLAT_EQ_PRESET_ID: 'builtin/flat',
    useEqPresets: () => mockPresets,
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('./usePresetLabel', () => ({
    usePresetLabel: () => (p: { name: string }) => p.name,
}));

function optionsOf(): readonly EqPresetOption[] {
    let result: readonly EqPresetOption[] = [];
    function Probe() {
        result = useEqPresetOptions();
        return null;
    }
    act(() => {
        create(<Probe />);
    });
    return result;
}

it('原声最前，其余内置、音效包预设随后，自定义最后', () => {
    expect(optionsOf()).toEqual([
        { presetId: 'builtin/flat', label: 'flat' },
        { presetId: 'builtin/pop', label: 'pop' },
        { presetId: 'builtin/rock', label: 'rock' },
        { presetId: 'demo/warm', label: 'Warm' },
        { presetId: null, label: 'media.audioEffect.custom' },
    ]);
});
