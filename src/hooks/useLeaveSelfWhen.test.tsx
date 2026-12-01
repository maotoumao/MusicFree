/**
 * 离页只移除本页自身：本页失焦（上面又压了播放页）时也不能误弹栈顶；一次性，换 navigation 对象不二次派发
 * 派发出的动作交给真实 StackRouter 落到栈状态上，断言栈内容
 */
import { StackRouter } from '@react-navigation/routers';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useLeaveSelfWhen } from './useLeaveSelfWhen';

import type {
    NavigationAction,
    ParamListBase,
    StackNavigationState,
} from '@react-navigation/routers';

const router = StackRouter({});
const routeNames = ['Home', 'Detail', 'Edit', 'Play'];
const options = { routeNames, routeParamList: {}, routeGetIdList: {} };

let state: StackNavigationState<ParamListBase>;

function makeNavigation() {
    return {
        getState: () => state,
        dispatch: jest.fn((action: NavigationAction) => {
            const next = router.getStateForAction(
                state,
                action as Parameters<typeof router.getStateForAction>[1],
                options,
            );
            if (next) {
                state = next as StackNavigationState<ParamListBase>;
            }
        }),
    };
}

let mockNavigation = makeNavigation();

jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/routers'),
    useNavigation: () => mockNavigation,
    useRoute: () => ({ key: 'edit', name: 'Edit' }),
}));

function Probe({ ready }: { ready: boolean }) {
    useLeaveSelfWhen(ready);
    return null;
}

let renderer: ReactTestRenderer | undefined;

function render(ready: boolean) {
    act(() => {
        if (renderer) {
            renderer.update(<Probe ready={ready} />);
        } else {
            renderer = create(<Probe ready={ready} />);
        }
    });
}

function routeNamesOf(): string[] {
    return state.routes.map(route => route.name);
}

beforeEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    state = {
        stale: false,
        type: 'stack',
        key: 'stack-root',
        index: 3,
        routeNames,
        preloadedRoutes: [],
        routes: [
            { key: 'home', name: 'Home' },
            { key: 'detail', name: 'Detail' },
            { key: 'edit', name: 'Edit' },
            { key: 'play', name: 'Play' },
        ],
    };
    mockNavigation = makeNavigation();
});

it('本页失焦（上面压着播放页）时只移除本页，播放页保留在栈顶', () => {
    render(false);
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    render(true);
    expect(routeNamesOf()).toEqual(['Home', 'Detail', 'Play']);
    expect(state.index).toBe(2);
});

it('本页在栈顶时移除本页，回到详情', () => {
    state = {
        ...state,
        index: 2,
        routes: state.routes.slice(0, 3),
    };
    render(true);
    expect(routeNamesOf()).toEqual(['Home', 'Detail']);
});

it('navigation 对象更换导致重跑：不二次派发', () => {
    render(true);
    const first = mockNavigation;
    mockNavigation = makeNavigation();
    render(true);
    expect(first.dispatch).toHaveBeenCalledTimes(1);
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    expect(routeNamesOf()).toEqual(['Home', 'Detail', 'Play']);
});
