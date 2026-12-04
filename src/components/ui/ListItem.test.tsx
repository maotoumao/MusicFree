/**
 * 开关行的读屏焦点：整行可点时只留整行一个焦点，并按开关播报状态
 * 内联尾部里的开关不能再成为第二个焦点；整行不可点时尾部照常可聚焦
 */
import { Pressable, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ListItem } from './ListItem';

jest.mock('react-native-reanimated', () => {
    const { View } = jest.requireActual('react-native');
    return { __esModule: true, default: { View } };
});
jest.mock('@/components/hooks/usePressFade', () => ({
    usePressFade: () => ({
        overlayStyle: {},
        onPressIn: () => {},
        onPressOut: () => {},
    }),
}));
jest.mock('@/design', () => ({
    layout: {
        listRowMinHeight: 56,
        listRowDenseMinHeight: 48,
        screenGutter: 16,
    },
    opacity: { disabled: 0.4 },
    space: { xs: 4, sm: 8, md: 12, lg: 16 },
    useColors: () => ({ primarySoft: '#eee', ripple: '#ddd' }),
}));

function render(element: React.ReactElement): ReactTestRenderer {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(element);
    });
    return renderer;
}

const trailingSwitch = (
    <Pressable testID="switch" accessibilityRole="switch" onPress={() => {}} />
);

/** 整行主体：带行读屏名称的最外层节点（Pressable 本身，其内部宿主节点会重复同样的 props） */
function rowOf(renderer: ReactTestRenderer) {
    const [row] = renderer.root.findAll(
        node =>
            node.props.accessibilityLabel === '标题' &&
            node.props.accessibilityState !== undefined,
    );
    if (row === undefined) {
        throw new Error('找不到整行主体');
    }
    return row;
}

function hiddenAncestorOf(renderer: ReactTestRenderer) {
    let node = renderer.root.findByProps({ testID: 'switch' }).parent;
    while (node !== null) {
        if (node.props.importantForAccessibility !== undefined) {
            return node.props;
        }
        node = node.parent;
    }
    return undefined;
}

describe('ListItem 开关行的读屏焦点', () => {
    it('传 accessibilityChecked 时整行按开关播报并带开关状态', () => {
        const renderer = render(
            <ListItem
                title={<Text>标题</Text>}
                trailing={trailingSwitch}
                trailingInline
                onPress={() => {}}
                accessibilityChecked
                accessibilityLabel="标题"
            />,
        );
        const row = rowOf(renderer);
        expect(row.props.accessibilityRole).toBe('switch');
        expect(row.props.accessibilityState).toMatchObject({ checked: true });
    });

    it('不传 accessibilityChecked 时仍是按钮，状态里没有 checked', () => {
        const renderer = render(
            <ListItem
                title={<Text>标题</Text>}
                onPress={() => {}}
                accessibilityLabel="标题"
            />,
        );
        const row = rowOf(renderer);
        expect(row.props.accessibilityRole).toBe('button');
        expect(row.props.accessibilityState.checked).toBeUndefined();
    });

    it('整行可点时内联尾部的开关不再单独聚焦', () => {
        const renderer = render(
            <ListItem
                title={<Text>标题</Text>}
                trailing={trailingSwitch}
                trailingInline
                onPress={() => {}}
                accessibilityChecked={false}
                accessibilityLabel="标题"
            />,
        );
        expect(hiddenAncestorOf(renderer)).toMatchObject({
            importantForAccessibility: 'no-hide-descendants',
            accessibilityElementsHidden: true,
        });
    });

    it('整行不可点时内联尾部照常可聚焦（开关自己播报禁用）', () => {
        const renderer = render(
            <ListItem
                title={<Text>标题</Text>}
                trailing={trailingSwitch}
                trailingInline
            />,
        );
        expect(hiddenAncestorOf(renderer)).toMatchObject({
            importantForAccessibility: 'auto',
            accessibilityElementsHidden: false,
        });
    });
});
