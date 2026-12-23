# 安装包分发契约（R2 + GitHub Release）

手机版（MusicFree）、桌面版（MusicFreeDesktop）与官网下载页（musicfree.catcat.work）共用本契约。
两个 App 仓库各存一份本文件与 `scripts/release/`，内容保持一致。
改动字段或目录结构时三处要一起改；新增字段可以，改名 / 删字段 / 改语义不行。

## 发布流程

```
Release New Version（输入版本号；仅仓库拥有者，不审批）
  1. 正式版把 changelog 的 Unreleased 归到新版本标题下；改 package.json / package-lock.json 版本号，经 PR 合入 master
  2. 调用 Build（手机版 Build Android）构建该提交
  3. 调用 Publish Release → 发布 GitHub Release（tag 不存在时在该提交上创建）
                        │ 同一工作流内直接调用（GITHUB_TOKEN 发布的 Release 不会触发 release 事件）
                 Sync R2（r2-sync 环境，不审批，同一产品串行排队）
                   1. 下载 GitHub Release 附件；R2 上已有同名文件时内容必须一致，否则整次失败
                   2. 上传到 R2，经下载域名逐个取首字节（Range GET）校验可达、总长一致
                   3. 更新 <app>/<product>/latest.json
                   4. 仅正式版、且本次 tag 就是 latest.json 的 stable：确认下载页可达后，
                      经 PR 更新 release/version.json 并合入 master，再刷新 jsDelivr 缓存
                   5. 清理旧版本（失败只告警）
```

- changelog 中英双语：同一版本先写中文小节（新增 / 变更 / 修复 / 移除 / 破坏性变更），再写对应的英文小节
  （Added / Changed / Fixed / Removed / Breaking Changes）。英文可选，正式版缺英文条目时 Release New Version 只提示（`::warning::`），不拦。
  只给开发者看的改动写在「开发者 / Developers」小节，进 changelog 与 Release 说明，不进 App 的更新弹窗。
  条目正文超过中文 40 字、英文 100 字符时也只提示，不拦。
- 正式版要求 changelog 的 Unreleased 至少有一条列表条目（「开发者」小节的也算；只有开发者条目时 `changeLog` 为空数组，App 弹窗不显示更新内容）。
  手机版保留空的 `## [Unreleased]`、在下面插入 `## [x.y.z] - 日期`；桌面版把 `## Unreleased` 原地改成 `## x.y.z - 日期`。
- 版本号带 `-` 的预发布不改 changelog，条目一直留在 Unreleased，所以正式版的小节包含各个预发布的全部改动。
  预发布的 Release 说明取当时 Unreleased 的全部内容（相对上一个正式版的改动）；Unreleased 为空时用 GitHub 自动生成的。
- 中途失败：在那次运行页面点 "Re-run failed jobs"；或重新运行并填同一个版本号，package.json 已是这个版本时跳过第 1 步，
  直接构建 master 最新提交。tag 已存在（版本已发布）时拒绝。
- 想先冒烟测试再发：手动运行 Build，测过后手动运行 Publish Release 并填它的 run_id，发布的就是测过的那份产物。
  这条路不改 changelog 和版本号，要先自己在 master 上改好（预发布只改版本号）。
- 测试其他分支：Build 的 Use workflow from 选那个分支即可，release 签名包也能打。
  这类包只用于测试：Publish Release 要求那次构建的提交已在 master 上，否则拒绝。

Sync R2 也可以从 master 手动运行并填 tag：补传 / 重传某个已公开的版本。它不收草稿，
草稿要先在网页上发布，再从 master 手动运行 Sync R2。Sync R2 不再响应 `release: published`；
旧 tag（v1.0.1 及更早）的提交里仍是旧版 Sync R2，网页发布时会被触发，环境只放行 master 后它拿不到密钥、什么也不写，忽略那次失败即可。

排队中的同步被取消（例如手动取消）后不会自动补跑，需要手动重跑。
以下情况也不会自动同步，需要手动处理：在网页上改了 Release 的预发布标记（手动运行 Sync R2，标记须与版本号一致）；
要改已发布正式版 version.json 的额外下载地址（同版本不会重写，提 PR 改 master 上的文件）。

