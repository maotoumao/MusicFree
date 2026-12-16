/**
 * 音效小图：48×36 的线条图，用线条的密度、振幅与方向区分不同听感（纯 UI，不认识预设 id）
 * 每种 kind 一张静态图（不随旋钮值变形）；导入的音效、界面还不认识的内置音效统一用 generic
 * 描边色由调用方给（常态 text、选中 primary）；装饰性图形，读屏跳过
 */
import { memo, type ReactElement } from 'react';
import Svg, { Ellipse, G, Path, Rect } from 'react-native-svg';

import { space, useColors, type Colors } from '@/design';

import type { StyleProp, ViewStyle } from 'react-native';

type SoundMarkKind =
    | 'none'
    | 'bassBoost'
    | 'vocalBoost'
    | 'clarity'
    | 'wideStereo'
    | 'crossfeed'
    | 'nightMode'
    | 'concert'
    | 'studio'
    | 'ktv'
    | 'hall'
    | 'surround'
    | 'generic';

interface SoundMarkProps {
    kind: SoundMarkKind;
    /** 语义颜色 token 优先，也可传原始色值（默认 text） */
    color?: keyof Colors | (string & {});
    /** 高（dp），宽按 4:3 跟随；默认 36（space.xl + space.md），即宽 48 */
    height?: number;
    style?: StyleProp<ViewStyle>;
}

type Shape =
    | { type: 'path'; d: string }
    | {
          type: 'ellipse';
          cx: number;
          cy: number;
          rx: number;
          ry: number;
          rotate?: number;
      }
    | { type: 'rect'; x: number; y: number; size: number; rx: number };

interface MarkSpec {
    strokeWidth: number;
    shapes: Shape[];
}

/** 画布几何（viewBox 单位，与视觉稿一致） */
const VIEW_WIDTH = 48;
const VIEW_HEIGHT = 36;
const DEFAULT_HEIGHT = space.xl + space.md;

/** 视觉稿里随旋钮变形的两个参数，静态图取中间值 */
const K = 0.5;
const Z = 0.45;

/** 路径坐标保留两位小数：够精确，字符串也短 */
function n(value: number): string {
    return String(Math.round(value * 100) / 100);
}

function range<T>(count: number, draw: (j: number) => T): T[] {
    return Array.from({ length: count }, (_, j) => draw(j));
}

function path(d: string): Shape {
    return { type: 'path', d };
}

function ellipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotate?: number,
): Shape {
    return { type: 'ellipse', cx, cy, rx, ry, rotate };
}

