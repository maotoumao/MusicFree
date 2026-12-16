/**
 * 竖向滑杆的双击与读屏：
 * - 给了双击回调时 pan 留一小段激活距离（点按抖动不被当拖动，双击才判得出来）；普通滑杆仍从 0 起拖
 * - 读屏增减一步走「开始 → 提交」，与拖动同一套记账；给了双击回调时读屏的 activate 就是双击
 * 手势识别本身在 jest 里跑不了：这里截下交给 RNGH 的配置，验证配置与回调路径
 */
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { VerticalSlider } from './VerticalSlider';

type GestureConfig = Record<string, unknown>;

const mockGestures: { pan?: GestureConfig; taps: GestureConfig[] } = {
    taps: [],
};

jest.mock('react-native-gesture-handler', () => ({
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    usePanGesture: (config: GestureConfig) => {
        mockGestures.pan = config;
        return config;
    },
    useTapGesture: (config: GestureConfig) => {
        mockGestures.taps.push(config);
        return config;
    },
    useExclusiveGestures: (...gestures: unknown[]) => gestures,
}));
jest.mock('react-native-reanimated', () => {
    const { View: RNView } = jest.requireActual('react-native');
    const { useRef } = jest.requireActual('react');
    return {
        __esModule: true,
        default: { View: RNView },
        interpolateColor: () => '#000',
        useAnimatedStyle: () => ({}),
        useSharedValue: (value: unknown) => useRef({ value }).current,
        withTiming: (value: unknown) => value,
    };
});
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
        fn(...args),
}));
jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    elevation: { sm: {} },
    layout: { hitTarget: 44 },
    radius: { full: 9999, sm: 4 },
    space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
    useColors: () => ({
        surfaceVariant: '#eee',
        primary: '#00f',
        border: '#ccc',
        knob: '#fff',
        shadow: '#000',
        textSecondary: '#666',
        onPrimary: '#fff',
    }),
}));

let renderer!: ReactTestRenderer;

function render(props: Partial<React.ComponentProps<typeof VerticalSlider>>) {
    mockGestures.pan = undefined;
    mockGestures.taps = [];
    act(() => {
        renderer = create(
            <VerticalSlider
                value={0}
                min={-12}
                max={12}
                step={0.5}
                accessibilityStep={1}
                {...props}
            />,
        );
    });
}

/** 带读屏动作的那个宿主节点 */
function slider() {
    return renderer.root
        .findAllByType(View)
        .find(node => node.props.accessibilityRole === 'adjustable')!;
}

function fireA11y(actionName: string) {
    act(() => {
        slider().props.onAccessibilityAction({ nativeEvent: { actionName } });
    });
}

afterEach(() => {
    act(() => renderer.unmount());
});

describe('双击与拖动的手势配置', () => {
    it('给了双击回调：pan 要移动一小段才激活，双击手势启用', () => {
        render({ onDoubleTap: () => {} });
        expect(mockGestures.pan?.minDistance).toBe(8);
        const doubleTap = mockGestures.taps.find(t => t.numberOfTaps === 2);
        expect(doubleTap?.enabled).toBe(true);
    });

    it('没给双击回调：pan 从 0 起拖，双击手势禁用', () => {
        render({});
        expect(mockGestures.pan?.minDistance).toBe(0);
        const doubleTap = mockGestures.taps.find(t => t.numberOfTaps === 2);
        expect(doubleTap?.enabled).toBe(false);
    });

    it('双击手势激活时调双击回调', () => {
        const onDoubleTap = jest.fn();
        render({ onDoubleTap });
        const doubleTap = mockGestures.taps.find(t => t.numberOfTaps === 2);
        act(() => (doubleTap?.onActivate as () => void)());
        expect(onDoubleTap).toHaveBeenCalledTimes(1);
    });
});

describe('读屏动作', () => {
    it('增减一步：先开始再提交，值按步长走并吸附', () => {
        const calls: string[] = [];
        render({
            value: 2,
            onChangeStart: () => calls.push('start'),
            onChangeEnd: v => calls.push(`end ${v}`),
        });
        fireA11y('increment');
        fireA11y('decrement');
        expect(calls).toEqual(['start', 'end 3', 'start', 'end 1']);
    });

    it('增到上限之外按上限提交', () => {
        const onChangeEnd = jest.fn();
        render({ value: 12, onChangeEnd });
        fireA11y('increment');
        expect(onChangeEnd).toHaveBeenCalledWith(12);
    });

    it('给了双击回调：提供 activate，触发即双击；不提交值', () => {
        const onDoubleTap = jest.fn();
        const onChangeEnd = jest.fn();
        render({ onDoubleTap, onChangeEnd });
        const names = slider().props.accessibilityActions.map(
            (a: { name: string }) => a.name,
        );
        expect(names).toEqual(['increment', 'decrement', 'activate']);
        fireA11y('activate');
        expect(onDoubleTap).toHaveBeenCalledTimes(1);
        expect(onChangeEnd).not.toHaveBeenCalled();
    });

    it('没给双击回调：不提供 activate', () => {
        render({});
        const names = slider().props.accessibilityActions.map(
            (a: { name: string }) => a.name,
        );
        expect(names).toEqual(['increment', 'decrement']);
    });

    it('禁用时读屏动作不生效', () => {
        const onChangeStart = jest.fn();
        const onDoubleTap = jest.fn();
        render({ disabled: true, onChangeStart, onDoubleTap });
        fireA11y('increment');
        fireA11y('activate');
        expect(onChangeStart).not.toHaveBeenCalled();
        expect(onDoubleTap).not.toHaveBeenCalled();
    });
});
