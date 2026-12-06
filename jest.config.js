module.exports = {
    preset: '@react-native/jest-preset',
    // CI runner 核数少，个别重渲染用例冷启动会超过默认 5s
    testTimeout: 15000,
    // 预设只放行 `react-native/`、`@react-native*`；下列包发 ESM 源码，需一并转译
    // react-native-url-polyfill：utils/url 的 WHATWG 解析器；uuid：备份临时文件名；jotai：3.x 起只发 ESM
    // @react-navigation/routers：离页用例用真实 StackRouter 落栈状态
    // webdav：插件沙箱契约测试加载其 react-native 入口（ESM 构建）
    // markdown-it-cjk-friendly 及其依赖 get-east-asian-width：Markdown 解析层（只发 ESM）
    transformIgnorePatterns: [
        'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation/routers|react-native-url-polyfill|uuid|jotai|webdav|markdown-it-cjk-friendly|get-east-asian-width)/)',
    ],
};
