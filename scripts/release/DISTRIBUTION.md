# 安装包分发契约（R2 + GitHub Release）

手机版（MusicFree）、桌面版（MusicFreeDesktop）与官网下载页（musicfree.catcat.work）共用本契约。
两个 App 仓库各存一份本文件与 `scripts/release/`，内容保持一致。
改动字段或目录结构时三处要一起改；新增字段可以，改名 / 删字段 / 改语义不行。

## 发布流程

```
推 tag vX.Y.Z ─┐
               ├→ Build（仅仓库拥有者，不审批）
手动触发 ──────┘        │ tag 构建成功后自动排队；手动构建后手动点 Release 并填 run_id
                 Release（github-release 环境，需审批）→ 发布 GitHub Release
                        │ 同一工作流内直接调用（GITHUB_TOKEN 发布的 Release 不会触发 release 事件）
                 Sync R2（r2-sync 环境，不审批，同一产品串行排队）
                   1. 下载 GitHub Release 附件；R2 上已有同名文件时内容必须一致，否则整次失败
                   2. 上传到 R2，经下载域名逐个取首字节（Range GET）校验可达、总长一致
                   3. 更新 <app>/<product>/latest.json
                   4. 仅正式版、且本次 tag 就是 latest.json 的 stable：确认下载页可达后，
                      更新 release/version.json 直接提交到 master，并刷新 jsDelivr 缓存
                   5. 清理旧版本（失败只告警）
```

Sync R2 另有两个入口：
- 在网页上手动发布草稿时由 `release: published` 触发。release 事件读的是该 tag 提交里的工作流文件，
  tag 早于本流程合入时不会触发，手动运行 Sync R2 补同步。
- 手动触发并填 tag：补传 / 重传某个版本。请从 master 触发（r2-sync 环境只允许 master 与 tag `v*`）。

排队中的同步被取消（例如手动取消）后不会自动补跑，需要手动重跑。
以下情况也不会自动同步，需要手动处理：在网页上改了 Release 的预发布标记（手动运行 Sync R2，标记须与版本号一致）；
要改已发布正式版 version.json 的额外下载地址（同版本不会重写，直接改 master 上的文件）。

同一 tag 重发时，Release 与 Sync R2 都要求同名文件内容不变（GitHub 附件比对 digest，R2 比对元数据里的 sha256），
不一致直接失败，要改就发新版本。

正式版必须带齐下表里该产品的全部安装包，否则 Release 与 Sync R2 都会失败；预发布不要求。

## 版本号

tag 为 `v` + 严格 semver（数字段不带前导 0、标识段不为空），可带预发布标识，不允许构建元数据（`+`）。
Build、Release、Sync R2 的 shell 正则与脚本的 `versionFromTag` 同一口径；版本先后按 semver 优先级比较（含预发布标识）。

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
| desktop | `MusicFree-<ver>-linux-amd64.deb` | linux | x64 | deb |
| desktop | `MusicFree-<ver>-linux-arm64.deb` | linux | arm64 | deb |
| desktop | `MusicFree-<ver>-linux-amd64.rpm` | linux | x64 | rpm |
| desktop | `MusicFree-<ver>-linux-arm64.rpm` | linux | arm64 | rpm |

不匹配上表的附件（如 `SHA256SUMS.txt`）照常上传到 R2，但不写进 `files`。
`legacy-*` 是给 Windows 7 / 8 / 8.1 用的旧版 Electron 构建。

## 读取方

- 官网下载页在浏览器里读 `https://dl.catcat.work/musicfree/<product>/latest.json`（R2 已为 `https://musicfree.catcat.work` 配 CORS）；读不到时改读 GitHub API 的 latest release，再不行给 Releases 页链接。
- App 的更新检查读仓库 master 上的 `release/version.json`（经 raw / jsDelivr 等镜像），其 `download[0]` 为下载页
  （仓库变量 `DOWNLOAD_PAGE_URL`，默认 `https://musicfree.catcat.work/download`），之后是手动填的额外地址，最后是 Release 页。
  App 会直接打开 `download[0]`，所以 Release 与 Sync R2 都会先确认它可达；下载页上线前不要发正式版。
- 桌面 App 的更新源里排在前面的拥有者服务器（musicfree.v1v.fun）与 gitee 镜像不归本流程更新。
  App 采用第一个报告「比当前版本新」的源：这两处若报告一个比用户当前版本新、但比 master 旧的版本，
  用户会看到那个旧版本的说明与链接。所以它们要么随 master 同步更新，要么不要高于用户可能的当前版本。