同一 tag 重发时，Publish Release 与 Sync R2 都要求同名文件内容不变（GitHub 附件比对 digest，R2 比对元数据里的 sha256），
不一致直接失败，要改就发新版本。

## 谁能触发

所有带密钥或写权限的工作流（Release New Version、Build、Publish Release、Sync R2）只有仓库拥有者能执行：
`github.actor` 与 `github.triggering_actor`（重跑者）都须是 `github.repository_owner`；手动填 run_id 发布时，
那次 Build 的发起人与每一次重跑者也要是拥有者。不再设环境审批（原 github-release 环境可以删掉）。
仓库只允许协作者开 PR，不再需要 PR gate 和自动关闭外部 PR 的工作流。

工作流里的 `if` 写在各分支自己的工作流文件里：能往分支推送工作流改动的人可以改掉它再运行。
所以 Settings → Environments 里：
- `r2-sync`（两个仓库，R2 密钥与 bot 私钥）：Deployment branches and tags 设为 "Selected branches and tags"，只放行 `master`。
- `android-release`（手机版，签名密钥）：不限分支（No restriction），这样拥有者可以在任意分支上打签名测试包。
  这依赖两点：仓库没有其他有写权限的协作者，有写权限的 GitHub App（如发版 bot）也都可信；
  以后加了协作者，要把它改回只放行 `master`。另外，选哪个分支打 release 包，就等于信任这个分支的全部构建代码
  （gradle 脚本、npm 依赖等会在有签名密钥的环境里运行），所以只构建自己信任的分支。
  发布把关：Publish Release 手动填 run_id 时，要求构建提交已在 master 上；网页上直接创建 / 发布 Release
  再手动运行 Sync R2 的路径不核对安装包来源，由拥有者自己保证附件来自 master 的构建。

## 进 master：发版 bot 开 PR

工作流写 master（版本号提交、`release/version.json`）一律走 PR，逻辑在 `scripts/release/merge-pr.sh`：
GITHUB_TOKEN 把提交推到新分支，发版 bot（GitHub App `maotoumao[bot]`）开 PR —— PR 作者不能批准自己的 PR，
所以作者与审批人是两个身份；GITHUB_TOKEN 核对改动范围后批准这一次提交、钉住提交 squash 合并，并确认合并结果已在 master 上。
与 master 冲突时关掉这次的 PR：Sync R2 以最新 master 重新生成清单（最多三次），Release New Version 直接失败、重跑即可。
其他原因失败时 PR 留着便于排查，排查完手动关掉。

- App 只给 Pull requests 读写，不给 Contents 与 Workflows，安装到两个 App 仓库。bot 的私钥只能开 PR：
  推不了分支和 tag、合并不了、改不了 Release，也触发不了工作流。
- 仓库变量 `RELEASE_BOT_CLIENT_ID`（App 的 Client ID），r2-sync 环境 secret `RELEASE_BOT_PRIVATE_KEY`（App 私钥）。
  Release New Version 的第 1 步与 Sync R2 写正式版清单时用到；Sync R2 在上传前先取一次令牌，配置不对就在动 R2 之前失败。
- 仓库 Settings → Actions → General 打开 "Allow GitHub Actions to create and approve pull requests"，并允许 squash 合并。
  master 若要求审批，人数不能超过 1，且不要勾 "Require approval of the most recent reviewable push"
  （分支的推送者与批准人都是 github-actions）。
- Sync R2 的清单分支为 `release-manifest/<tag>-<run_id>-<attempt>-<n>`，清单已在 master 上之后（含重跑）
  会关掉 bot 留下的其他清单 PR、删分支，并刷新 jsDelivr。Release New Version 的分支为 `release-prepare/<tag>-<run_id>-<attempt>`。
  工作流里 bot 的登录名写死为 `maotoumao[bot]`，换 App 时要一起改。
- 建议给 tag `v*` 加 ruleset，禁止更新与删除（bypass 只给仓库拥有者）。

