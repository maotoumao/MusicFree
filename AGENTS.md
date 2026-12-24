# MusicFree 开发规则

本文件是 AI 代理（Claude Code、Codex、Copilot 等）与贡献者共用的唯一规则源。`CLAUDE.md`、`.github/copilot-instructions.md` 只指向这里，不另写规则。

## 项目背景

- **插件化音乐播放器**：插件（JS 模块）提供音源 / 歌词 / 榜单等，原生负责播放。
- 技术栈：React Native 0.88 **New Architecture** + React 19。bare 工程，原生目录手动维护，JS 打包与开发服务器走 Expo CLI（`expo export:embed` / `expo start`），**不做 Expo 托管 / CNG**，但可按需把成熟的 `expo-*` 模块当第三方库用（经 `expo-modules-core` 集成）。自研 Audio SDK（Media3/ExoPlayer）负责播放，Kotlin 代码在 `android/app/src/main/java/fun/upup/musicfree/audio/`，架构是 curr+next 两槽 pull 模型：JS 持权威队列，原生零业务，音源经 `resolveSource` 惰性拉取。
- 本仓库是旧版 `MusicFreeLegacy` 的完全重写。旧版只作功能参照，不照抄实现。
- `docs/` 是维护者的本地资料，不在仓库里（已 gitignore）。找不到就不要找，以本文件和代码为准。

## 工作方式

- **先问再做**的只有这些：改公开契约、持久化格式、插件协议、原生层接口，新增依赖，调整模块划分。其余直接做，做完说明改了什么。
- **只做需求要的**：不顺手重构、改名、搬文件、修相邻问题。reviewer 的建议超出需求范围时，记录下来交给用户，不自行落实。工作区里与本任务无关的改动视为别人的，不碰。
- **修复只做主路径**，不为罕见边角加固，接受的体验损失写进提交说明。兼容 / 迁移类逻辑遇到失败可以跳过、靠下次启动重试兜底，但不能吞掉会让数据出错的异常。只有「崩溃、丢数据、改错文件、数据卡在异常状态」算 blocker；界面暂时陈旧、罕见并发 / 时序问题不算。审查最多 2～3 轮，还收不住就停下来，评估是不是设计太重。
- **交付前**跑 `npm run typecheck`、`npx eslint .`、`npm run depcruise`、`npx jest`，全绿再提审或提交。

## 架构

分层与依赖方向由 `.dependency-cruiser.js` 强制，下面是要点：

- **单向依赖**：`app → pages → widgets → components → design`；`app/widgets → core → { native, infra }`；`native/infra → native/specs`；所有层 → `utils/types`（叶子）。下层永不反向依赖上层。
- `components/` 是**纯 UI**，禁 import `core`；要碰业务的可复用 UI 放 `widgets/`。`pages/` 之间不互相 import，跨页共享的 UI 提到 `widgets/`。
- `pages/<route>/`：根目录只放 `index.tsx`（装配）；其余进 `components/`、`hooks/`（一 hook 一文件）、`lib/`、`store/`，只建用到的。
- `core/` 模块之间**只允许 `import type`**，运行时依赖经 `app/container.ts` 构造注入。模块形态 = class（构造注入）+ `provideX` 装配 + `export let x`，禁「先建空对象、后补注入」。UX 只从 `core/<mod>/index.ts` 引用，禁 deep import。
- `native/` 是**纯桥**：契约只放 `native/specs/`；副作用（toast / 写 config / 重试）与日志上移到 `core`。
- `infra/` = 有副作用但领域无关的机制（平台能力、存储、日志、时钟）；`utils/` = 确定性纯计算。litmus：抽掉业务概念还成立 → infra，蒸发 → core。`components/`、`i18n/` 禁碰 `native/infra`。
- `pluginRuntime/` = 插件隔离运行时（手机与桌面共用）：运行时里的前导，加上宿主侧管坑位、加载、调用和故障的运行时池，是独立产物：不依赖 `src/` 其余目录，外部只可引用 `protocol.ts`、`wire.ts` 和宿主侧的运行时池 `host/`；桌面仓库用的是拷过去的一份，改完提交后在那边跑 `node scripts/sync-plugin-runtime.mjs <本仓库路径>`；有自己的 tsconfig，用 `npm run build-plugin-runtime` 打包，插件能看到的一切由 `contract/` 的用例锁定。手机上由 `cpp/plugin-runtime/`（线程、看门狗、消息通道，不含业务）承载，平台相关的部分只经 `Platform.h`（安卓在 `jni/` 与 `pluginrt/`，iOS 在 `ios/MusicFree/pluginRuntime/`）；网络规则安卓、iOS、桌面同一套，改一端要同步另外两端。
- UI 只用语义 token，禁硬编码色值 / 尺寸；全局 `allowFontScaling={false}`。server state 用 TanStack Query，client state 用 Jotai。

