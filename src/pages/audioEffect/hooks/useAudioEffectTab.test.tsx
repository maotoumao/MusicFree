/**
 * 音效页 tab：路由参数做初值、再带参数进来时跟着切；访问过的 tab 才挂载，之后常驻
 */
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useAudioEffectTab, type AudioEffectTab } from './useAudioEffectTab';

let state!: ReturnType<typeof useAudioEffectTab>;
let renderer!: ReactTestRenderer;

function Probe({ params }: { params: { tab?: AudioEffectTab } | undefined }) {
    state = useAudioEffectTab(params);
    return null;
}

function render(params: { tab?: AudioEffectTab } | undefined) {
    act(() => {
        renderer = create(<Probe params={params} />);
    });
}

function update(params: { tab?: AudioEffectTab } | undefined) {
    act(() => renderer.update(<Probe params={params} />));
}

afterEach(() => {
    act(() => renderer.unmount());
});

it('缺省落在均衡器，只挂载均衡器', () => {
    render(undefined);
    expect(state.tab).toBe('equalizer');
    expect([...state.mounted]).toEqual(['equalizer']);
});

it('路由参数做初值：直接落在音效包，只挂载音效包', () => {
    render({ tab: 'packs' });
    expect(state.tab).toBe('packs');
    expect([...state.mounted]).toEqual(['packs']);
});

it('切过的 tab 常驻挂载', () => {
    render(undefined);
    act(() => state.setTab('effect'));
    act(() => state.setTab('equalizer'));
    expect(state.tab).toBe('equalizer');
    expect(state.mounted.has('effect')).toBe(true);
    expect(state.mounted.has('packs')).toBe(false);
});

it('再带参数进来：按新参数切，哪怕和上次同一个 tab', () => {
    const params = { tab: 'packs' as const };
    render(params);
    act(() => state.setTab('equalizer'));
    // 同一个参数对象重渲染：不动
    update(params);
    expect(state.tab).toBe('equalizer');
    // 新的一次导航（新参数对象）：切过去
    update({ tab: 'packs' });
    expect(state.tab).toBe('packs');
    // 不带 tab 再进来：回均衡器
    update(undefined);
    expect(state.tab).toBe('equalizer');
});
