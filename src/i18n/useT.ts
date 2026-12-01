import { useAtomValue } from 'jotai';

import { localeAtom } from './store';
import { t } from './translate';

import type { Locale } from './types';

/** 每个 locale 一个 t 的薄包装：行为与 t 完全相同，只是引用随 locale 变 */
const localizedT = new Map<Locale, typeof t>();

function tFor(locale: Locale): typeof t {
    let fn = localizedT.get(locale);
    if (!fn) {
        fn = ((key: string, params?: Record<string, string | number>) =>
            (t as (key: string, params?: object) => string)(
                key,
                params,
            )) as typeof t;
        localizedT.set(locale, fn);
    }
    return fn;
}

/**
 * 订阅 locale：切换语言时使用组件会重渲染，t() 取到新文案
 * 返回的函数引用随 locale 变化（同一 locale 恒定）：依赖 [t] 的 memo / callback 切语言后才会重算
 */
export function useT(): typeof t {
    return tFor(useAtomValue(localeAtom));
}
