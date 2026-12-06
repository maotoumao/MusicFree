/**
 * Markdown 表格接入：单元格与正文共用图片名额（按文档顺序分配）、对齐与表头加粗落到文字上
 */
import { StrictMode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { Markdown } from './Markdown';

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
