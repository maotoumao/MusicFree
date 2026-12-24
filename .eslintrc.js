module.exports = {
    root: true,
    extends: '@react-native',
    plugins: ['import'],
    // 生成文件（如 icons.generated.ts）只受 tsc/depcruise 约束，不进 eslint
    ignorePatterns: ['*.generated.ts', '/build'],
    rules: {
        // import 分组排序：内置 → 第三方 → @/ 内部 → 相对，组间空行 + 组内字母序
        'import/order': [
            'error',
            {
                groups: [
                    'builtin',
                    'external',
                    'internal',
                    'parent',
                    'sibling',
                    'index',
                    'type',
                ],
                pathGroups: [{ pattern: '@/**', group: 'internal' }],
                pathGroupsExcludedImportTypes: ['type'],
                'newlines-between': 'always',
                alphabetize: { order: 'asc', caseInsensitive: true },
            },
        ],
        // 同源重复 import 合并（value import 与 import type 拆两条不算重复）
        'import/no-duplicates': 'error',
        // 禁冗余路径段（./../ 归一化、多余 /index），补 no-restricted-imports 的归一化盲区
        'import/no-useless-path-segments': ['error', { noUselessIndex: true }],
        // 禁止 ../../ 及更深的相对路径，跨模块一律走 @/ 别名
        'no-restricted-imports': [
            'error',
            {
                patterns: [
                    {
                        group: ['../../**'],
                        message:
                            '禁止深层相对路径（../../ 及更深），跨模块请用 @/ 别名',
                    },
                ],
            },
        ],
    },
    overrides: [
        {
            // 单文件不超过 600 行（规则见 AGENTS.md「代码组织」）；测试与生成文件不计
            files: ['**/*.{js,jsx,ts,tsx,mjs}'],
            excludedFiles: ['**/*.test.*', '**/*.generated.ts'],
            rules: { 'max-lines': ['error', { max: 600 }] },
        },
        {
            // 本规则之前就已超长的文件：名单只减不增，改它们时净增量压到一两行调用
            files: [
                'src/components/ui/ColorPicker.tsx',
                'src/components/ui/Markdown.tsx',
                'src/components/ui/reorderableMediaList/ReorderableMediaList.tsx',
                'src/core/backup/index.ts',
                'src/core/download/transfer/scheduler.ts',
                'src/core/localMusic/index.ts',
                'src/core/lyric/index.ts',
                'src/core/player/index.ts',
                'src/core/player/slots.ts',
                'src/core/player/sourceResolver.ts',
                'src/core/playlist/index.ts',
                'src/core/plugin/index.ts',
                'src/core/theme/index.ts',
                'src/dev/ComponentGalleryScreen.tsx',
                'src/widgets/overlays/FloatingLyricSettingsPanel.tsx',
            ],
            rules: { 'max-lines': 'off' },
        },
        {
            // Node 构建脚本（ESM）：允许 import.meta / 顶层 import
            files: ['scripts/**/*.mjs'],
            env: { node: true, es2022: true },
            parserOptions: { sourceType: 'module', ecmaVersion: 2022 },
        },
        {
            // 契约用例拼成一段脚本执行，互相按全局名引用
            files: ['src/pluginRuntime/contract/*.js'],
            rules: {
                'no-undef': 'off',
                'no-unused-vars': 'off',
                'no-eval': 'off',
            },
        },
    ],
};
