/**
 * Markdown 表格接入：单元格与正文共用图片名额（按文档顺序分配）、对齐与表头加粗落到文字上；
 * 行内样式深层嵌套按上限截断
 */
import { StrictMode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Markdown } from './Markdown';
import { MAX_INLINE_DEPTH } from './markdownParser';

jest.mock('@/design', () => ({
    borderWidth: { hairline: 1 },
    fontSize: { md: 15 },
    opacity: { disabled: 0.4 },
    radius: { sm: 4, md: 8 },
    space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, '2xl': 24, '3xl': 32 },
    useColors: () => ({}),
}));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('./Icon', () => ({ Icon: () => null }));
jest.mock('./Image', () => ({ Image: () => null }));
// 只保留 RN Text，把字重 token 透出来便于断言
jest.mock('./Text', () => {
    const { createElement } = jest.requireActual('react');
    const RN = jest.requireActual('react-native');
    return {
        Text: ({
            weight,
            color: _color,
            size: _size,
            lineHeight: _lineHeight,
            ...rest
        }: Record<string, unknown>) =>
            createElement(RN.Text, { ...rest, 'data-weight': weight }),
    };
});

function render(source: string): ReactTestRenderer {
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(
            <StrictMode>
                <Markdown source={source} />
            </StrictMode>,
        );
    });
    return renderer;
}

/** 图片占位：MarkdownImage 组件实例（带 src 属性的函数组件） */
function imageSources(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAll(
            node =>
                typeof node.type === 'function' &&
                typeof node.props.src === 'string',
        )
        .map(node => node.props.src as string);
}

describe('Markdown 表格', () => {
    it('表格在前时先占图片名额，重渲染后占位不丢', () => {
        const cells = Array.from(
            { length: 29 },
            (_, i) => `![t${i}](https://t.example/${i}.png)`,
        );
        const source = [
            '| 图 |',
            '|---|',
            ...cells.map(cell => `| ${cell} |`),
            '',
            '![p0](https://p.example/0.png) ![p1](https://p.example/1.png)',
        ].join('\n');
        const r = render(source);
        const first = imageSources(r);
        expect(first.filter(src => src.startsWith('https://t.'))).toHaveLength(
            29,
        );
        expect(first.filter(src => src.startsWith('https://p.'))).toEqual([
            'https://p.example/0.png',
        ]);
        act(() => {
            r.update(
                <StrictMode>
                    <Markdown source={source} />
                </StrictMode>,
            );
        });
        expect(imageSources(r)).toEqual(first);
    });

    it('分隔行的冒号决定文字对齐，表头加粗', () => {
        const r = render('| 左 | 中 | 右 |\n|:--|:-:|--:|\n| 1 | 2 | 3 |');
        const texts = r.root.findAllByType(Text);
        const byContent = (content: string) =>
            texts.find(t => t.props.children?.[0] === content);
        const align = (content: string) =>
            StyleSheet.flatten(byContent(content)?.props.style)?.textAlign;
        expect([align('1'), align('2'), align('3')]).toEqual([
            'left',
            'center',
            'right',
        ]);
        expect(byContent('中')?.props['data-weight']).toBe('bold');
        expect(byContent('2')?.props['data-weight']).toBeUndefined();
    });
});

/** Text 实例的最大嵌套层数（显式栈遍历，深树也不递归） */
function textDepth(renderer: ReactTestRenderer): number {
    let max = 0;
    const stack = [{ node: renderer.root, depth: 0 }];
    for (let item = stack.pop(); item; item = stack.pop()) {
        const depth = item.depth + (item.node.type === Text ? 1 : 0);
        max = Math.max(max, depth);
        for (const child of item.node.children) {
            if (typeof child !== 'string') {
                stack.push({ node: child, depth });
            }
        }
    }
    return max;
}

describe('Markdown 行内嵌套', () => {
    const deep = (open: string, close: string, n = 3000) =>
        `${open.repeat(n)}中心${close.repeat(n)}`;
    it.each([
        ['斜体', deep('*a ', ' a*')],
        ['加粗', deep('**a ', ' a**')],
        ['删除线', deep('~~a ', ' a~~')],
        ['混合', deep('*a **b ~~c ', ' c~~ b** a*', 1000)],
        ['标题里', `# ${deep('*a ', ' a*')}`],
        ['表格单元格里', `| ${deep('*a ', ' a*', 1000)} |\n|---|`],
    ])(
        '%s 深层嵌套不抛错，Text 嵌套正好截在上限，里层文字照常显示',
        (_, source) => {
            const r = render(source);
            // 段落 / 标题 / 单元格的外层 Text + MAX_INLINE_DEPTH 层样式 Text
            expect(textDepth(r)).toBe(MAX_INLINE_DEPTH + 1);
            const texts = r.root.findAllByType(Text);
            expect(
                texts.some(t =>
                    [t.props.children]
                        .flat(3)
                        .some(c => typeof c === 'string' && c.includes('中心')),
                ),
            ).toBe(true);
        },
    );

    it('上限以内的嵌套保留样式', () => {
        const r = render('***~~粗斜删~~***');
        const inner = r.root
            .findAllByType(Text)
            .find(t => t.props.children?.[0] === '粗斜删');
        expect(StyleSheet.flatten(inner?.props.style)?.textDecorationLine).toBe(
            'line-through',
        );
        expect(textDepth(r)).toBe(4);
    });
});
