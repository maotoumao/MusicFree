/**
 * 投放设备面板各状态的渲染：搜索中 / 空状态 / 设备列表 / 连接中 / 投放中 / 无局域网 / 失败红条
 * core 用可控假实现，UI 组件替换成字符串元素，只看结构与交互回调
 */
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { showCastDevicePanel } from './CastDevicePanel';

import type { CastDevice, CastProblem, CastState } from '@/core/cast';

const mockCast = {
    state: null as unknown as CastState,
    devices: [] as CastDevice[],
    searching: false,
    lan: true,
    problem: null as CastProblem | null,
    lastDevice: null as { udn: string } | null,
    api: {
        openPanel: jest.fn(),
        closePanel: jest.fn(),
        rescan: jest.fn(),
        connect: jest.fn(() => Promise.resolve()),
        disconnect: jest.fn(() => Promise.resolve()),
        switchToLocal: jest.fn(() => Promise.resolve()),
        setRemoteVolume: jest.fn(() => Promise.resolve()),
        getDiagnostics: jest.fn(() => Promise.resolve('')),
    },
};

jest.mock('@/core/cast', () => ({
    get cast() {
        return mockCast.api;
    },
    useCastState: () => mockCast.state,
    useCastDevices: () => ({
        devices: mockCast.devices,
        searching: mockCast.searching,
    }),
    useLanAvailable: () => mockCast.lan,
    useCastProblem: () => mockCast.problem,
}));
jest.mock('@/core/config', () => ({
    useConfig: () => mockCast.lastDevice,
}));
jest.mock('@/core/player', () => ({
    PlaybackState: { Playing: 'playing', Buffering: 'b', Loading: 'l' },
    usePlaybackState: () => 'playing',
}));
jest.mock('@/components/overlay', () => ({
    definePanel: (view: unknown) => view,
}));
jest.mock('@/components/ui/Button', () => ({ Button: 'Button' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/PanelRow', () => ({ PanelRow: 'PanelRow' }));
jest.mock('@/components/ui/Slider', () => ({ Slider: 'Slider' }));
jest.mock('@/components/ui/Spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@/components/ui/Tag', () => ({ Tag: 'Tag' }));
jest.mock('@/components/ui/Text', () => ({ Text: 'Text' }));
jest.mock('@/design', () => {
    const token = new Proxy({}, { get: () => 8 });
    return {
        borderWidth: token,
        iconSize: token,
        layout: token,
        radius: token,
        space: token,
        useColors: () => new Proxy({}, { get: () => '#000' }),
    };
});
jest.mock('@/i18n', () => ({
    useT: () => (key: string, params?: Record<string, unknown>) =>
        `${key}${params ? JSON.stringify(params) : ''}`,
}));
jest.mock('@/infra/share', () => ({ shareText: jest.fn() }));
jest.mock('@/widgets/cast/castProblemText', () => ({
    castProblemText: (p: CastProblem) => `problem:${p.code}`,
}));

const Panel = showCastDevicePanel as unknown as React.ComponentType<
    Record<string, unknown>
>;

const TV: CastDevice = {
    udn: 'uuid:tv',
    name: '客厅电视',
    manufacturer: 'Acme',
    model: 'X1',
    hasVolume: true,
};
const SPEAKER: CastDevice = {
    udn: 'uuid:speaker',
    name: '书房音箱',
    manufacturer: '',
    model: '',
    hasVolume: false,
};

function stateOf(
    phase: CastState['phase'],
    target: CastDevice | null = null,
): CastState {
    return { phase, target, format: null, remoteVolume: 30, latencyMs: null };
}

let renderer: ReactTestRenderer;

function render() {
    act(() => {
        renderer = create(<Panel />);
    });
}

function text(): string {
    return JSON.stringify(renderer.toJSON());
}

/** 设备行：带 deviceRow 无障碍标签的 Pressable */
function rowOf(name: string) {
    return renderer.root.find(
        node =>
            typeof node.props.accessibilityLabel === 'string' &&
            node.props.accessibilityLabel.includes(`"name":"${name}"`) &&
            typeof node.props.onPress !== 'string',
    );
}

function buttonOf(label: string) {
    return renderer.root
        .findAllByType('Button' as never)
        .find(node => node.props.children === label)!;
}

function localRow() {
    return renderer.root.findByType('PanelRow' as never);
}

beforeEach(() => {
    jest.clearAllMocks();
    mockCast.state = stateOf('idle');
    mockCast.devices = [];
    mockCast.searching = false;
    mockCast.lan = true;
    mockCast.problem = null;
    mockCast.lastDevice = null;
});
afterEach(() => act(() => renderer.unmount()));

it('打开时开始搜索，关闭时停止', () => {
    render();
    expect(mockCast.api.openPanel).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
    expect(mockCast.api.closePanel).toHaveBeenCalledTimes(1);
    render(); // 给 afterEach 一个可卸载的实例
});

it('搜索中：显示「正在搜索」，不显示空状态', () => {
    mockCast.searching = true;
    render();
    expect(text()).toContain('castPanel.searching');
    expect(text()).not.toContain('castPanel.empty');
});

it('已有设备时还在搜：转圈放标题旁，不在列表底部占行', () => {
    mockCast.devices = [TV];
    mockCast.searching = true;
    render();
    const labelled = renderer.root.findAll(
        node => node.props.accessibilityLabel === 'castPanel.searching',
    );
    expect(labelled.length).toBeGreaterThan(0);
    // 列表底部的「正在搜索…」文字行不出现
    const rowTexts = renderer.root
        .findAllByType('Text' as never)
        .filter(node => node.props.children === 'castPanel.searching');
    expect(rowTexts).toHaveLength(0);
});

it('一轮搜完没有设备：空状态 + 排查建议 + 重新搜索', () => {
    render();
    expect(text()).toContain('castPanel.empty');
    expect(text()).toContain('castPanel.tips.sameWifi');
    act(() => buttonOf('castPanel.rescan').props.onPress());
    expect(mockCast.api.rescan).toHaveBeenCalledTimes(1);
});

it('设备列表：厂商 · 型号副标题、上次使用标记，点设备即连接', () => {
    mockCast.devices = [TV, SPEAKER];
    mockCast.lastDevice = { udn: SPEAKER.udn };
    render();
    expect(text()).toContain('Acme · X1');
    const tags = renderer.root
        .findAllByType('Tag' as never)
        .filter(node => node.props.label === 'castPanel.lastUsed');
    expect(tags).toHaveLength(1);
    act(() => rowOf('客厅电视').props.onPress());
    expect(mockCast.api.connect).toHaveBeenCalledWith(TV);
});

it('连接中：目标行显示取消，其他行与本机禁用；目标不在列表里也补上', () => {
    mockCast.devices = [SPEAKER];
    mockCast.state = stateOf('connecting', TV);
    render();
    expect(text()).toContain('castPanel.connecting');
    expect(rowOf('书房音箱').props.disabled).toBe(true);
    expect(localRow().props.disabled).toBe(true);
    act(() => buttonOf('castPanel.cancel').props.onPress());
    expect(mockCast.api.disconnect).toHaveBeenCalledTimes(1);
});

it('投放中：顶部卡片显示当前设备，列表不重复；点本机切回手机', () => {
    mockCast.devices = [TV, SPEAKER];
    mockCast.state = stateOf('casting', TV);
    render();
    expect(renderer.root.findAllByType('Slider' as never)).toHaveLength(1);
    const rows = renderer.root.findAll(
        node =>
            typeof node.props.accessibilityLabel === 'string' &&
            node.props.accessibilityLabel.startsWith(
                'castPanel.a11y.deviceRow',
            ),
        { deep: true },
    );
    expect(
        rows.some(node => node.props.accessibilityLabel.includes('客厅电视')),
    ).toBe(false);
    expect(localRow().props.selected).toBe(false);
    act(() => localRow().props.onPress());
    expect(mockCast.api.switchToLocal).toHaveBeenCalledTimes(1);
});

it('没有局域网：提示连接 Wi-Fi，不列设备', () => {
    mockCast.lan = false;
    mockCast.devices = [TV];
    render();
    expect(text()).toContain('castPanel.noLan');
    expect(text()).not.toContain('客厅电视');
});

it('失败红条：显示原因，重试按 udn 重新连接', () => {
    mockCast.devices = [TV];
    mockCast.problem = {
        kind: 'failed',
        udn: TV.udn,
        name: TV.name,
        code: 'NO_FETCH',
    };
    render();
    expect(text()).toContain('problem:NO_FETCH');
    act(() => buttonOf('castPanel.retry').props.onPress());
    expect(mockCast.api.connect).toHaveBeenCalledWith(
        expect.objectContaining({ udn: TV.udn, name: TV.name }),
    );
});