正式版必须带齐下表里该产品的全部安装包，否则 Publish Release 与 Sync R2 都会失败；预发布不要求。

## 版本号

tag 为 `v` + 严格 semver（数字段不带前导 0、标识段不为空），可带预发布标识，不允许构建元数据（`+`）。
Build、Publish Release、Sync R2 的 shell 正则与脚本的 `versionFromTag` 同一口径；版本先后按 semver 优先级比较（含预发布标识）。

预发布只看版本号：带 `-` 即预发布。GitHub Release 的预发布标记由工作流按版本号设置；两者不一致时 Sync R2 失败。

## R2 目录

下载域名：`https://dl.catcat.work`（变量 `DL_BASE`），存储桶 `musicfree-dist`（变量 `R2_BUCKET`）。
存储桶与域名可由多个应用共用，每个应用占一个顶层目录。

```
<app>/<product>/<tag>/<文件名>   版本内文件，内容永不变化，Cache-Control: public, max-age=31536000, immutable
<app>/<product>/latest.json      最新版本描述，Cache-Control: public, max-age=300
```

- `app`：应用目录，本应用为 `musicfree`（Sync R2 的 `APP`）。别的应用复用这套流程时换一个目录名，
  保留与清理都只在 `<app>/<product>/` 之内进行，互不影响
- `product`：`android` | `desktop`
- `tag`：带前导 `v` 的版本号，如 `v1.0.0`、`v1.1.0-beta.1`
- 文件名与 GitHub Release 附件同名

版本内文件按 1 年 immutable 缓存，所以同一 tag 下的文件不能换内容：上传时把 sha256 写进对象元数据，
重传遇到不同内容直接失败，要改就发新 tag。

保留策略：最新的 2 个版本 ∪ 新旧 latest.json 引用的版本 ∪ 本次同步的版本（旧 latest.json 可能还在缓存里，它引用的版本晚一次同步再清理）。补传的旧版本只保留到下一次同步。
更早的版本只在 GitHub Release 上，下载页用每个文件的 `githubUrl` 兜底。

下载域名的缓存规则不要缓存 404，否则上传前被访问过的地址会在边缘节点继续返回 404（Sync R2 的校验最多等 5 分钟）。

## latest.json

```jsonc
{
  "schema": 1,
  "product": "android",                 // "android" | "desktop"
  "updatedAt": "2026-12-02T08:00:00.000Z",  // ISO 8601，含毫秒
  "stable": Release | null,             // 最新正式版
  "prerelease": Release | null          // 比 stable 新的预发布版；stable 追上后置 null
}
```

合并规则：stable 只前进不后退（同版本重传时替换）；prerelease 只在比 stable 新、且不旧于当前 prerelease 时写入。

`Release`：

```jsonc
{
  "version": "1.0.0",                   // 不带 v
  "tag": "v1.0.0",
  "publishedAt": "2026-12-01T16:00:00Z",
  "releaseUrl": "https://github.com/maotoumao/MusicFree/releases/tag/v1.0.0",
  "notes": ["【新增】……", "【修复】……"],  // 更新说明，纯文本逐条，规则同 version.json 的 changeLog
  "files": [File]
}
```

`File`：

```jsonc
{
  "name": "MusicFree-v1.0.0-arm64-v8a.apk",
  "os": "android",                      // "android" | "windows" | "macos" | "linux"
  "arch": "arm64",                      // 见下表
  "kind": "apk",                        // 见下表
  "size": 27262976,                     // 字节
  "sha256": "…",                        // 小写十六进制
  "url": "https://dl.catcat.work/musicfree/android/v1.0.0/MusicFree-v1.0.0-arm64-v8a.apk",
  "githubUrl": "https://github.com/maotoumao/MusicFree/releases/download/v1.0.0/MusicFree-v1.0.0-arm64-v8a.apk"
}
```

