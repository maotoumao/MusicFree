/**
 * 音源响度元数据（MediaSource.loudness / peak）的接收校验
 * 插件数据不可信：两个字段各自独立判定，不是有限数或越界的按「未知」处理（删掉该字段），其余字段不动
 * 只认自有数据属性：访问器属性（每次读到的值可能不同、可能抛错）与原型链上的值一律按非法处理，
 * 校验与输出用同一次取到的值
 */
import { numberInRange, type RangePredicate } from '@/utils/guards';

import type { MediaSource } from '@/types';

type LoudnessKey = 'loudness' | 'peak';
type LoudnessFields = Pick<MediaSource, LoudnessKey>;

/** 积分响度（LUFS）接收范围，闭区间 */
const isLoudness = numberInRange(-70, 0);

/** 峰值（dBFS）接收范围，闭区间 */
const isPeak = numberInRange(-60, 6);

/**
 * 取某字段的校验结果：undefined = 完全没有该字段；null = 有但非法；number = 合法值
 * 读属性描述符而非直接取值，不触发 getter
 */
function readField(
    source: object,
    key: LoudnessKey,
    isValid: RangePredicate,
): number | null | undefined {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    if (!desc) {
        return key in source ? null : undefined; // 只在原型链上 → 非法
    }
    if (!('value' in desc)) {
        return null; // 访问器属性 → 非法
    }
    return isValid(desc.value) ? desc.value : null;
}

/** 只挑出合法的 loudness / peak；非法或缺失的字段不出现在结果里（供重建结果对象时展开） */
function pickLoudness(source: object | null | undefined): LoudnessFields {
    const out: LoudnessFields = {};
    if (!source) {
        return out;
    }
    const loudness = readField(source, 'loudness', isLoudness);
    const peak = readField(source, 'peak', isPeak);
    if (typeof loudness === 'number') {
        out.loudness = loudness;
    }
    if (typeof peak === 'number') {
        out.peak = peak;
    }
    return out;
}

/**
 * 删掉非法的 loudness / peak，其余字段原样保留；没有要删的就返回原对象
 * 复制时按属性描述符拷贝：不触发其他字段的 getter，键名是 __proto__ 也不会改到原型
 */
function omitInvalidLoudness<T extends object>(source: T): T {
    const loudness = readField(source, 'loudness', isLoudness);
    const peak = readField(source, 'peak', isPeak);
    if (loudness !== null && peak !== null) {
        return source;
    }
    // 两个字段一律用校验时那份取值快照重写，不再回读原对象
    const descriptors: PropertyDescriptorMap =
        Object.getOwnPropertyDescriptors(source);
    delete descriptors.loudness;
    delete descriptors.peak;
    const snapshot = { loudness, peak };
    for (const key of ['loudness', 'peak'] as const) {
        const value = snapshot[key];
        if (typeof value === 'number') {
            descriptors[key] = {
                value,
                writable: true,
                enumerable: true,
                configurable: true,
            };
        }
    }
    return Object.defineProperties({}, descriptors) as T;
}

export { omitInvalidLoudness, pickLoudness };
