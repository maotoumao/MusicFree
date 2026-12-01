/**
 * useT 的返回引用随 locale 变：依赖 [t] 的 memo 切语言后才会重算；同一 locale 内恒定、行为与 t 一致
 */
import { useMemo } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { setLocale } from './store';
import { t } from './translate';
import { useT } from './useT';

let label = '';
const seen: unknown[] = [];

function Probe() {
    const localT = useT();
    seen.push(localT);
    label = useMemo(() => localT('common.cancel'), [localT]);
    return null;
}

let renderer: ReactTestRenderer | undefined;

afterEach(() => {
    act(() => renderer?.unmount());
    act(() => setLocale('zh-CN'));
});

it('切语言后依赖 [t] 的 memo 重算出新文案', () => {
    act(() => setLocale('zh-CN'));
    act(() => {
        renderer = create(<Probe />);
    });
    expect(label).toBe(t('common.cancel'));
    const before = label;
    act(() => setLocale('en-US'));
    expect(label).not.toBe(before);
    expect(label).toBe(t('common.cancel'));
});

it('同一 locale 内引用恒定，插值与复数行为与 t 一致', () => {
    act(() => setLocale('en-US'));
    seen.length = 0;
    act(() => {
        renderer = create(<Probe />);
    });
    act(() => renderer?.update(<Probe />));
    expect(seen[0]).toBe(seen[seen.length - 1]);
    const localT = seen[0] as typeof t;
    expect(localT('media.songCount', { count: 1 })).toBe(
        t('media.songCount', { count: 1 }),
    );
    expect(localT('media.songCount', { count: 3 })).toBe(
        t('media.songCount', { count: 3 }),
    );
});
