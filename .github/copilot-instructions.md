# MusicFree 开发规则

## 项目背景

- **插件化音乐播放器**：插件（JS 模块）提供音源/歌词/榜单等，原生负责播放。
- 技术栈：React Native 0.88 **New Architecture**，bare 工程（原生目录手动维护），JS 打包与开发服务器走 Expo CLI（`expo export:embed` / `expo start`）；**不做 Expo 托管/CNG，但可按需把成熟的 `expo-*` 模块当第三方库用**（经 `expo-modules-core` 集成，如 `expo-file-system`）；自研 Audio SDK（Media3/ExoPlayer）替代 react-native-track-player。
- 本仓库是旧版 `MusicFreeLegacy` 的**完全重写**，目标是抛弃历史包袱、结构清晰健壮。旧版仅作功能参照，勿照抄其实现。

## 架构规范（权威）

`docs/前端架构规范.md` 是 `src/` 的权威架构规范。**动手写任何代码前，先据它判断文件归属与依赖方向**。若出现规范未覆盖的新模式，**先补充规范，再写代码**，不要临时发挥。

关键铁律（摘要，细则以规范为准）：

- **分层单向依赖**：`app → pages → widgets → components → design`；`app/widgets → core → { native, infra }`；`native/infra → native/specs`；所有层 → `utils/types`（叶子）。下层永不反向依赖上层。
- **`pages/<route>/` 结构**：根目录只放 `index.tsx`（纯装配，简单逻辑可内联）；其余一律进文件夹、不留根级裸文件——`components/`（私有组件）、`hooks/`（私有 hooks，含 TanStack 查询，一 hook 一文件）、`lib/`（辅助脚本）、`store/`（atoms，`store/index.ts`）；只建用到的。细则见规范 §4.2。
- `components/` 是**纯 UI**，**禁止 import `core`**；要碰业务的可复用 UI 沉到 `widgets/`。
- `core/` 模块之间**只允许 `import type`**；运行时依赖经 `app/container.ts` 注入。UX **只从 `core/<mod>/index.ts` 单门引用**，禁 deep import。
- `core/` 模块 = class（构造注入）+ `provideX` 装配 + `export let x`（裸对象 live-binding）。禁「先建空对象、后补注入」的半初始化写法。
- `native/` 是**纯桥**：TurboModule 契约只放 `native/specs/`，只留「有 core 属主的有状态引擎桥」（轻封装、UX 经 core）；副作用（toast/写 config/重试）与打日志一律上移到 `core`。
- `infra/` = **有副作用的领域无关机制**（平台能力/存储/日志/时钟，基质自由：可包 `native/specs`/第三方/RN/纯 JS）；`utils/` = **确定性纯计算**（叶子）。infra↔core litmus：抽掉业务概念还成立→infra，蒸发→core；`components/i18n` 禁碰 `native/infra`。
- **token 契约**：UI 只认语义 token，禁硬编码色值/尺寸。字体族=系统默认，全局 `allowFontScaling={false}`（App 受控字号）。
- **i18n 规范**：动任何 i18n（加文案/命 key/选 namespace/写 locale/用 `t()`·`<Trans>`）前先读 skill `i18n-conventions`。
- **server state = TanStack Query；client state = Jotai。**

## Audio SDK（自研原生播放引擎）

- 权威文档：`docs/audio-sdk设计规格.md`（设计）、`docs/audio-sdk实现计划.md`（里程碑）。**改动播放相关原生码前先读这两份**。
- 架构 = curr+next 两槽 pull 模型：JS 持权威队列，原生零业务，音源经 `resolveSource` 惰性拉取。
- Kotlin 原生码在 `android/app/src/main/java/fun/upup/musicfree/audio/`。

## 计划优先

所有非琐碎任务先计划后动手：

1. **先计划再动手** —— 写任何代码前，先给出实现计划（步骤、待改文件、预期结果）。架构/模块划分/公开接口/命名/数据模型这类**结构性决策**必须先提方案与取舍。
2. **等待批准** —— 向用户展示计划，**未明确认可前不动手**（如“通过”“可以”“go”）。
3. **批准后才实现**。局部实现细节（不涉结构）可直接做。
4. **批准范围是硬边界** —— 只做获批方案及其不可绕过的编译/正确性跟随改动。不得借实现当前需求之机顺手重构、改名、搬文件、抽 helper、修改共享转换/身份规则/持久化契约、修相邻问题或落实 reviewer 的额外建议。
5. **范围变化重新对齐** —— 若发现必须新增原计划未列出的文件/抽象、修改共享行为或公开契约，先停下说明它为何是完成当前需求的必要条件、给出最小替代方案，等待用户明确批准后再动手；不能以“第一性原理”“更完整”“顺便修好”为理由自行扩大范围。

