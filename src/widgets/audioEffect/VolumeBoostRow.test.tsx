/** 「音量提升」一行：拖动被取消时提交回起点；没有开始过的取消（按住不动再松手）不改值 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VolumeBoostRow } from './VolumeBoostRow';

const mockBoost = { value: 6 };
const mockAudioEffect = {
    previewVolumeBoost: jest.fn((db: number) => (mockBoost.value = db)),
    commitVolumeBoost: jest.fn((db: number) => (mockBoost.value = db)),
};

jest.mock('@/components/ui/Slider', () => ({ Slider: 'Slider' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/core/audioEffect', () => ({
    get audioEffect() {
        return mockAudioEffect;
    },
    useVolumeBoost: () => mockBoost.value,
    VOLUME_BOOST: { min: 0, max: 6, step: 1 },
}));

let renderer: ReactTestRenderer;

function render(): void {
    act(() => {
        if (renderer) renderer.update(<VolumeBoostRow />);
        else renderer = create(<VolumeBoostRow />);
    });
}
const slider = () => renderer.root.findByType('Slider' as never).props;

it('取消只回退本次拖动；没有起点的取消不提交', () => {
    render();
    // 拖到 0 松手
    slider().onChangeStart();
    slider().onChange(0);
    slider().onChangeEnd(0);
    render();
    expect(mockBoost.value).toBe(0);
    mockAudioEffect.commitVolumeBoost.mockClear();
    // 按住不动再松手：手势直接取消，没有 start
    slider().onChangeCancel();
    expect(mockAudioEffect.commitVolumeBoost).not.toHaveBeenCalled();
    // 拖到一半被父手势抢走：回到这次的起点
    slider().onChangeStart();
    slider().onChange(4);
    render();
    slider().onChangeCancel();
    expect(mockAudioEffect.commitVolumeBoost.mock.calls).toEqual([[0]]);
});