| 产品 | 文件名模式 | os | arch | kind |
|---|---|---|---|---|
| android | `MusicFree-v<ver>-arm64-v8a.apk` | android | arm64 | apk |
| android | `MusicFree-v<ver>-armeabi-v7a.apk` | android | armv7 | apk |
| android | `MusicFree-v<ver>-x86_64.apk` | android | x64 | apk |
| android | `MusicFree-v<ver>-x86.apk` | android | x86 | apk |
| android | `MusicFree-v<ver>-universal.apk` | android | universal | apk |
| desktop | `MusicFree-<ver>-win32-x64-setup.exe` | windows | x64 | setup |
| desktop | `MusicFree-<ver>-win32-x64-portable.zip` | windows | x64 | portable |
| desktop | `MusicFree-<ver>-win32-x64-legacy-setup.exe` | windows | x64 | legacy-setup |
| desktop | `MusicFree-<ver>-win32-x64-legacy-portable.zip` | windows | x64 | legacy-portable |
| desktop | `MusicFree-<ver>-darwin-x64.dmg` | macos | x64 | dmg |
| desktop | `MusicFree-<ver>-darwin-arm64.dmg` | macos | arm64 | dmg |
| desktop | `MusicFree-<ver>-darwin-x64-legacy.dmg` | macos | x64 | legacy-dmg |
| desktop | `MusicFree-<ver>-linux-amd64.deb` | linux | x64 | deb |
| desktop | `MusicFree-<ver>-linux-arm64.deb` | linux | arm64 | deb |
| desktop | `MusicFree-<ver>-linux-amd64.rpm` | linux | x64 | rpm |
| desktop | `MusicFree-<ver>-linux-arm64.rpm` | linux | arm64 | rpm |

不匹配上表的附件（如 `SHA256SUMS.txt`）照常上传到 R2，但不写进 `files`。
`legacy-*` 是旧版 Electron（22）构建：Windows 的给 Windows 7 / 8 / 8.1，macOS 的给 macOS 10.13～12（只有 x64）。

## 读取方

新增 kind（文件名模式）时，官网下载页要先上线识别它的版本：下载页逐个校验 `files`，不认识的文件名会让整份清单作废、退回 GitHub 兜底。
Build 每次都会产出全部安装包，所以第一个带新安装包的预发布同步到 R2 时就会触发，不用等正式版。

- 官网下载页在浏览器里读 `https://dl.catcat.work/musicfree/<product>/latest.json`（R2 已为 `https://musicfree.catcat.work` 配 CORS）；读不到时改读 GitHub API 的 latest release，再不行给 Releases 页链接。
- App 的更新检查读仓库 master 上的 `release/version.json`（经 raw / jsDelivr 等镜像）。字段：
  - `version`：正式版版本号（不带 v）；
  - `changeLog`：中文更新说明（string[]，按所在小节加【新增】等前缀（条目以该词开头时换成前缀，不重复），去掉句末的 issue 号，可以是空数组，最多 30 条、每条 200 字）。所有版本的 App 都读它，类型不能改；
  - `changeLogEn`（可选）：英文更新说明，前缀为 [New] / [Improved] / [Fixed] 等，最多 30 条、每条 400 字（英文比中文长），取自 Release 说明里的英文小节，没有英文小节时不写。
    新版 App 在界面语言不是中文（zh-CN / zh-TW）时显示它，缺失或为空时回退 `changeLog`；旧版 App 忽略它；
  - `download`：下载地址，`download[0]` 为下载页
    （仓库变量 `DOWNLOAD_PAGE_URL`，默认 `https://musicfree.catcat.work/download`），之后是手动填的额外地址，最后是 Release 页。
    App 会直接打开 `download[0]`，所以 Publish Release 与 Sync R2 都会先确认它可达；下载页上线前不要发正式版。
- gitee 镜像由 gitee 自动同步 master，不归本流程更新，同步前的短时间里会报告上一版。
- 桌面 App 的更新源里排在最前的拥有者服务器（musicfree.v1v.fun）也不归本流程更新。
  桌面 App 采用第一个报告「比当前版本新」的源：它若报告一个比用户当前版本新、但比 master 旧的版本，
  用户会看到那个旧版本的说明与链接。所以它要么不高于用户可能的当前版本（保持 0.0.8），要么停用；不要手动改成某个新版本。
