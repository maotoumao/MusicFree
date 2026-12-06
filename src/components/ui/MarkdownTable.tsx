/**
 * Markdown 表格（GFM）：横向可滚动，表头底色区分，列宽按该列最长内容估算
 * 单元格内容由 Markdown.tsx 按文档顺序先渲染好再传进来（与正文同一套行内渲染、同一份图片预算）
 * 体量已在解析前由 markdownParser 的表格预算限住（列数、全篇单元格数），这里不再另设上限
 */
import { ScrollView, StyleSheet, View } from 'react-native';

import { borderWidth, fontSize, radius, space, type Colors } from '@/design';

import type { MdNode } from './markdownParser';
import type { ReactNode } from 'react';

// 列宽估算：CJK / 全角字符按 1em、其余按 0.55em，加左右内边距；夹在上下限之间，过长的内容在格内换行
const MIN_COLUMN_WIDTH = 72;
const MAX_COLUMN_WIDTH = 240;
const NARROW_CHAR_EM = 0.55;
// 文字实测比按 1em 估的略宽：4 个汉字配 60dp 可用宽度会折行（余量 2dp 仍折行），留 4dp
const TEXT_SLACK = 4;
// CJK 统一表意文字、假名、谚文、全角标点与符号
const WIDE_CHAR = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

type Align = 'left' | 'center' | 'right';

/** 单元格文字的排版：对齐方式、是否表头（加粗） */
export interface CellText {
    align: Align;
    header: boolean;
}

export interface TableCell extends CellText {
    inline: MdNode | undefined;
}

// 文字对齐之外，格内的块（如图片）也跟着对齐
const BOX_ALIGN = {
    left: 'flex-start',
    center: 'center',
    right: 'flex-end',
} as const;

/** th / td 的 `style="text-align:…"`（markdown-it 由分隔行的冒号生成）→ 格内对齐 */
function cellAlign(node: MdNode): Align {
    const style = String(node.token.attrGet('style') ?? '');
    if (style.includes('center')) {
        return 'center';
    }
    return style.includes('right') ? 'right' : 'left';
}

/** 按字符宽度估算一段单元格源文本的显示宽度 */
function estimateWidth(text: string): number {
    let em = 0;
    for (const char of text) {
        em += WIDE_CHAR.test(char) ? 1 : NARROW_CHAR_EM;
    }
    const width = em * fontSize.md + space.sm * 2 + TEXT_SLACK;
    return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width));
}

/** table 节点 → 行（表头在前）；只认 thead / tbody 下的 tr，再下一层是 th / td */
export function tableCells(node: MdNode): TableCell[][] {
    const rows: TableCell[][] = [];
    for (const section of node.children) {
        for (const tr of section.children) {
            if (tr.type !== 'tr') {
                continue;
            }
            rows.push(
                tr.children.map(cell => ({
                    inline: cell.children[0],
                    align: cellAlign(cell),
                    header: cell.type === 'th',
                })),
            );
        }
    }
    return rows;
}

interface MarkdownTableProps {
    /** tableCells 的结果 */
    rows: TableCell[][];
    /** 与 rows 一一对应、已渲染好的单元格内容；在父组件渲染时生成，图片名额才按文档顺序分配 */
    contents: ReactNode[][];
    colors: Colors;
    keyBase: string;
}

export function MarkdownTable({
    rows,
    contents,
    colors,
    keyBase,
}: MarkdownTableProps) {
    const hasHeader = rows[0]?.[0]?.header ?? false;
    const columnCount = Math.max(0, ...rows.map(row => row.length));
    const widths = Array.from({ length: columnCount }, (_, col) =>
        Math.max(
            MIN_COLUMN_WIDTH,
            ...rows.map(row =>
                estimateWidth(row[col]?.inline?.token.content ?? ''),
            ),
        ),
    );
    return (
        <ScrollView
            horizontal
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
        >
            <View style={[styles.table, { borderColor: colors.border }]}>
                {rows.map((row, r) => (
                    <View
                        key={`${keyBase}.${r}`}
                        style={[
                            styles.row,
                            r > 0
                                ? {
                                      borderTopWidth: borderWidth.hairline,
                                      borderTopColor: colors.border,
                                  }
                                : null,
                            r === 0 && hasHeader
                                ? { backgroundColor: colors.surfaceVariant }
                                : null,
                        ]}
                    >
                        {widths.map((width, c) => {
                            const cell = row[c];
                            const key = `${keyBase}.${r}.${c}`;
                            return (
                                <View
                                    key={key}
                                    style={[
                                        styles.cell,
                                        {
                                            // 用 width 而非 flexBasis：横向滚动的内容宽度不受限，首轮测量要能算进列宽
                                            width,
                                            alignItems:
                                                BOX_ALIGN[
                                                    cell?.align ?? 'left'
                                                ],
                                        },
                                        c > 0
                                            ? {
                                                  borderLeftWidth:
                                                      borderWidth.hairline,
                                                  borderLeftColor:
                                                      colors.border,
                                              }
                                            : null,
                                    ]}
                                >
                                    {contents[r]?.[c] ?? null}
                                </View>
                            );
                        })}
                    </View>
                ))}
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    scroll: {
        marginTop: space.lg,
        marginBottom: space.lg,
    },
    // 内容不足一屏时撑满正文宽度，超出时横向滚动
    scrollContent: {
        minWidth: '100%',
    },
    table: {
        flexGrow: 1,
        borderWidth: borderWidth.hairline,
        borderRadius: radius.sm,
        overflow: 'hidden',
    },
    row: {
        flexDirection: 'row',
    },
    cell: {
        flexGrow: 1,
        flexShrink: 0,
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        justifyContent: 'center',
    },
});