## 最小改动纪律（硬约束）

- **每次编辑前先做必要性判断**：仅允许「直接实现用户已批准的行为」或「让该行为通过编译/验证所必需」的改动；其余一律只报告、不落盘。
- **优先局部接线，不改共享语义**：若在调用点传参数、加分支或薄适配即可完成，就不得改共享 transform、身份决策、存储格式、模块划分或文件组织。例如需求只是把瞬时参数沿调用链传递时，不得同时重构转换层或拆新文件。
- **内部 API 优先直白平铺**：组件 Props / 函数 options 只有少量已知调用点时，直接声明所需字段；不得仅为捆绑两三个字段或禁止假设性误用，引入 action object、`BaseProps`、交叉类型或联合类型。只有存在多个真实变体、调用方已发生误用，或运行时分支确实依赖该不变量时，才增加类型结构。
- **Reviewer 只提供发现，不授予范围**：审查意见若超出获批方案，记录并交给用户决定；不得因 reviewer 建议就自动修复、加固或重构。
- **用户收窄范围后立即服从**：停止当前扩展方向，只撤回自己尚未获批的越界改动，再按用户指定的最小范围继续；不得用新的“整理”“恢复结构”制造第二轮越界。
- **不碰并发/既有改动**：工作区中与当前获批范围无关的变化一律视为他人改动，不修改、不整理、不纳入本任务。

## 逐子任务门控

计划批准后，按**逐子任务卡点**执行，绝不批量推进：

1. **拆子任务** —— 把计划拆成可单独验证的子任务，用 `manage_todo_list` 维护进度。
2. **一次只做一个** —— 只标一个子任务 in-progress，完成它才碰下一个。
3. **每子任务完成后调 `code-review`** 子代理审查本子任务改动；若审查提出**超出原计划范围**的重构/设计变更，停下先与用户确认。
4. **给出测试步骤**，然后 **HARD STOP：结束本回合，交回控制权**。同一回合内**不得**开始或预热下一子任务。
5. **等显式批准**（“next”“通过”“下一个”）才继续。沉默/致谢/无关回复**不算**批准。

> 用户预先说“都做”“按顺序处理”“继续”只批准了**计划**，**不**等于逐子任务的逐个批准——每个子任务仍需**各自的显式放行**。拿不准就当作需要停。

## 架构校验（动手前自检）

- 这段代码放对目录了吗？是否符合 `docs/前端架构规范.md` 的层与边界？
- 会不会引入**反向或跨层依赖**？（尤其 `components → core`、`core → UI`、`native → core/infra`、`infra → core`、`components/i18n → native/infra`）
- 是否在为一次性操作制造多余抽象/wrapper？避免过度设计。
- 单文件显著变长（~300 行以上）时，沿清晰接缝评估拆分——这是信号非硬规则。
- 反过来也别过早拆：**能力域/薄封装/纯桥先归一个文件**，别拆成 enums/types/index 碎文件；出现真实内部接缝再拆成文件夹（`@/*` 别名让单文件↔文件夹互转零成本、不改 import 站点）。
- **每个声明放对业务域了吗？** 类型/函数/变量按**业务域**归类，不按"来源"（如媒体实体 ≠ 插件概念，别堆进 `plugin`）；不属当前文件域的，移到更合适文件或拆分。
- **每个公开名反映「是什么」吗？** 逐名核对：非"怎么来的"/格式/来源；警惕误名、双语假朋友（`MusicSheet`=乐谱≠歌单）、同域词汇不一致（`Lyric` vs `Lrc`）。

## 命名与模块 API

- **命名说“做什么”，不说“怎么做”**：公开名不含实现细节（传输方式、后端、桥接机制）。
- **去掉无信息的噪音后缀**（`Obj`/`Data`/`Info`），签名已说明类型。
- **声明顺序**：类型声明（`type` / `interface`）统一紧跟在 import 区之后，放在运行时常量、函数与类之前；仅供局部实现的辅助类型也遵循此顺序，避免类型散落在执行逻辑之间。
- **导出集中在文件末尾**：需要公开的类型、变量、函数与类在声明处不写 `export`，统一在文件末尾用 `export { ... }` / `export type { ... }` 导出，公开面一眼可查。纯 barrel 文件（只含 re-export）除外。
- **名称随实现漂移就立即改**——除了**持久化 key 与对外契约字段**：MMKV 存储 key、**插件协议字段（`MusicItem`/`PluginDefinition`）**、原生事件名是外部契约，只改 JS 导出名，**绝不改底层 key/字段名**（会破坏用户数据与插件生态兼容）。
- **分清两根轴**：**wire/持久化字段名 = 冻结必保**（上一条）；**类型名 / 文件组织 = 可自由改进**。重写时对二者**独立**做第一性原理审查——「匹配 legacy」只保证 wire 兼容，**不代表名字/归属就对**，别继承 legacy 的命名/结构坏味。
- 文件夹 `camelCase`，组件文件 `PascalCase.tsx`，非组件 `camelCase.ts`；路径别名 `@/*` → `src/*`，禁 `../../../`。