**这东西该放哪：**

- 一段 UI：不碰 core → `components`；碰 core 且跨页 → `widgets`；只属一页 → `pages/<route>/components`。
- 弹窗 / 面板：纯壳（动画 / 遮罩）→ `components/overlay`；具体业务内容 → `widgets/overlays`。
- 一段逻辑：业务规则 → `core/<mod>`；纯计算 → `utils/<类>`；有副作用但领域无关 → `infra/<域>`；通用 React hook → `hooks`。
- 类型：跨层共享 → `types`；否则放所属 `core/<mod>/types.ts`。
- 原生能力：契约 → `native/specs`；有 core 属主的有状态桥 → `native/<域>`（UX 经 core）；无属主的 ambient 能力 → `infra/<域>`。
- 文案 → `src/i18n/locales/{zh-CN,zh-TW,en-US}.json`，namespace 是顶层键，无障碍文案放 `<namespace>.a11y.*`。

## 代码组织

- **兼容与迁移独立成模块**：每项旧版兼容或一次性迁移放进自己的 `legacy*` / `compat` 模块，连同它的存储、事务、完成标记；业务主类里最多留一行调用。一次性迁移用完成标记兜住，不留常驻的双轨逻辑。
- **单文件 ≤ 600 行**（eslint `max-lines` 强制，测试与生成文件除外）。已超过的旧文件在 `.eslintrc.js` 豁免名单里，名单只减不增，改它们时净增量压到一两行调用，不顺手拆。测试也别写成大文件，新测试单独成文件。
- 小模块先归一个文件，别拆成 enums/types/index 碎文件；出现独立接缝（可独立生长 / 复用 / 单测）或接近 600 行时再拆成文件夹（`@/*` 别名让单文件 ↔ 文件夹互转不改 import）。
- 内部 API 直白平铺：Props / options 只有少量调用点时直接声明字段，不为两三个字段引入 action object、`BaseProps`、交叉或联合类型。
- 类型 / 函数按**业务域**归类，不按来源（媒体实体 ≠ 插件概念，别都堆进 `plugin`）。

## 命名与模块 API

- 命名说「是什么 / 做什么」，不说「怎么做」；去掉 `Obj` / `Data` / `Info` 之类噪音后缀；警惕误名和假朋友（`MusicSheet` = 乐谱 ≠ 歌单）、同域词汇不一致（`Lyric` vs `Lrc`）。
- 类型声明紧跟 import 区；导出集中在文件末尾 `export { ... }` / `export type { ... }`（纯 barrel 除外）。
- **wire 字段冻结**：MMKV key、插件协议字段（`MusicItem` / `PluginDefinition`）、原生事件名是外部契约，绝不改；类型名、文件组织可以自由改进。「和旧版一致」只保证 wire 兼容，不代表命名或归属就对。
- 文件夹 `camelCase`，组件 `PascalCase.tsx`，非组件 `camelCase.ts`；路径别名 `@/*` → `src/*`，禁 `../../../`。
- 只给新增或修改的代码写注释，中文优先，术语保留英文。

## 原生与构建

- 包名 / applicationId / namespace = `fun.upup.musicfree`。Kotlin `package` 里 `fun` 是关键字，必须加反引号：`` package `fun`.upup.musicfree ``。
- release 签名在 `android/keystore.properties`，含密码，**不读取不打印**。
- 原生工程（settings.gradle / Podfile / MainApplication）手动维护 + expo-modules autolinking，不照抄旧版 Expo 托管配置。
- JS 打包必须走 Expo CLI（Android `react { bundleCommand = "export:embed" }`、iOS `ios/bundle-with-expo.sh`）：expo 运行时依赖的 polyfill（如 `ReadableStream`）只在 Expo CLI 里注入，`react-native bundle` 打出的包会缺。不要改回，也不要在 metro.config 里手补。本地调试先 `npm start`，再另开终端 `npm run android` / `npm run ios`。新增 iOS `.h` / `.mm` 要加进 `project.pbxproj` 的 target。
- 自研 C++ 在 `cpp/`；安卓的 app 级 CMake 在 `android/app/src/main/jni/`，其中 `OnLoad.cpp`、`CMakeLists.txt` 照抄 React Native 默认模板再注册自己的 C++ TurboModule，升级 React Native 时要对照新版更新。插件运行时的字节码不入库：安卓由 Gradle 任务 `buildPluginRuntime` 生成进 assets，iOS 由 Xcode 构建阶段（`ios/build-plugin-runtime.sh`）生成进 App 包。首次构建前要 `git submodule update --init --recursive`。
- 改了构建、打包或目录约定时，同步更新本文件。

## 插件

