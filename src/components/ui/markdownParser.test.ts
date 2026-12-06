/**
 * 受限 Markdown 解析：表格开启，表格规则在生成单元格前按列数 / 全篇单元格数做预算
 */
import {
    MAX_TABLE_CELLS,
    MAX_TABLE_COLUMNS,
    parseMarkdown,
    type MdNode,
} from './markdownParser';

/** 列数 × 行数（不含表头）的表格源文本 */
function table(columns: number, rows: number, prefix = '', eol = '\n'): string {
    const line = (cell: string) =>
        `${prefix}|${Array.from({ length: columns }, () => cell).join('|')}|`;
    return [
        line('h'),
        line('---'),
        ...Array.from({ length: rows }, () => line('x')),
    ].join(eol);
}

function find(nodes: MdNode[], type: string): MdNode | undefined {
    for (const node of nodes) {
        if (node.type === type) {
            return node;
        }
        const hit = find(node.children, type);
        if (hit) {
            return hit;
        }
    }
    return undefined;
}

function count(nodes: MdNode[], type: string): number {
    let total = 0;
    for (const node of nodes) {
        total += (node.type === type ? 1 : 0) + count(node.children, type);
    }
    return total;
}

const cells = (tree: MdNode[]) => count(tree, 'th') + count(tree, 'td');

describe('parseMarkdown 表格', () => {
    it('GFM 表格解析为 table → thead/tbody → tr → th/td，对齐写在单元格 style 上', () => {
        const tree = parseMarkdown(
            '| 名称 | 说明 |\n|:---|:---:|\n| a | **b** |',
        );
        const tableNode = find(tree, 'table');
        expect(tableNode?.children.map(c => c.type)).toEqual([
            'thead',
            'tbody',
        ]);
        const th = find(tree, 'th');
        expect(th?.token.attrGet('style')).toBe('text-align:left');
        const td = tableNode?.children[1]?.children[0]?.children[1];
        expect(td?.type).toBe('td');
        expect(td?.token.attrGet('style')).toBe('text-align:center');
        expect(td?.children[0]?.token.content).toBe('**b**');
    });

    it('列数超上限的表按纯文本段落显示，不影响同篇其他表', () => {
        const tree = parseMarkdown(
            [table(MAX_TABLE_COLUMNS + 1, 1), table(MAX_TABLE_COLUMNS, 1)].join(
                '\n\n',
            ),
        );
        expect(count(tree, 'table')).toBe(1);
        expect(find(tree, 'paragraph')).toBeDefined();
    });

    it('全篇单元格名额按所有表累计，用完后的行按纯文本显示', () => {
        // 10 列 × (49 行 + 表头) = 500 格：两张正好用完，第三张整张是文本
        const full = parseMarkdown(
            [table(10, 49), table(10, 49), table(10, 49)].join('\n\n'),
        );
        expect(count(full, 'table')).toBe(2);
        expect(cells(full)).toBe(MAX_TABLE_CELLS);
        expect(count(full, 'paragraph')).toBe(1);

        // 610 格 + 第二张只剩 390 格 → 表头 + 38 行，其余 22 行变成段落
        const partial = parseMarkdown(
            [table(10, 60), table(10, 60)].join('\n\n'),
        );
        expect(count(partial, 'table')).toBe(2);
        expect(count(partial, 'tr')).toBe(61 + 39);
        expect(cells(partial)).toBe(MAX_TABLE_CELLS);
        expect(find(partial, 'paragraph')?.children[0]?.token.content).toMatch(
            /^\|x\|/,
        );
    });

    it('名额按篇计，前一次解析不影响下一次', () => {
        parseMarkdown([table(10, 99), table(10, 99)].join('\n\n'));
        expect(find(parseMarkdown(table(3, 1)), 'table')).toBeDefined();
    });

    it('引用（含多层、带空格的嵌套）里的表格同样受预算约束', () => {
        for (const prefix of ['> ', '>   > ', '> > > ']) {
            expect(
                find(
                    parseMarkdown(table(MAX_TABLE_COLUMNS + 1, 1, prefix)),
                    'table',
                ),
            ).toBeUndefined();
            expect(
                find(parseMarkdown(table(3, 2, prefix)), 'table'),
            ).toBeDefined();
        }
    });

    it('\\r 与 \\r\\n 换行与 \\n 一视同仁', () => {
        for (const eol of ['\r', '\r\n']) {
            expect(
                find(parseMarkdown(table(3, 2, '', eol)), 'table'),
            ).toBeDefined();
            const wide = parseMarkdown(table(MAX_TABLE_COLUMNS, 200, '', eol));
            expect(cells(wide)).toBe(MAX_TABLE_CELLS);
        }
    });

    it('表格被标题 / 列表截断后，紧跟的下一张表照常识别', () => {
        const tree = parseMarkdown(
            '| a | b |\n|---|---|\n| 1 | 2 |\n# 标题\n| c | d |\n|---|---|\n| 3 | 4 |\n- 项\n\n| e | f |\n|---|---|',
        );
        expect(count(tree, 'table')).toBe(3);
        expect(find(tree, 'heading')).toBeDefined();
    });

    it('代码块里的宽表示例不解析、不占名额', () => {
        const tree = parseMarkdown(
            `\`\`\`\n${table(MAX_TABLE_COLUMNS + 10, 100)}\n\`\`\`\n\n${table(
                10,
                99,
            )}`,
        );
        expect(find(tree, 'fence')).toBeDefined();
        expect(count(tree, 'table')).toBe(1);
        expect(cells(tree)).toBe(MAX_TABLE_CELLS);
    });

    it('宽表头配大量短行（补齐爆炸）不生成单元格，且很快完成', () => {
        const start = Date.now();
        const wide = parseMarkdown(
            `|${'a|'.repeat(1000)}\n|${'-|'.repeat(1000)}\n${'|x\n'.repeat(
                200,
            )}`,
        );
        expect(find(wide, 'table')).toBeUndefined();
        // 列数在上限内时按名额截短：20 列 × 50 行 = 1000 格
        const padded = parseMarkdown(
            `|${'a|'.repeat(20)}\n|${'-|'.repeat(20)}\n${'|x\n'.repeat(5000)}`,
        );
        expect(cells(padded)).toBe(MAX_TABLE_CELLS);
        expect(Date.now() - start).toBeLessThan(500);
    });

    it('不是表格的分隔线、长空白行不误判，且线性完成', () => {
        expect(find(parseMarkdown('标题\n---\n正文'), 'table')).toBeUndefined();
        expect(find(parseMarkdown('a | b\n- 列表'), 'table')).toBeUndefined();
        const start = Date.now();
        parseMarkdown(`a|b\n-${' '.repeat(60000)}x`);
        expect(Date.now() - start).toBeLessThan(200);
    });
});
