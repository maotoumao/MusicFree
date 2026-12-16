/**
 * spec/manifest：ir 路径处理（规范化、坏 ir 丢预设、改写）；spec/packBuild：buildManifest
 */
import {
    dropPresetsWithBadIr,
    normalizeIrPath,
    parseManifest,
    parseManifestObject,
    rewriteIrPaths,
} from './spec/manifest';
import { buildManifest } from './spec/packBuild';

import type { ParseManifestResult } from './spec/types';

const EQ_NODE = {
    id: 'e',
    type: 'eq',
    bands: [{ filter: 'peaking', freq: 1000, q: 1, gain: 3 }],
};

function preset(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        id: 'p1',
        name: '预设一',
        kind: 'eq',
        nodes: [EQ_NODE],
        ...overrides,
    };
}

function pack(
    overrides: Record<string, unknown> = {},
): Record<string, unknown> {
    return {
        format: 1,
        id: 'demo.pack',
        name: '演示',
        presets: [preset()],
        ...overrides,
    };
}

function error(result: ParseManifestResult): string | undefined {
    return result.ok === false ? result.error : undefined;
}

function ok(result: ParseManifestResult) {
    if (result.ok === false) {
        throw new Error(`expected ok, got ${result.error}`);
    }
    return result;
}

describe('ir 处理', () => {
    it('normalizeIrPath 只认规范的相对路径：./、../、绝对路径、反斜杠都不认', () => {
        expect(normalizeIrPath('ir/hall.wav')).toBe('ir/hall.wav');
        expect(normalizeIrPath('hall.WAV')).toBe('hall.WAV');
        for (const bad of [
            './ir/hall.wav',
            'ir/../hall.wav',
            '/ir/hall.wav',
            'ir\\hall.wav',
            'ir//hall.wav',
        ]) {
            expect(normalizeIrPath(bad)).toBeUndefined();
        }
    });

    it('irRefs 去重；dropPresetsWithBadIr 只丢引用坏 ir 的预设', () => {
        const conv = (ir: string) => ({ id: 'c', type: 'convolver', ir });
        const r = parseManifestObject(
            pack({
                presets: [
                    preset({
                        id: 'a',
                        kind: 'effect',
                        nodes: [conv('ir/a.wav')],
                    }),
                    preset({
                        id: 'b',
                        kind: 'effect',
                        nodes: [conv('./ir/a.wav')],
                    }),
                    preset({
                        id: 'c',
                        kind: 'effect',
                        nodes: [conv('ir/broken.wav')],
                    }),
                    preset({ id: 'd' }),
                ],
            }),
        );
        expect(ok(r).irRefs).toEqual(['ir/a.wav', 'ir/broken.wav']);
        const final = ok(dropPresetsWithBadIr(r, ir => ir !== 'ir/broken.wav'));
        // ./ir/a.wav 不是规范路径：解析时就按 missingIr 丢掉
        expect(final.manifest.presets.map(p => p.id)).toEqual(['a', 'd']);
        expect(final.irRefs).toEqual(['ir/a.wav']);
        expect(final.dropped).toEqual([
            { index: 1, id: 'b', name: '预设一', reason: 'missingIr' },
            { index: -1, id: 'c', name: '预设一', reason: 'missingIr' },
        ]);
        const none = ok(dropPresetsWithBadIr(r, () => false));
        expect(none.manifest.presets.map(p => p.id)).toEqual(['d']);
        const onlyIr = parseManifestObject(
            pack({
                presets: [
                    preset({
                        id: 'a',
                        kind: 'effect',
                        nodes: [conv('ir/a.wav')],
                    }),
                ],
            }),
        );
        expect(error(dropPresetsWithBadIr(onlyIr, () => false))).toBe(
            'missingIr',
        );
    });

    it('rewriteIrPaths 不可变', () => {
        const nodes = ok(
            parseManifestObject(
                pack({
                    presets: [
                        preset({
                            kind: 'effect',
                            nodes: [
                                { id: 'c', type: 'convolver', ir: 'ir/a.wav' },
                            ],
                        }),
                    ],
                }),
            ),
        ).manifest.presets[0]!.nodes;
        const rewritten = rewriteIrPaths(nodes, ir => `file:///x/${ir}`);
        expect(rewritten[0]).toMatchObject({ ir: 'file:///x/ir/a.wav' });
        expect(nodes[0]).toMatchObject({ ir: 'ir/a.wav' });
    });
});

describe('buildManifest', () => {
    it('导出的 manifest 能被自己原样读回', () => {
        const parsed = ok(parseManifestObject(pack({ author: 'me' })));
        const built = buildManifest({ ...parsed.manifest });
        expect(built).toMatchObject({ format: 1, chainVersion: 1 });
        const back = ok(parseManifest(JSON.stringify(built)));
        expect(back.manifest).toEqual(parsed.manifest);
    });
});
