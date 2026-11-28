import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useFullWidthGridColumns } from './useFullWidthGridColumns';

import type { LayoutChangeEvent } from 'react-native';

type Listener = () => void;
// jest.mock 工厂只允许引用 mock 前缀的外部变量
const mockListeners = new Set<Listener>();
const mockWindow = { width: 390, height: 844 };

jest.mock('react-native', () => ({
    useWindowDimensions: jest.fn(),
    Dimensions: {
        get: () => ({ ...mockWindow }),
        addEventListener: (_: string, listener: Listener) => {
            mockListeners.add(listener);
            return { remove: () => mockListeners.delete(listener) };
        },
    },
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/design', () => ({
    layout: jest.requireActual('@/design/tokens/layout').layout,
    breakpoints: jest.requireActual('@/design/tokens/breakpoints').breakpoints,
}));

const renders: number[] = [];
let latestOnLayout: ((event: LayoutChangeEvent) => void) | undefined;
let renderer: ReactTestRenderer | undefined;
function Probe() {
    const { columns, onLayout } = useFullWidthGridColumns(200);
    renders.push(columns);
    latestOnLayout = onLayout;
    return null;
}

function mount(width: number, height: number) {
    mockWindow.width = width;
    mockWindow.height = height;
    act(() => {
        renderer = create(<Probe />);
    });
}

function resize(width: number, height: number) {
    mockWindow.width = width;
    mockWindow.height = height;
    act(() => {
        mockListeners.forEach(listener => listener());
    });
}

function layoutContainer(width: number) {
    act(() => {
        latestOnLayout?.({
            nativeEvent: { layout: { x: 0, y: 0, width, height: 300 } },
        } as LayoutChangeEvent);
    });
}

beforeEach(() => {
    renders.length = 0;
});

afterEach(() => {
    act(() => {
        renderer?.unmount();
    });
    renderer = undefined;
    mockListeners.clear();
});

it('窗口变化只在列数变化时重渲', () => {
    mount(390, 844);
    expect(renders).toEqual([2]);

    // 竖屏宽度变化（含 532–599 的宽竖屏）：仍两列
    resize(412, 915);
    resize(560, 900);
    expect(renders).toEqual([2]);

    // 转横屏：未量到容器时按窗口估、加列
    resize(780, 360);
    expect(renders).toEqual([2, 4]);

    resize(760, 360);
    expect(renders).toEqual([2, 4]);
});

it('实测回报不改列数时不渲染：首次同列数测量、同档内连续变宽', () => {
    mount(780, 360);
    expect(renders).toEqual([4]);

    // 首次实测与估值同为 4 列
    layoutContainer(780);
    // 同档内变宽：780 → 760 仍 4 列
    layoutContainer(760);
    layoutContainer(760);
    expect(renders).toEqual([4]);
});

it('容器先回报、窗口事件后到：一律按实测', () => {
    mount(640, 360);
    expect(renders).toEqual([3]);

    // 场景先拿到 780，窗口仍报 640：按实测 4 列
    layoutContainer(780);
    expect(renders).toEqual([3, 4]);

    // 窗口事件随后到达、容器不再回报：仍按实测，不渲染
    resize(780, 360);
    expect(renders).toEqual([3, 4]);
});

it('容器先报 700、窗口随后变 740 × 360、容器不再回报：仍 3 列', () => {
    mount(780, 360);
    expect(renders).toEqual([4]);

    layoutContainer(700);
    expect(renders).toEqual([4, 3]);

    resize(740, 360);
    expect(renders).toEqual([4, 3]);
});

it('窗口事件先到、容器后回报：窗口事件那一帧按旧实测，回报后按新实测', () => {
    mount(780, 360);
    layoutContainer(780);
    expect(renders).toEqual([4]);

    // 收窄到 560 × 360：容器尚未回报，仍按旧实测 780 → 4 列，不渲染
    resize(560, 360);
    expect(renders).toEqual([4]);

    // 容器回报 560：3 列
    layoutContainer(560);
    expect(renders).toEqual([4, 3]);
});

it('尺寸类与朝向看当前窗口：转回竖屏即两列，不等容器回报', () => {
    mount(780, 360);
    layoutContainer(780);
    resize(360, 780);
    expect(renders).toEqual([4, 2]);
});

it('窗口读数未变时，实测宽变化让列数跟随实测', () => {
    mount(780, 360);
    layoutContainer(780);
    // 窗口快照没变，容器被压到 520
    layoutContainer(520);
    expect(renders).toEqual([4, 2]);
    layoutContainer(1000);
    expect(renders).toEqual([4, 2, 5]);
});