/** 各 kind 的图形；模块加载时算一次 */
const MARKS: Record<SoundMarkKind, MarkSpec> = {
    // 圆 + 斜杠
    none: {
        strokeWidth: 2.15,
        shapes: [ellipse(24, 18, 13, 13), path('M14.5 27.5 33.5 8.5')],
    },
    // 上宽下窄的一摞椭圆：低频堆叠
    bassBoost: {
        strokeWidth: 1.55,
        shapes: range(5, j => ellipse(24, 10 + j * 4, 17 - j * 1.6, 4 + 2 * K)),
    },
    // 中间高两边低的竖线：人声频段
    vocalBoost: {
        strokeWidth: 2.15,
        shapes: range(9, j => {
            const y =
                (4 + 11 * (0.6 + 0.4 * K) * Math.cos((j - 4) * 1.42) ** 4) *
                (1 - 0.12 * Math.abs(j - 4));
            return path(`M${n(8 + j * 4)} ${n(18 - y)}v${n(2 * y)}`);
        }),
    },
    // 四角星旋转叠加：清亮
    clarity: {
        strokeWidth: 1.55,
        shapes: range(4, j => ({
            type: 'path',
            d: rotatePath(
                'M24 2Q25 17 40 18Q25 19 24 34Q23 19 8 18Q23 17 24 2Z',
                j * 22.5,
            ),
        })),
    },
    // 左右各三道弧 + 中心点：声场拉开
    wideStereo: {
        strokeWidth: 2.15,
        shapes: [
            ...range(2, j =>
                range(3, i => {
                    const d = j ? 1 : -1;
                    const x = 24 + d * (5 + i * (3 + 2 * K));
                    const h = 8 + 3 * i;
                    return path(
                        `M${n(x)} ${n(18 - h)}q${n(9 * d)} ${n(h)} 0 ${n(
                            2 * h,
                        )}`,
                    );
                }),
            ).flat(),
            ellipse(24, 18, 1.6, 1.6),
        ],
    },
    // 一串相交的斜椭圆：左右交融
    crossfeed: {
        strokeWidth: 1.55,
        shapes: range(4, j => ellipse(15 + j * 6, 18, 10.8, 12, 25)),
    },
    // 月牙 + 弧线
    nightMode: {
        strokeWidth: 1.55,
        shapes: [
            path('M29 4A14 14 0 1 0 38 25A15 15 0 0 1 29 4Z'),
            ...range(3, j =>
                path(
                    `M${n(23 - j * 4)} ${n(4.8 + 1.8 * j)}Q${n(
                        12 - 4 * j,
                    )} 26 ${n(35 - 3 * j)} ${n(28 + 1.6 * j)}`,
                ),
            ),
        ],
    },
    // 层层拱顶：场馆
    concert: {
        strokeWidth: 1.55,
        shapes: range(6, j => {
            const x = 5 + 2.6 * j;
            const y = 10 + j * 3;
            return path(
                `M${n(x)} 30L${n(x)} ${n(y)}Q24 ${n(-3 + 4 * j)} ${n(
                    43 - 2.6 * j,
                )} ${n(y)}V30`,
            );
        }),
    },
    // 嵌套圆角方：小房间
    studio: {
        strokeWidth: 1.55,
        shapes: range(4, j => ({
            type: 'rect',
            x: 10 + j * 3.4,
            y: 4 + j * 3.4,
            size: 28 - j * 6.8,
            rx: 8 - j * 1.9,
        })),
    },
    // 四道波浪：回声
    ktv: {
        strokeWidth: 1.55,
        shapes: range(4, j => {
            const y = 12 + j * 4;
            return path(
                `M4 ${n(y)}C11 ${n(-6 + j * 4)} 17 ${n(30 + j * 4)} 24 ${n(
                    y,
                )}S37 ${n(30 + j * 4)} 44 ${n(y)}`,
            );
        }),
    },
    // 同心半圆 + 地平线：大厅
    hall: {
        strokeWidth: 1.55,
        shapes: [
            ...range(4, j => {
                const r = 19 - j * 4;
                return path(
                    `M${n(5 + j * 4)} 25a${n(r)} ${n(r)} 0 0 1 ${n(
                        38 - j * 8,
                    )} 0`,
                );
            }),
            path('M5 30H43'),
        ],
    },
    // 八个旋转椭圆：环绕
    surround: {
        strokeWidth: 1.35,
        shapes: range(8, j =>
            ellipse(
                24,
                18,
                16.4 + 2.4 * K,
                6 + 4 * Z,
                (j - 3.5) * (10 + 4 * Z),
            ),
        ),
    },
    // 嵌套六边形：通用（导入 / 未知）
    generic: {
        strokeWidth: 1.55,
        shapes: range(4, j =>
            path(
                `M${n(6 + j * 4)} ${n(10 + j * 2)}L24 ${n(2 + j * 4)}L${n(
                    42 - j * 4,
                )} ${n(10 + j * 2)}V${n(26 - j * 2)}L24 ${n(34 - j * 4)}L${n(
                    6 + j * 4,
                )} ${n(26 - j * 2)}Z`,
            ),
        ),
    },
};

/**
 * 星形路径绕画布中心 (24, 18) 旋转：把 Q / M 的坐标对逐个旋转
 * 只给 clarity 用（路径全是绝对坐标的 M / Q / Z），免得依赖 SVG transform 字符串解析
 */
function rotatePath(d: string, degrees: number): string {
    const rad = (degrees * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, xs, ys) => {
        const x = Number(xs) - 24;
        const y = Number(ys) - 18;
        return `${n(24 + x * cos - y * sin)} ${n(18 + x * sin + y * cos)}`;
    });
}

function renderShape(shape: Shape, key: number): ReactElement {
    switch (shape.type) {
        case 'path':
            return <Path key={key} d={shape.d} />;
        case 'ellipse':
            return (
                <Ellipse
                    key={key}
                    cx={shape.cx}
                    cy={shape.cy}
                    rx={shape.rx}
                    ry={shape.ry}
                    rotation={shape.rotate}
                    originX={shape.cx}
                    originY={shape.cy}
                />
            );
        case 'rect':
            return (
                <Rect
                    key={key}
                    x={shape.x}
                    y={shape.y}
                    width={shape.size}
                    height={shape.size}
                    rx={shape.rx}
                />
            );
    }
}

const SoundMark = memo(function SoundMarkBase({
    kind,
    color = 'text',
    height = DEFAULT_HEIGHT,
    style,
}: SoundMarkProps) {
    const colors = useColors();
    const stroke = color in colors ? colors[color as keyof Colors] : color;
    const mark = MARKS[kind];
    return (
        <Svg
            width={(height * VIEW_WIDTH) / VIEW_HEIGHT}
            height={height}
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            style={style}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            <G
                fill="none"
                stroke={stroke}
                strokeWidth={mark.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
            >
                {mark.shapes.map(renderShape)}
            </G>
        </Svg>
    );
});

export { SoundMark };
export type { SoundMarkKind };
