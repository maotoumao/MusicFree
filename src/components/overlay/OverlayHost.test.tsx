/**
 * 宿主层的两条约定
 * - 渲染错误隔离：某实例内容抛错只关掉它自己（结算 + 立即卸载）、上报交组合根，其余 overlay 照常
 * - 返回键 / backdrop 的分派对象是最顶「未退场」的实例：退场中的旧顶不吞返回键
 * 壳替换成直接渲染内容的薄组件；栈与开关走真实 opener
 */
import { BackHandler } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { atomStore } from '@/utils/atomStore';

import { definePanel, defineDialog } from './kernel/opener';
import { dialogAtom, panelsAtom } from './kernel/store';
import { OverlayHost } from './OverlayHost';

import type { OverlayHandle, OverlayInstance } from './kernel/types';

jest.mock('@/design', () => ({
    space: { md: 12, lg: 16 },
    zIndex: { toast: 100 },
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('./shells/Backdrop', () => ({ Backdrop: () => null }));
jest.mock('./shells/Toast', () => ({ Toast: () => null }));
jest.mock('./shells/Panel', () => {
    const { createElement } = jest.requireActual('react');
    return {
        Panel: ({ instance }: { instance: OverlayInstance }) =>
            createElement(instance.Component, {
                payload: instance.payload,
                close: instance.close,
            }),
    };
});
jest.mock('./shells/FullScreen', () => ({ FullScreen: () => null }));
jest.mock('./shells/Dialog', () => {
    const { createElement } = jest.requireActual('react');
    return {
        Dialog: ({ instance }: { instance: OverlayInstance }) =>
            createElement(instance.Component, {
                payload: instance.payload,
                close: instance.close,
            }),
    };
});

type BackListener = Parameters<typeof BackHandler.addEventListener>[1];

const backListeners: BackListener[] = [];

function pressBack() {
    act(() => {
        backListeners[backListeners.length - 1]?.(undefined as never);
    });
}

function Healthy() {
    return 'healthy';
}

function Broken(): string {
    throw new Error('boom');
}

let renderer: ReactTestRenderer | undefined;
const onRenderError = jest.fn();

function mount() {
    act(() => {
        renderer = create(
            <OverlayHost
                blurTarget={{ current: null }}
                onRenderError={onRenderError}
            />,
        );
    });
}

beforeEach(() => {
    atomStore.set(panelsAtom, []);
    atomStore.set(dialogAtom, null);
    onRenderError.mockClear();
    backListeners.length = 0;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation(
        (_event, listener) => {
            backListeners.push(listener);
            return {
                remove: () => {
                    const i = backListeners.indexOf(listener);
                    if (i !== -1) {
                        backListeners.splice(i, 1);
                    }
                },
            };
        },
    );
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
});

describe('渲染错误隔离', () => {
    it('panel 内容抛错：只结算并卸载该实例，下层 panel 照常，上报交组合根', async () => {
        mount();
        let below!: Promise<unknown>;
        let broken!: Promise<unknown>;
        act(() => {
            below = definePanel(Healthy)(undefined);
            broken = definePanel(Broken)(undefined);
        });
        await expect(broken).resolves.toBeUndefined();
        expect(atomStore.get(panelsAtom)).toHaveLength(1);
        expect(atomStore.get(panelsAtom)[0]?.exiting).toBeUndefined();
        expect((renderer?.toJSON() as unknown[])[0]).toBe('healthy');
        expect(onRenderError).toHaveBeenCalledTimes(1);
        expect((onRenderError.mock.calls[0]?.[0] as Error).message).toBe(
            'boom',
        );
        // 下层 panel 未被结算
        const settled = jest.fn();
        below.then(settled);
        await Promise.resolve();
        expect(settled).not.toHaveBeenCalled();
    });

    it('dialog 内容抛错：dialog 槽清空，panel 栈不受影响', async () => {
        mount();
        let dialog!: Promise<unknown>;
        act(() => {
            definePanel(Healthy)(undefined);
            dialog = defineDialog(Broken)(undefined);
        });
        await expect(dialog).resolves.toBeUndefined();
        expect(atomStore.get(dialogAtom)).toBeNull();
        expect(atomStore.get(panelsAtom)).toHaveLength(1);
        expect(onRenderError).toHaveBeenCalledTimes(1);
    });
});

describe('返回键分派', () => {
    it('栈顶 panel 退场中按返回键：关下层未退场的 panel，而非被吞', async () => {
        mount();
        let below!: Promise<unknown>;
        let top!: OverlayHandle<void>;
        act(() => {
            below = definePanel(Healthy)(undefined);
            top = definePanel(Healthy)(undefined);
        });
        act(() => top.close());
        expect(atomStore.get(panelsAtom)[1]?.exiting).toBe(true);
        pressBack();
        await expect(below).resolves.toBeUndefined();
        expect(atomStore.get(panelsAtom)[0]?.exiting).toBe(true);
    });

    it('dialog 退场中按返回键：关其下的 panel', async () => {
        mount();
        let panel!: Promise<unknown>;
        let dialog!: OverlayHandle<void>;
        act(() => {
            panel = definePanel(Healthy)(undefined);
            dialog = defineDialog(Healthy)(undefined);
        });
        act(() => dialog.close());
        pressBack();
        await expect(panel).resolves.toBeUndefined();
    });

    it('全部在退场：不再注册返回键，交还导航', () => {
        mount();
        let only!: OverlayHandle<void>;
        act(() => {
            only = definePanel(Healthy)(undefined);
        });
        expect(backListeners).toHaveLength(1);
        act(() => only.close());
        expect(backListeners).toHaveLength(0);
    });

    it('不可关的顶层：返回键被消费但不关', () => {
        mount();
        const settled = jest.fn();
        act(() => {
            defineDialog(Healthy, { dismissible: false })(undefined).then(
                settled,
            );
        });
        pressBack();
        expect(atomStore.get(dialogAtom)?.exiting).toBeUndefined();
        expect(
            backListeners[backListeners.length - 1]?.(undefined as never),
        ).toBe(true);
    });
});

describe('下层出错不波及上层', () => {
    it('下层 panel 内容抛错：只移除它自己，上层健康 panel 保持打开', async () => {
        let shouldThrow = false;
        function FlakyBelow(): string {
            if (shouldThrow) {
                throw new Error('below');
            }
            return 'below';
        }
        mount();
        let below!: Promise<unknown>;
        let above!: Promise<unknown>;
        act(() => {
            below = definePanel(FlakyBelow)(undefined);
            above = definePanel(Healthy)(undefined);
        });
        const aboveSettled = jest.fn();
        above.then(aboveSettled);
        // 让下层在下一次渲染抛错：换一个新数组触发宿主重渲
        shouldThrow = true;
        act(() => {
            atomStore.set(panelsAtom, [...atomStore.get(panelsAtom)]);
        });
        await expect(below).resolves.toBeUndefined();
        await Promise.resolve();
        expect(aboveSettled).not.toHaveBeenCalled();
        const stack = atomStore.get(panelsAtom);
        expect(stack).toHaveLength(1);
        expect(stack[0]?.exiting).toBeUndefined();
        expect(onRenderError).toHaveBeenCalledTimes(1);
    });
});
