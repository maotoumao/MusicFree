/**
 * Markdown 表格渲染：表头底色、格内对齐、列宽按最长内容估算且有上下限、横向滚动
 */
import { ScrollView, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { parseMarkdown } from './markdownParser';
import { MarkdownTable, tableCells } from './MarkdownTable';

jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    fontSize: { md: 15 },
    radius: { sm: 4 },
    space: { xs: 4, sm: 8, lg: 16 },
}));

const colors = { border: '#ccc', surfaceVariant: '#eee' } as never;

function render(source: string): ReactTestRenderer {
    const tableNode = parseMarkdown(source).find(n => n.type === 'table');
    if (!tableNode) {
        throw new Error('no table');
    }
    const cellRows = tableCells(tableNode);
    const contents = cellRows.map(row =>
        row.map(cell => (
            <Text testID={`${cell.align}${cell.header ? ':th' : ''}`}>
                {cell.inline?.token.content ?? ''}
            </Text>
        )),
    );
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(
            <MarkdownTable
                rows={cellRows}
                contents={contents}
                colors={colors}
                keyBase="t"
            />,
        );
    });
    return renderer;
}

type Host = {
    type: string;
    props: { style?: unknown };
    children: (Host | string)[] | null;
};

/** 行：渲染树里 ScrollView 内容容器 → 表格 View → 行 View */
function rows(renderer: ReactTestRenderer): Host[] {
    const scroll = renderer.toJSON() as Host;
    const content = scroll.children![0] as Host;
    const table = content.children![0] as Host;
    return table.children as Host[];
}

/** 一行里的单元格 View */
const cellsOf = (row: Host) => row.children as Host[];

const flat = (style: unknown) =>
    Object.assign({}, ...[style].flat(3).filter(Boolean));

describe('MarkdownTable', () => {
    it('按行列渲染单元格，表头行有底色、表体没有', () => {
        const r = render('| 名称 | 说明 |\n|---|---|\n| a | b |\n| c | d |');
        expect(r.root.findByType(ScrollView).props.horizontal).toBe(true);
        const texts = r.root.findAllByType(Text).map(t => t.props.children);
        expect(texts).toEqual(['名称', '说明', 'a', 'b', 'c', 'd']);
        const [head, body] = rows(r);
        expect(flat(head!.props.style).backgroundColor).toBe('#eee');
        expect(flat(body!.props.style).backgroundColor).toBeUndefined();
    });

    it('分隔行的冒号决定格内对齐', () => {
        const r = render('| l | c | r |\n|:--|:-:|--:|\n| 1 | 2 | 3 |');
        const cells = cellsOf(rows(r)[1]!);
        expect(cells.map(c => flat(c.props.style).alignItems)).toEqual([
            'flex-start',
            'center',
            'flex-end',
        ]);
        // 文字本身的对齐与表头标记随 tableCells 交给调用方（由它设 textAlign / 加粗）
        expect(r.root.findAllByType(Text).map(t => t.props.testID)).toEqual([
            'left:th',
            'center:th',
            'right:th',
            'left',
            'center',
            'right',
        ]);
    });

    it('列宽取该列最长内容的估算宽度（CJK 按全宽、留 4dp 余量），夹在 72～240 之间', () => {
        const r = render(
            `| a | 中文中文中文 | x |\n|---|---|---|\n| b | c | ${'w'.repeat(
                200,
            )} |`,
        );
        const cells = cellsOf(rows(r)[0]!);
        expect(cells.map(c => flat(c.props.style).width)).toEqual([
            72,
            6 * 15 + 16 + 4, // 字宽 + 左右内边距 + 余量
            240,
        ]);
    });
});
