/**
 * 受限 Markdown 的解析层：markdown-it 实例、表格资源预算、扁平 token → 嵌套树
 * 渲染在 Markdown.tsx / MarkdownTable.tsx；本文件不碰 React
 */
import MarkdownIt, {
    type Env,
    type MarkdownIt as MarkdownItInstance,
} from 'markdown-it';
import cjkFriendly from 'markdown-it-cjk-friendly';

// 资源预算：挡病态超长/超宽说明拖垮解析与渲染（节点爆炸）
const MAX_SOURCE_LENGTH = 64 * 1024;
/** 单张表最多列数，超过的整张表按纯文本显示 */
export const MAX_TABLE_COLUMNS = 20;
/**
 * 全篇表格单元格总数上限（含表头），名额用完后的表格行按纯文本显示
 * markdown-it 会把每行补齐到表头列数（单表补齐上限 65536 格）：1000 列表头配 200 行、
 * 4.6 KB 的源文本就能解析出约 20 万个 token，所以要在表格规则生成单元格之前限住
 */
export const MAX_TABLE_CELLS = 1000;

const DELIMITER_CELL = /^\s*:?-+:?\s*$/;

/**
 * 分隔行（`| :--- | ---: |`、`--- | ---` 等）的列数，不是分隔行返回 0
 * 与 markdown-it 一样去掉首尾的 `|` 后按 `|` 切（它要求表头列数与之相等）；
 * 逐格匹配而非整行一条正则，避免长空白行上的回溯
 */
function delimiterColumns(line: string): number {
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
    return cells.every(cell => DELIMITER_CELL.test(cell)) ? cells.length : 0;
}

interface TableBudgetEnv extends Env {
    tableCells?: number;
}

/**
 * 给 markdown-it 的表格规则套上预算。块边界、换行符、引用 / 列表嵌套都由 markdown-it 自己判，
 * 这里只在它生成单元格之前看列数与剩余名额，并按名额截短表体（截掉的行按纯文本显示）
 */
function limitTables(parser: MarkdownItInstance): void {
    const rule = parser.block.ruler.__rules__.find(r => r.name === 'table');
    if (!rule) {
        return;
    }
    const table = rule.fn;
    parser.block.ruler.at(
        'table',
        (state, startLine, endLine, silent) => {
            // silent 只做判定、不产出 token；分隔行不在本块内时原规则自会判否
            if (silent || startLine + 1 >= endLine) {
                return table(state, startLine, endLine, silent);
            }
            const line = startLine + 1;
            // 取行方式同 markdown-it 的 getLine；line < endLine，下标必在范围内
            const begin = (state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0);
            const columns = delimiterColumns(
                state.src.slice(begin, state.eMarks[line]),
            );
            if (columns === 0) {
                return table(state, startLine, endLine, silent);
            }
            const env = state.env as TableBudgetEnv;
            const used = env.tableCells ?? 0;
            const rows = Math.floor((MAX_TABLE_CELLS - used) / columns); // 含表头
            if (columns > MAX_TABLE_COLUMNS || rows < 1) {
                return false;
            }
            // 表头 + 分隔行占两行，表体最多 rows - 1 行
            const limit = Math.min(endLine, startLine + 1 + rows);
            const before = state.line;
            const matched = table(state, startLine, limit, silent);
            if (matched) {
                // 按实际吃掉的行数记账（state.line 停在表格之后），分隔行不算
                env.tableCells = used + columns * (state.line - before - 1);
            }
            return matched;
        },
        { alt: rule.alt },
    );
}

function createParser() {
    // html:false → 原始 HTML 当纯文本、不执行；linkify:false → 不自动把裸文本转链接
    // （<url> autolink 仍启用，产出的链接照样过 http(s) 白名单）
    const parser = new MarkdownIt({
        html: false,
        linkify: false,
        typographer: true,
    });
    limitTables(parser);
    // CommonMark 判定「中文标点 + ** + 中文字符」的收尾标记不能闭合，
    // 于是 `…距离。**如果…` 这类写法加粗失效、星号原样外泄；插件按 CJK 扩展规则放行
    parser.use(cjkFriendly);
    return parser;
}

const md = createParser();