## 代码注释

- **中文优先，英文其次**。必要术语（API 名、库名、协议字段、错误码）保留英文，不强行翻译。
- 只针对**新增或修改**的注释；不给未改动代码补注释，也不批量翻译现有英文注释。

## 原生与构建约定

- 包名/applicationId/namespace = `fun.upup.musicfree`（Android 与 iOS 一致）。
- Kotlin `package` 声明中 `fun` 是硬关键字，**必须加反引号**：`` package `fun`.upup.musicfree ``；目录名用 `fun` 无需转义。
- release 签名走 `android/keystore.properties`（**含密码，勿读取/打印**）。
- 本项目是 **bare 工程、非 Expo 托管（无 CNG）**；**允许按需把 `expo-*` 模块当第三方库用**（先集成 `expo-modules-core` 基建，再 `expo install <mod>`）。原生工程（settings.gradle / Podfile / MainApplication）**手动维护** + expo-modules autolinking，勿照抄旧版 Expo 托管/babel 配置。JS 打包必须走 Expo CLI（Android `react { bundleCommand = "export:embed" }`、iOS `ios/bundle-with-expo.sh`）：expo 运行时依赖的 polyfill（如 `ReadableStream`）只在 Expo CLI 里注入，`react-native bundle` 打出的包会缺，勿改回，也勿在 metro.config 手补。

## 插件系统

- 插件沙箱沿用 `eval`/`new Function` 运行时（兼容既有插件生态）。
- 插件协议（`MusicItem` 等）是**对外 DTO 契约**：保持完整、不可变快照，**不往其中 mutate** 播放态/缓存/内部字段；这些按 `MediaRef` 索引另存于对应 `core` 模块。

## Changelog

项目根目录维护单一 `changelog.md`，遵循 [Keep a Changelog](https://keepachangelog.com/) + 语义化版本，中文书写。

- **记什么**：① 终端用户能感知的变更（新功能、行为变化、Bug 修复、破坏性变更）；② 关键性的技术变更（架构迭代、打包/构建链路切换、运行时或核心依赖的大版本迁移等影响贡献者与后续维护的），写进 `### 变更`。日常重构、测试、小的依赖升级**不记**。
- **不重复**：同一个 `[Unreleased]` 周期内，后一次提交改动了前一次已记录的内容（再调整、修复刚引入的问题、改回），就**改写原条目、只描述最终结果**，不追加新条目；修复尚未发布的改动自己引入的问题不单独记。
- **写到哪**：日常一律写入顶部 `## [Unreleased]`；已发布的版本节**只读永不修改**。小节用 `### 新增 / 变更 / 修复 / 移除 / 破坏性变更`（按需出现）。
- **门控**：整个任务（非每子任务）含上述要记的变更时，报告完成前必须更新 `[Unreleased]`。

## 完成后代码审查

完成一项编码任务后，调用 `code-review` 子代理做资深级审查；审查需同时确认 **Changelog 门控**（含要记的变更则 `[Unreleased]` 已按规范更新、且无重复条目）。修完发现的问题再报告完成。

**调 `code-review` 前必须先跑 lint 并全绿**（改了原生 Kotlin/Swift 除外）：`npx tsc --noEmit`、`npx eslint .`、`npm run depcruise` 三样无 error 才提审（warning 可接受）。别让 reviewer 花精力挑机器能自动逮的问题。

**reviewer 默认只查「正确性」，且基本只审你 prompt 指给它看的东西**——结构与命名的设计品味它不会主动兜。故：①**结构/命名的第一性原理设计先我自己做完**再提审（reviewer 是正确性兜底网，不是设计外包）；②提审**契约/类型/模块划分**改动时，prompt 里**显式列两项审查维度**——**分解**（每个声明是否放对业务域、该不该移/拆）与**命名**（逐名是否达意、wire 冻结轴 vs 类型名可改轴分清、查误名/假朋友/词汇不一致）。
