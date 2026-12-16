/**
 * 全部均衡预设面板：自定义单独一行放最后；已选中自定义再点 = 去调音台（从音效页打开时只收起面板）
 */
import React from 'react';
import {
    act,
    create,
    type ReactTestRenderer,
    type ReactTestRendererJSON,
} from 'react-test-renderer';

import { showEqPresetPanel } from './EqPresetPanel';

import type { EqPresetPanelOptions } from './EqPresetPanel';

const mockFx = { selectEqCustom: jest.fn(), selectEqPreset: jest.fn() };
const mockNavigate = jest.fn();
const mockState = { presetId: null as string | null };
const mockOptions = [
    ...Array.from({ length: 13 }, (_, i) => ({
        presetId: `builtin/p${i}`,
        label: `p${i}`,
    })),
    { presetId: null, label: 'custom' },
];

jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
}));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/IconButton', () => ({
    IconButton: 'IconButton',
    iconButtonEdgeInset: (n: number) => n,
}));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/core/audioEffect', () => ({
    get audioEffect() {
        return mockFx;
    },
    useEqPresetId: () => mockState.presetId,
}));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    layout: { screenGutter: 16 },
    opacity: { pressed: 0.7 },
    radius: { lg: 12 },
    space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, '3xl': 40 },
    useColors: () => ({
        primary: '#00f',
        primarySoft: '#ccf',
        surfaceVariant: '#eee',
    }),
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/infra/navigation', () => ({
    navigationRef: {
        navigate: (...args: unknown[]) => mockNavigate(...args),
    },
}));
jest.mock('@/widgets/audioEffect/EqMiniCurve', () => ({
    EqMiniCurve: 'EqMiniCurve',
}));
jest.mock('@/widgets/hooks/useEqPresetOptions', () => ({
    useEqPresetOptions: () => mockOptions,
}));

const Panel = showEqPresetPanel as unknown as React.ComponentType<{
    payload: EqPresetPanelOptions | undefined;
    close: () => void;
}>;

type JsonNode = ReactTestRendererJSON;

let renderer!: ReactTestRenderer;
const close = jest.fn();

function render(payload?: EqPresetPanelOptions) {
    act(() => {
        renderer = create(<Panel payload={payload} close={close} />);
    });
}

function findJson(
    node: ReturnType<ReactTestRenderer['toJSON']>,
    match: (node: JsonNode) => boolean,
): JsonNode | undefined {
    if (!node || typeof node === 'string') {
        return undefined;
    }
    if (Array.isArray(node)) {
        return node.map(n => findJson(n, match)).find(Boolean);
    }
    if (match(node)) {
        return node;
    }
    return (node.children ?? [])
        .map(child => findJson(child as JsonNode, match))
        .find(Boolean);
}

/** 某个可点的块（按无障碍名找；取最外层的 Pressable） */
function tile(label: string) {
    return renderer.root.findAll(
        node =>
            node.props.accessibilityLabel === label &&
            typeof node.props.onPress === 'function',
    )[0]!;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockState.presetId = null;
});

afterEach(() => {
    act(() => renderer.unmount());
});

it('预设排 3 列：末行不满补空位，每行都是 3 格；自定义单独一行在最后', () => {
    mockState.presetId = 'builtin/p0';
    render();
    const grid = findJson(
        renderer.toJSON(),
        node => node.props.accessibilityRole === 'radiogroup',
    )!;
    // 13 个预设 = 5 行，加自定义一行
    const children = grid.children as JsonNode[];
    expect(children).toHaveLength(6);
    for (const row of children.slice(0, 5)) {
        expect(row.children).toHaveLength(3);
    }
    expect(children[5]!.props.accessibilityLabel).toBe('custom');
});

it('自定义没选中：点了切到自定义，面板不收', () => {
    mockState.presetId = 'builtin/p0';
    render();
    act(() => tile('custom').props.onPress());
    expect(mockFx.selectEqCustom).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
});

it('已选中自定义再点：收起面板并跳到音效页的均衡器 tab', () => {
    render();
    act(() => tile('custom').props.onPress());
    expect(mockFx.selectEqCustom).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('AudioEffect', {
        tab: 'equalizer',
    });
});

it('从音效页打开时，已选中自定义再点只收起面板', () => {
    render({ mixerOnScreen: true });
    act(() => tile('custom').props.onPress());
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
});

it('「打开调音台」提示只在再点会跳转时显示', () => {
    render();
    expect(tile('custom').props.accessibilityHint).toBeTruthy();
    act(() => renderer.unmount());
    render({ mixerOnScreen: true });
    expect(tile('custom').props.accessibilityHint).toBeUndefined();
});
