/** 音效调节面板的旋钮：拖动被取消时提交回起点；没有开始过的取消（按住不动再松手）不改值 */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showEffectParamsPanel } from './EffectParamsPanel';

/** 旋钮值：旋钮行自己订阅，写入后通知它重渲染 */
const mockKnob = {
    value: 0.8,
    listeners: new Set<() => void>(),
    set(_id: string, v: number) {
        mockKnob.value = v;
        mockKnob.listeners.forEach(notify => notify());
    },
};
const mockAudioEffect = {
    previewKnob: jest.fn(mockKnob.set),
    commitKnob: jest.fn(mockKnob.set),
};
const mockEffect = { preset: { id: 'p' }, knobs: [{ id: 'amount' }] };

jest.mock('@/core/audioEffect', () => ({
    get audioEffect() {
        return mockAudioEffect;
    },
    useCurrentEffectPreset: () => mockEffect,
    useKnobValue: () =>
        jest.requireActual<typeof React>('react').useSyncExternalStore(
            notify => {
                mockKnob.listeners.add(notify);
                return () => mockKnob.listeners.delete(notify);
            },
            () => mockKnob.value,
        ),
}));
jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/IconButton', () => ({
    IconButton: 'IconButton',
    iconButtonEdgeInset: () => 0,
}));
jest.mock('@/components/ui/Slider', () => ({ Slider: 'Slider' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        borderWidth: token,
        layout: token,
        space: token,
        useColors: () => new Proxy({}, { get: () => '#000' }),
    };
});
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/widgets/audioEffect/effectIcon', () => ({
    effectIconOf: () => 'sliders',
}));
jest.mock('@/widgets/audioEffect/knobFormat', () => ({
    formatKnobPercent: String,
    knobStep: () => undefined,
}));
jest.mock('@/widgets/hooks/usePresetLabel', () => ({
    useKnobLabel: () => () => 'amount',
    usePresetDescription: () => () => '',
    usePresetLabel: () => () => 'preset',
}));
jest.mock('@/widgets/hooks/useShareExport', () => ({
    useShareExport: () => jest.fn(),
}));

const Panel = showEffectParamsPanel as unknown as React.ComponentType<{
    close: () => void;
}>;

let renderer: ReactTestRenderer;

const slider = () => renderer.root.findByType('Slider' as never).props;

it('取消只回退本次拖动；没有起点的取消不提交', () => {
    act(() => {
        renderer = create(<Panel close={jest.fn()} />);
    });
    // 从 0.8 拖到 0.2 松手
    act(() => slider().onChangeStart());
    act(() => slider().onChange(0.2));
    act(() => slider().onChangeEnd(0.2));
    expect(slider().value).toBe(0.2);
    mockAudioEffect.commitKnob.mockClear();
    // 按住不动再松手：手势直接取消，没有 start
    act(() => slider().onChangeCancel());
    expect(mockAudioEffect.commitKnob).not.toHaveBeenCalled();
    // 拖到一半被父手势抢走：回到这次的起点
    act(() => slider().onChangeStart());
    act(() => slider().onChange(0.5));
    act(() => slider().onChangeCancel());
    expect(mockAudioEffect.commitKnob.mock.calls).toEqual([['amount', 0.2]]);
    expect(slider().value).toBe(0.2);
});
