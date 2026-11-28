# 参与贡献 / Contributing

**中文** | [English](#english)

感谢你愿意帮助 MusicFree 变得更好。

## 只接受 Issue，不接受 Pull Request

本仓库目前**不接受 Pull Request**，新开的 PR 会被自动关闭。这不是对代码质量的否定：项目的架构、依赖与发布节奏由维护者统一把控，外部补丁的审阅与合并成本远高于维护者按同一个问题自行实现。

你可以通过 Issue 参与：

- **反馈问题**：选择「反馈问题」模板，写清版本、设备、复现步骤，并附上「关于 → 错误日志」里复制的报告（公开前可删去其中的「设备标识」一行）。
- **功能建议**：选择「功能建议」模板，重点描述使用场景，而不是具体实现。
- 已经定位到原因或写好了修复？欢迎把分析过程、相关代码位置甚至补丁片段直接贴在 Issue 里，维护者会据此实现。

## 不在本仓库处理的内容

- **具体插件的问题**（搜索不到、无法播放某个音源、账号或 IP 受限等）：请联系插件作者。本软件不内置任何音源。
- **使用求助与闲聊**：请到 [Discussions](https://github.com/maotoumao/MusicFree/discussions)。

## 插件协议

插件协议是对外契约，任何建议都不应要求修改既有字段的含义或删除字段。插件开发文档见 <https://musicfree.catcat.work/plugin/introduction.html>。

## 本地构建（仅供自用）

```bash
git submodule update --init --recursive   # 拉取 TagLib 等原生子模块
npm ci
npx tsc --noEmit && npm run lint && npm run depcruise && npx jest
npm run android
```

需要 Node.js ≥ 22、JDK 17 与 Android SDK（含 NDK 与 CMake，版本见 `android/build.gradle`）。

---

<a id="english"></a>

## English

Thanks for helping make MusicFree better.

**This repository accepts issues only — pull requests are closed automatically.** Architecture, dependencies and releases are maintained in one place, so a well-described issue is the most effective way to contribute. If you have already found the cause or written a fix, feel free to paste the analysis, code locations or a patch snippet into the issue.

- **Bug reports**: use the *Bug report* template and include the app version, device, steps to reproduce, and the report copied from *About → Error log* (you may remove the 「设备标识」 (device identifier) line before posting).
- **Feature requests**: use the *Feature request* template and focus on the use case.
- **Plugin problems** (missing search results, a source that will not play, blocked accounts or IPs) belong to the plugin author. The app ships no built-in sources.
- **Questions and chat** go to [Discussions](https://github.com/maotoumao/MusicFree/discussions).