// Token 类型从 parse 返回值反取，免依赖 @types 具名/子模块导出差异
export type Token = ReturnType<typeof md.parse>[number];

export interface MdNode {
    type: string;
    token: Token;
    children: MdNode[];
}

/** 扁平 token 流（靠 nesting 标记开合）→ 嵌套树 */
export function buildTree(tokens: Token[]): MdNode[] {
    const roots: MdNode[] = [];
    const stack: MdNode[][] = [roots];
    for (const token of tokens) {
        if (token.nesting === -1) {
            stack.pop();
            continue;
        }
        // stack 恒非空（roots 兜底）；取顶层兼顾 noUncheckedIndexedAccess
        const top = stack[stack.length - 1];
        if (!top) {
            continue;
        }
        if (token.nesting === 1) {
            const node: MdNode = {
                type: token.type.replace(/_open$/, ''),
                token,
                children: [],
            };
            top.push(node);
            stack.push(node.children);
        } else {
            top.push({ type: token.type, token, children: [] });
        }
    }
    return roots;
}

/**
 * 行内样式（加粗 / 斜体 / 删除线 / 链接）最多嵌套层数，更深的部分按纯文本显示
 * 强调 / 删除线在成对后才形成嵌套，不受 markdown-it 的 maxNesting 限制：`*a ` × N 能嵌套 N 层。
 * 渲染时每层一个 Text。Android 模拟器实测：300 层正常；500 层 RN 原生
 * BaseTextShadowNode::buildAttributedString 递归栈溢出（SIGSEGV，进程退出）；
 * 1000 层先在 JS 递归里栈溢出。正常写法不超过几层
 */
export const MAX_INLINE_DEPTH = 32;

// 从一个空的 StateCore 实例取 Token 类（Node 的 CJS 构建里原型上没有 Token，实例上有）
const TextToken = new md.core.State('', md, {}).Token;

/** 行内节点 → 纯文本（只取文字、行内代码、换行），用显式栈避免深层嵌套时递归溢出 */
export function inlinePlainText(nodes: MdNode[]): string {
    let out = '';
    const stack = [...nodes].reverse();
    for (let node = stack.pop(); node; node = stack.pop()) {
        switch (node.type) {
            case 'text':
            case 'code_inline':
                out += node.token.content;
                break;
            case 'softbreak':
                out += ' ';
                break;
            case 'hardbreak':
                out += '\n';
                break;
            default:
                for (let i = node.children.length - 1; i >= 0; i--) {
                    const child = node.children[i];
                    if (child) {
                        stack.push(child);
                    }
                }
        }
    }
    return out;
}

/**
 * 行内 token → 嵌套树，样式嵌套到 MAX_INLINE_DEPTH 层后，里层合成一个纯文本节点
 * （文字完整保留、仍继承外层样式，更深处的图片不再显示）。显式栈遍历，不递归
 */
export function buildInlineTree(tokens: Token[]): MdNode[] {
    const roots = buildTree(tokens);
    const stack: Array<{ nodes: MdNode[]; depth: number }> = [
        { nodes: roots, depth: 0 },
    ];
    for (let item = stack.pop(); item; item = stack.pop()) {
        for (const node of item.nodes) {
            if (node.children.length === 0) {
                continue;
            }
            // 到上限层时，子节点都是叶子（没有更深的样式）就原样保留
            if (
                item.depth + 1 < MAX_INLINE_DEPTH ||
                node.children.every(child => child.children.length === 0)
            ) {
                stack.push({ nodes: node.children, depth: item.depth + 1 });
                continue;
            }
            const token = new TextToken('text', '', 0);
            token.content = inlinePlainText(node.children);
            node.children = [{ type: 'text', token, children: [] }];
        }
    }
    return roots;
}

/** 源文本 → 块级树：先截断超长源文本；每次解析用新的 env，表格名额按篇计 */
export function parseMarkdown(source: string): MdNode[] {
    const clamped =
        source.length > MAX_SOURCE_LENGTH
            ? source.slice(0, MAX_SOURCE_LENGTH)
            : source;
    const env: TableBudgetEnv = {};
    return buildTree(md.parse(clamped, env));
}