- 插件必须是**标准 CommonJS** 模块，不为非标准写法开口子。插件只在隔离的运行时里执行，宿主一律经 `core/plugin` 调用；收到的元数据和返回值都是 JSON 纯数据，内容不可信。
- 兼容旧插件：能运行时回退就不扫插件源码；兼容分支集中在插件模块内的一处，主流程不感知。
- 插件协议对象（`MusicItem` 等）是对外 DTO：不可变快照，不往里 mutate 播放态 / 缓存，这些按 `MediaRef` 另存于对应 `core` 模块。

## 文案与 i18n

- 动 i18n（加文案、命 key、选 namespace、用 `t()` / `<Trans>`）前先读 `.agents/skills/i18n-conventions/SKILL.md`。
- 文案要简略，弹窗正文一两句说清后果，不罗列实现细节。三语（zh-CN / zh-TW / en-US）同步。

## Changelog

根目录 `changelog.md`，Keep a Changelog + 语义化版本，每个版本先中文小节、后英文小节，两边条目一一对应。英文可选：正式版缺英文时发版只提示，英文界面的更新弹窗回退显示中文。除「开发者」外，各小节的条目都会显示在 App 的更新弹窗里，读者是普通用户，在手机和电脑上逐条扫读。

- **小节**：中文 `### 新增 / 变更 / 修复 / 移除 / 安全 / 弃用 / 破坏性变更 / 开发者`，英文 `### Added / Changed / Fixed / Removed / Security / Deprecated / Breaking Changes / Developers`。发布脚本按标题区分语言，并给弹窗里的每条加类型前缀：新增 →【新增】、变更 →【优化】、修复 →【修复】，英文为 `[New]` / `[Improved]` / `[Fixed]`；写成别的标题会被漏掉或不带前缀。条目里不要自己写【】。
- **用户条目**：沿用 0.x 版本更新日志的口吻（`git log -p -- release/version.json` 可以看到全部旧版），像作者本人在说话，朴素口语，一条只说一件事：
  - 新增：「支持……」「新增……」，要插件配合的在句末注明「（需要插件支持）」。
  - 变更：「优化了……」「调整……」，写用户能感受到的变化。
  - 修复：「修复……的问题」，写用户碰到的现象，不写改完以后怎样、怎么修的。

  中文正文不超过 40 字，英文不超过 100 个字符（不含前缀，超了发版会提示）。不写原因分析、实现细节、操作步骤，不写函数名、字段名、文件路径。开头与所在小节前缀相同的词（修复下的「修复（了）」、新增下的「新增（了）」、变更下的「优化（了）」）由发布脚本换成【】前缀，弹窗里不会重复，40 字按换完后的正文算；「了」会一起去掉，所以「新增了解……」这类要写成「新增：了解……」。英文条目不以 Add / Improve / Fix / Remove 开头，直接写功能或问题（前缀已经说明了类型）。issue 号写在句末括号里，发布脚本会从弹窗里去掉。
  - 好：`- 修复文件名含 # 或 % 的旧下载无法播放的问题（#727）` → 弹窗显示「【修复】文件名含 # 或 % 的旧下载无法播放的问题」
  - 不好：`- 修复 0.x 下载的歌曲中，文件名含 # 或 % 的歌曲在 1.0.0 中无法播放的问题。现在这些歌曲可以正常播放，同名 .lrc 文件和内嵌歌词也能照常读取。`
- **开发者条目**：只影响开发者的变更（打包 / 构建链路、CI 与发版流程、Issue 机器人、插件协议、架构迭代、核心依赖大版本迁移）写进「开发者 / Developers」，只出现在 changelog 和 GitHub Release 页，可以写技术细节。其中让用户感知到好处的（更快、更稳、更省电、支持更多系统），再在「变更」写一条用户视角的条目，只写有实测或代码依据的好处，例如「升级底层架构，启动更快」。一个版本只有开发者条目时，弹窗不显示更新内容，发版会提示。日常重构、测试、小的依赖升级不记。
- **不重复**：同一个 `## [Unreleased]` 周期里，后一次提交改动了前一次已记录的内容（再调整、修复刚引入的问题、改回），就改写原条目、只描述最终结果，不追加新条目；修复未发布改动自己引入的问题不单独记。
- **写到哪**：顶部 `## [Unreleased]`，条目跟对应改动放在同一个提交；已发布的版本节只读。发 beta 时条目仍留在这里，发正式版才归到版本标题下。

## 代码审查

- 审查按 `.github/agents/code-review.agent.md` 进行（Claude Code / Codex 直接读这个文件当审查说明）。
- 结构与命名先自己按上面的规则做完再提审；改契约、类型或模块划分时，在审查请求里写明要查「分解」（每个声明是否放对业务域）和「命名」。
