# 更新日志

本项目所有值得注意的变更都记录在此文件。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，并遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 新增

- 支持关闭状态栏歌词的文字阴影（#783）
- 支持调整状态栏歌词的横向位置（#783）
- 支持状态栏歌词自动避开前置摄像头挖孔（#783）
- 支持在音效设置里调高音量（仅 Android）（#780）
- 支持调整桌面小部件的背景不透明度（#788）

### 变更

- 优化了关闭移动网络播放后的提示，可以直接跳到设置开启（#784）
- 插件做大量计算时，界面也不会卡住了
- 插件不可用时，插件列表里会显示原因
- 推荐歌单新增「默认」分类，会先显示插件的默认推荐
- 歌曲自带下载地址时，插件取不到地址也能下载
- 安装插件不再检查适用的 App 版本
- 调整了桌面小部件的播放键和进度条配色、封面布局和歌词样式（#788）

### 修复

- 修复批量下载更高音质时，已有歌曲可能被换成更低音质的问题
- 修复暂停时调整均衡器或音效，继续播放后听到的效果和设置不符的问题
- 修复按住音效参数的滑块不动再松手，数值跳回旧值的问题
- 修复部分小米手机上输入框文字只显示一半的问题
- 修复英文界面下，本地歌曲的来源标签仍显示「本地」的问题

### 安全

- 插件不能再读写 MusicFree 自身的数据或调用内部功能

### 开发者

- 插件改在独立于 App 的 JS 运行时里执行，无法访问 App 的全局变量、Metro 和原生模块。已安装的插件最多分在 4 个运行时里，共用一个运行时的插件仍会共享全局对象。`WebSocket`、`alert` 等不再提供。
- 新增 `Buffer`、`musicfree/storage` 和 `process.ensurePluginInitialized`。存储按插件独立，值为字符串。新增的 `storage.session` 用于临时存储，实例重建时保留，更新插件或重启 App 后清空。
- Cookie 按插件独立保存，带过期时间的 Cookie 跨重启保留。升级后，原来自动保存的 Cookie 会重新获取，用户变量里填写的 Cookie 不受影响。
- `fetch` 和 XHR 也会优先使用插件设置的 `Cookie` 请求头，跨站重定向时会去掉该请求头。请求不再使用 HTTP 缓存，支持 `maxRedirects`，可通过 `res.request.res.responseUrl` 获取最终地址。
- 插件加载限时 10 秒，单段同步计算占用 CPU 超过 10 秒会被中断并重建实例，模块级变量可能丢失。卡死的插件仍可使用，插件列表会显示连续异常次数。
- 方法入参改为独立的快照，修改不会传回 App，返回值会转成纯数据。单次请求最长 120 秒，响应最大 32 MB，方法返回值按估算最大 16 MB、最深 64 层。
- `for (let …)` 循环里的闭包现在能取到每轮各自的值。手机端仍不支持异步生成器，给 `const` 重新赋值即使在不会执行的分支里也会导致插件加载失败。两端差异和完整变更清单见插件开发文档。
- 忽略插件声明的 `appVersion`，移除「忽略插件的应用版本要求」设置。0.x 兼容逻辑（探测歌单搜索类型、读取歌曲自带歌词等）改为对所有插件生效，只在缺少新写法时介入。
- 推荐歌单首次加载会用 `{ id: "", title: "" }` 调用 `getRecommendPlaylistsByTag`，与桌面版一致。不再要求插件实现 `getRecommendPlaylistTags`。
- 下载时，如果 `getMediaSource` 没有返回可下载的地址，会依次使用歌曲自带的 `source[q]`、`qualities[q].url` 和 `url`。

### Added

- Option to turn off the text shadow for status bar lyrics (#783)
- Adjustable horizontal position for status bar lyrics (#783)
- Status bar lyrics now skip around the front camera cutout (#783)
- You can now boost the volume in Sound Effects (Android only) (#780)
- Adjustable background opacity for home screen widgets (#788)

### Changed

- Clearer message when mobile data playback is off, with a button to open Settings (#784)
- The app stays responsive even when a plugin is doing a lot of calculations
- The plugin list now shows why a plugin is unavailable
- Recommended playlists now start with a Default category from the plugin
- Songs with their own download link can be downloaded even if the plugin returns none
- Plugins can be installed regardless of the app version they declare
- Updated play button and progress bar colors, cover layout and lyric styling in home screen widgets (#788)

### Fixed

- Batch downloads at a higher quality could replace an existing song with a lower-quality file
- Playback could resume with the wrong EQ or effects after changes made while paused
- Effect sliders could jump back to an old value when released after a long press
- Text in input fields was cut in half on some Xiaomi phones
- The source label for local songs still appeared in Chinese when the app was set to English

### Security

- Plugins can no longer read or change MusicFree’s own data or call its internal functions

### Developers

- Plugins now run in JS runtimes separate from the app, without access to app globals, Metro or native modules. Installed plugins share up to four runtimes. Plugins in the same runtime still share a global object. `WebSocket`, `alert` and several other globals are no longer available.
- Plugins now have access to `Buffer`, `musicfree/storage` and `process.ensurePluginInitialized`. Each plugin has its own storage, with string values. The new `storage.session` keeps temporary data across instance resets and clears it when the plugin is updated or the app restarts.
- Each plugin has its own cookie jar. Cookies with an expiration date survive app restarts. Previously saved cookies are fetched again after the upgrade. Cookies entered in user variables are unaffected.
- `fetch` and XHR now honor an explicit `Cookie` header and strip it on cross-site redirects. Requests bypass the HTTP cache. `maxRedirects` is supported, and `res.request.res.responseUrl` gives the final URL.
- Plugins have 10 seconds to load. A synchronous block that uses more than 10 seconds of CPU time is interrupted and the instance is recreated, so module-level state may be lost. Plugins that hang stay enabled, and the plugin list shows how many times in a row they have failed.
- Method arguments are independent snapshots. Changes do not propagate back to the app, and return values are converted to plain data. Requests are limited to 120 seconds and responses to 32 MB. Method return values are limited to an estimated 16 MB and 64 levels of nesting.
- Closures in `for (let …)` loops now capture each iteration’s value. Mobile still does not support async generators. Reassigning a `const` prevents the plugin from loading even in unreachable code. See the plugin development docs for platform differences and the full list of changes.
- The `appVersion` declared by plugins is ignored, and the setting to ignore it has been removed. Compatibility handling for 0.x plugins (playlist search type detection, lyrics carried by songs and so on) now applies to every plugin, but only where the newer form is missing.
- Recommended playlists first call `getRecommendPlaylistsByTag` with `{ id: "", title: "" }`, the same as on desktop. Plugins no longer need to implement `getRecommendPlaylistTags`.
- When `getMediaSource` returns no downloadable URL, downloads fall back to the song's own `source[q]`, `qualities[q].url` and `url`, in that order.

## [1.0.2] - 2026-12-20

### 新增

- 新增自研 DSP 音效引擎（仅 Android），从播放设置或播放页进入
- 支持 10 段均衡器（12 种预设）和 11 种可调的内置音效
- 支持导入、导出和分享音效包，可从文件或链接导入，也支持 APO 参数和 WAV
- 支持在 CarWith、Jovi InCar 车机上滚动显示整首歌词（#742）
- 支持投放到 DLNA 电视或音箱，保留音效和倍速（仅 Android，实验性）

### 变更

- 更新说明在条目左侧显示分类标签，条目间距也加大了。
- 调整了桌面歌词卡的字号上限，歌词可以调得更大了（#750）
- 系统均衡器换成了新的音效设置，原来的均衡器设置会自动保留
- 调整了音译歌词按钮的图标
- 调整 Android 版本号规则，Obtainium 等更新工具能识别新版本了（#749）
- 调整了 Android 桌面歌词卡的显示时机，只在应用退到后台时显示（#712）
- 优化了迷你播放条的切歌动画，左右滑动时能看到上一首或下一首的封面和歌名
- 调整歌曲「更多」菜单的布局，常用操作排在前面

### 修复

- 修复部分模拟器上全新安装 1.0.1 后应用无法启动的问题（#740）
- 修复逐字歌词中无时间戳的译文或音译遇到空行时错位的问题
- 修复网络慢时安装插件或同步订阅失败、重试也失败的问题（#731）
- 修复播放队列里有些歌点了没反应、播完一首就停住的问题（#746、#751）
- 修复平板、车机等大屏上歌词字号调到最大也看不清的问题（#750）
- 修复部分歌曲一直播放不完整或重播时提前切歌的问题
- 修复窄屏手机上英文界面部分文字显示不全或挤在一起的问题
- 修复多次恢复备份后出现多个同名歌单的问题（#762）
- 修复部分 Android 15 及以上机型自动切歌后没有声音的问题（#763）
- 修复开启「播放失败时尝试更换音源」后，遇到播不了的链接仍会停播或切歌的问题

### 开发者

- Android 的 versionCode 改为按版本号递增（400000 + 主版本×10000 + 次版本×100 + 修订号，1.0.2 为 410002），不再固定为 400011，Obtainium 等工具可识别新版本；所有架构包同号，降级不能再直接覆盖安装（#749）。
- Android 的签名测试包可以在任意分支上打；发布时要求构建提交已在 master 上。
- 补全类型前缀并去重，应用内说明不再带末尾 issue 号。
- 新增「开发者」小节，仅入更新日志和 Release，不进弹窗；纯开发者版可发版。
- 发布时对超过中文 40 字或英文 100 字符的条目发出非阻塞警告。
- 新增自研 DSP 音效引擎，Android 随包提供预编译 `.so`；音效包 `.mfeffect` 为 ZIP，内含 `manifest.json` 和 WAV 文件。
- 插件协议 `MediaSource` 新增可选字段 `loudness`（积分响度 LUFS，接收 −70～0）和 `peak`（峰值 dBFS，接收 −60～+6），`getMediaSource` 返回值与 `source[quality]` 内嵌均可提供，越界或非有限数按未知处理；目前只校验并随解析结果透传，暂无消费方。
- 官网的更新日志页改为构建时读取本仓库 changelog；master 上的 changelog 有变化或发布正式版后，自动通知官网重新部署，正式版还会把插件文档里本端的「待发布」标注换成版本号。

### Added

- In-house DSP sound effect engine (Android only), from Playback settings or Now Playing
- 10-band EQ with 12 presets, plus 11 adjustable built-in effects
- Import, export, and share effect packs from files or links, including Equalizer APO files and WAVs
- Full scrolling lyrics on CarWith and Jovi InCar car displays (#742)
- Cast to DLNA TVs or speakers on the same Wi-Fi, keeping effects and speed (Android, experimental)

### Changed

- Update notes show category tags on the left and leave more space between entries.
- The desktop lyrics card now has larger font size options (#750)
- The system equalizer is replaced by the new sound effect settings, and your EQ settings carry over
- New icon for the romanization lyrics button
- Obtainium and similar update tools can now detect new Android versions (#749)
- On Android, the desktop lyrics card now appears only when MusicFree is in the background (#712)
- Swiping the mini player now reveals the cover and title of the previous or next song
- Reorganized the song "More" menu so common actions come first

### Fixed

- The app failed to launch after a fresh install of 1.0.1 on some emulators (#740)
- Untimed translations or romanizations became misaligned at blank lines in word-by-word lyrics
- Plugin installs or subscription syncs failed on slow connections, even after retrying (#731)
- Some queued songs did not play when tapped, and playback stopped before the next song (#746, #751)
- Lyrics were too small even at max size on tablets, car displays, and other large screens (#750)
- Some songs kept stopping partway through or skipped to the next track early on replay
- Some text in the English UI was cut off or crowded together on phones with narrow screens
- Restoring the same backup more than once created duplicate playlists (#762)
- No sound after automatically moving to the next song on some Android 15+ devices (#763)
- Playback stopped or skipped on unplayable links with “Try another source when playback fails” on

### Developers

- The Android versionCode now increases with each version (400000 + major×10000 + minor×100 + patch, so 1.0.2 is 410002) instead of staying at 400011, so Obtainium and similar tools detect updates. All ABI builds share one code; downgrades can no longer be installed over a newer version (#749).
- Release-signed Android test builds can run on any branch; publishing requires the build commit to be on master.
- Tag every entry, dedupe type words, and drop trailing issue refs from in-app notes.
- Add Developers section: changelog and GitHub Release only, not app dialog; dev-only releases work.
- Warn without blocking release when entries exceed 40 Chinese or 100 English characters.
- The in-house DSP engine ships as a prebuilt Android `.so`. `.mfeffect` packs are ZIPs with `manifest.json` and WAV files.
- Plugin protocol: `MediaSource` gains optional `loudness` (integrated LUFS, accepted −70 to 0) and `peak` (dBFS, accepted −60 to +6), from `getMediaSource` or embedded `source[quality]`. Out-of-range or non-finite values count as unknown. For now they are only validated and carried through resolved sources; nothing consumes them yet.
- The website changelog page is now built from this repo's changelog. Changelog changes on master and stable releases notify the site to redeploy; a stable release also turns this platform's "unreleased" badges in the plugin docs into the version number.

## [1.0.1] - 2026-12-06

### 新增

- 支持插件提供的逐字歌词，歌词页的当前句随播放逐字高亮。
- 歌词页新增「音译」开关，位于歌词区右下角，仅在当前歌曲有音译时出现，可显示插件提供的音译，默认关闭。
- 伴唱（和声）歌词以更小、更淡的文字显示。
- 支持通过 `musicfree://install` 链接或用 MusicFree 打开 `.js` 文件安装插件，安装前会先确认。
- 从单曲「更多」菜单选择「添加到歌单」时，已包含该歌曲的歌单会打勾并置灰，点按会提示「歌曲已在歌单中」。

### 变更

- 歌词页的「翻译」开关从歌词工具栏移到歌词区右下角，当前歌曲没有译文时由置灰改为隐藏。
- 插件协议新增结构化歌词字段。插件可通过 `env.capabilities.structuredLyric` 判断客户端是否支持结构化歌词。
- 输入版本号后，可一键整理更新日志、更新项目版本号，并构建和发布新版本。
- Issue 连续 60 天无活动时会被标记为 stale，再过 14 天仍无活动则自动关闭。
- JS 打包从 React Native CLI 改为 Expo CLI，Android 和 iOS 构建均使用 `expo export:embed`。本地调试先运行 `npm start`（`expo start`），再另开终端运行 `npm run android` 或 `npm run ios`。
- 应用更新弹窗按界面语言显示更新说明：简体中文和繁体中文界面显示中文，其他语言界面显示英文。该版本没有英文说明时，显示中文。

### 修复

- 修复为 0.6.x 编写的插件在 1.0.0 中无法加载或部分功能不可用的问题，歌单搜索、歌词、推荐歌单和详情现可正常使用。
- 修复从 0.x 升级后，旧版下载的歌曲以整串文件名显示且未标为「已下载」的问题，启动时会自动迁移为新版下载。
- 修复 WebDAV 账号密码正确时「测试连接」仍提示「连接失败：other」的问题，连接测试、备份上传和从 WebDAV 恢复现已恢复正常。
- 修复 TalkBack 和 VoiceOver 在设置页、「管理扫描范围」的「过滤小于 60 秒的音频」和「悬浮歌词」设置中重复聚焦开关的问题，现在每行只聚焦一次，读屏会报出开关及其开 / 关状态，双击即可切换。
- 修复本地音乐中的歌曲播放失败时没有提示的问题，现在会提示可能的原因，并说明找不到文件时可重新扫描。
- 修复从 0.6.x 升级到 1.0.0 后，在旧版通过「本地音乐 → 导入」加入歌单且从未播放过的本地歌曲点击无反应的问题，这些歌曲现在可以正常播放，歌词和封面也能照常读取。
- 恢复歌手详情页的批量操作：点单曲列表右上角的「批量管理」，可多选已加载的单曲，批量加入歌单、设为下一首播放等。
- 修复设置替代插件后只有播放会使用它的问题，下载时也会通过替代插件获取音源。
- 修复 Android 下载歌曲时通知栏只显示两行「MusicFree」的问题，下载通知现会显示进度条和「百分比 · 已下载 / 总大小」，多首同时下载时显示合计进度，总大小未知时显示不确定进度条和已下载大小。
- 修复下一首歌曲的音源预先获取失败后无法播放的问题，点击「下一首」或当前歌曲播完自动切歌时，现会重新获取一次音源。
- 修复从 0.6.x 升级到 1.0.0 后部分歌词无法显示的问题，现在会优先显示旧版上传的歌词和翻译，沿用旧版歌词关联并支持清除；插件未提供歌词时，也能读取已下载歌曲的同名 .lrc 文件或内嵌歌词。
- 修复歌词很长（数千行）时歌词页打开缓慢、播放时卡顿甚至闪退的问题。
- 修复 0.x 下载的歌曲中，文件名含 `#` 或 `%` 的歌曲在 1.0.0 中无法播放的问题。现在这些歌曲可以正常播放，同名 .lrc 文件和内嵌歌词也能照常读取（[#727](https://github.com/maotoumao/MusicFree/issues/727)）。
- 修复自 1.0.0 起插件详情页「使用说明」中粗体、斜体等文字样式嵌套过深可能导致报错或崩溃的问题，常见嵌套照常显示，过深处保留全部文字和外层样式，省略图片。
- 修复插件详情页「使用说明」中的 Markdown 表格在 1.0.0 中被挤成一行带 `|` 的文字的问题（0.x 中可正常显示）。现在表格有表头底色，列按分隔行指定的方式对齐，宽表可横向滚动（[#729](https://github.com/maotoumao/MusicFree/issues/729)）。

### Added

- Add support for installing plugins from a `musicfree://install` link or by opening a `.js` file with MusicFree. The app asks for confirmation before installing.
- When you choose "Add to playlist" from a song's "More" menu, playlists that already contain the song are checked and grayed out. Tapping one shows "Already in this playlist".

### Changed

- Enter a version number to update the changelog and project version, then build and publish the release, all in one step.
- Issues are marked stale after 60 days of inactivity and automatically closed after another 14 days of inactivity.
- Switch JS bundling from React Native CLI to Expo CLI. Android and iOS builds now use `expo export:embed`. For local debugging, run `npm start` (`expo start`), then run `npm run android` or `npm run ios` in a separate terminal.
- The app update dialog now shows release notes in Chinese when the interface is set to Simplified or Traditional Chinese, and in English for all other languages. If a release has no English notes, the dialog shows the Chinese notes.

### Fixed

- Fix plugins written for 0.6.x failing to load or losing some functionality in 1.0.0. Playlist search, lyrics, recommended playlists and playlist details now work.
- Fix songs downloaded in 0.x showing their full filenames and missing the "Downloaded" label after upgrading. The app now migrates older downloads at startup.
- Fix "Test connection" reporting "Connection failed: other" even with the correct WebDAV username and password. Connection tests, backup uploads and restores from WebDAV now work.
- Fix TalkBack and VoiceOver focusing switches twice in Settings, on "Filter audio shorter than 60 seconds" under "Manage scan range", and in Floating Lyrics settings. Each row now receives focus once. The screen reader announces the switch and whether it's on or off, and you can double-tap to toggle it.
- Fix playback failures in Local Music going unreported. The app now explains the likely cause and suggests rescanning when the file can't be found.
- Fix taps having no effect after upgrading from 0.6.x to 1.0.0 on local songs that were added to playlists via "Local Music → Import" in the old version and had never been played. These songs now play, and their lyrics and cover art load as usual.
- Restore batch actions on the artist detail page. Tap "Batch manage" in the upper-right corner of the song list to select multiple loaded songs and add them to a playlist, queue them to play next, and more.
- Fix downloads ignoring the configured fallback plugin. Downloads now also use it to get an audio source.
- Fix Android download notifications showing only two lines of "MusicFree". They now show a progress bar, percentage, and downloaded and total sizes. Simultaneous downloads show combined progress. When the total size is unknown, the notification shows an indeterminate progress bar and the amount downloaded.
- Fix the next song failing to play if its audio source couldn't be fetched in advance. The app now retries once when you tap "Next" or when the current song ends and playback advances automatically.
- Fix some lyrics missing after upgrading from 0.6.x to 1.0.0. Lyrics and translations uploaded in the old version now take priority, and existing lyric associations are preserved and can be cleared. When a plugin provides no lyrics, the app can also read matching .lrc files or embedded lyrics from downloaded songs.
- Fix songs downloaded in 0.x with `#` or `%` in their filenames failing to play in 1.0.0. These songs now play normally, and their matching .lrc files and embedded lyrics load as usual ([#727](https://github.com/maotoumao/MusicFree/issues/727)).
- Fix errors or crashes since 1.0.0 when text styles like bold and italics are nested too deeply in a plugin's "Usage guide," with ordinary nesting keeping its formatting and deeper levels showing all text in the outer style and omitting images.
- Fix Markdown tables in the plugin detail page's "Usage guide" collapsing into a single line of text with pipes (`|`) in 1.0.0, after displaying correctly in 0.x. Tables now have shaded headers, columns align as specified by the separator row, and wide tables scroll horizontally ([#729](https://github.com/maotoumao/MusicFree/issues/729)).

## [1.0.0] - 2026-12-02

### 新增

- 新增桌面小部件（Android），提供 4×1 迷你播放条、2×2 封面方块、4×2 标准播放器（带进度条和收藏）与 4×3 歌词卡（显示当前句和下一句）。四种小部件都显示当前歌曲，支持播放 / 暂停。迷你播放条、标准播放器和歌词卡还可切到上一首 / 下一首，标准播放器和歌词卡的收藏状态与播放通知同步。点封面或歌名可进入正在播放页。没有当前歌曲时，点一下小部件即可打开应用。应用被系统清理后，小部件仍显示上次播放的歌曲，点按可打开应用。在「设置 → 桌面小部件」可选择背景跟随系统或封面取色。小部件文字跟随系统语言。
- 恢复「允许与其他应用同时播放」开关（设置 → 播放），默认关闭，沿用旧版设置，切换后即时生效。
- 歌单等详情、本地音乐与已完成下载的歌曲列表新增「定位当前播放歌曲」按钮：滚动后，若当前歌曲在列表中但不在可视区域，可点按钮直接回到该歌曲。
- 新增错误兜底：应用出现渲染崩溃时不再白屏，而是显示一个错误页，可一键复制包含版本、页面、调用栈与已启用插件的完整报告发给开发者；未捕获的异常会记录到错误日志，不额外弹出通用提示，系统原有异常处理不变。最近 10 条记录可在「关于 → 错误日志」查看、逐条复制或清空。报告不含歌单内容与搜索历史；插件的账号信息会在复制前尽力抹去，但若插件把它写进了错误文本仍可能残留，故页面上也标了提醒，发送前可先看一眼。
- 搜索历史支持逐条删除，不必再为清理一条记录清空全部历史。
- 订阅源管理的行菜单支持复制订阅链接，便于迁移、分享与排查问题。
- 可从系统文件管理器（Android）或「打开方式」（iOS）选择 MusicFree 打开音频文件，打开后直接播放所选文件并进入正在播放页。
- 新增「音效」均衡器（Android，设备支持时可用）：从正在播放页封面区的「音效」入口进入，对全部播放即时生效。可开关均衡器、套用设备提供的系统预设（如标准、古典、流行、摇滚），或手动拖动各频段增益（以 dB 计）；手动调整后自动转为「自定义」，套过预设也可点「自定义」切回上次手调的曲线（没手调过则各频段为 0），点「重置」将各频段归零。均衡器关闭时，拖动频段或选择预设、自定义会自动开启；设置在重启后保留。
- 新增「本地音乐」（Android）：从首页「本地」区进入，授予存储读取权限（Android 11 及以上为「所有文件访问」）后手动开始扫描设备中的音频，可按全部曲目或文件夹/专辑/歌手浏览（文件夹/专辑/歌手概览与详情页顶部显示各自代表曲的封面）、按标题/歌手/添加时间/时长排序并播放，点开某个文件夹/专辑/歌手查看、播放并将其中曲目整体加入歌单。扫描以全屏进度显示已找到数量，随时可取消（会二次确认，已扫到的结果保留），再次扫描做增量更新；有音乐库后可从「更多」菜单重新扫描或清空本地音乐库。「管理扫描范围」可选择扫描整个设备或仅指定文件夹、设置排除目录，并过滤过短（小于 60 秒）或体积过小的音频；添加目录经应用内文件夹浏览器（带面包屑逐级导航）选择，保存后回到扫描控制台再开始扫描。「下载完成后加入本地音乐」位于「设置 → 下载」，默认开启；关闭后不再自动加入新下载，扫描收录仍由扫描范围决定，下载记录与文件本身不受影响。单曲「更多」菜单可加入歌单、从本地库移除（下次扫描会重新加回），或经确认永久删除设备上的原文件。缺歌手信息的曲目显示为「未知歌手」。
- 点击播放通知即可打开应用。
- 新增单曲「更多」面板：在最近播放、搜索结果的歌曲行点「⋮」，或在正在播放页点封面区的「更多」，打开单曲操作——顶部一排快捷动作依次是收藏、添加到歌单（可选本地歌单 /「我喜欢」，也可当场新建）、下一首播放、分享；下面包括来源 / ID / 歌手 / 专辑（点一下复制该项）、查看评论、加入播放队列、下载。从最近播放打开时可「从历史移除」，从本地歌单打开时可「从歌单移除」，从本地音乐打开时可「从本地库移除」，设备上的音乐文件还可「删除文件」。
- 正在播放页封面区的「收藏」按钮已接入：点按即时收藏 / 取消收藏当前歌曲，收藏后图标填充并高亮。
- 正在播放页在歌手一行显示当前歌曲的音源（平台）标签。
- 新增「导入单曲 / 导入歌单」：在首页歌单区右上角「⋮」菜单，或在支持导入的插件详情里，粘贴分享链接或 ID，即可把外部单曲 / 歌单解析后加入歌单（选现有歌单或当场新建）。从首页进入时会先让你选用哪个插件来解析（只有一个支持时直接用）；输入框会一并列出该插件支持的链接格式（若插件提供）。
- 新增「编辑歌单信息」：在歌单详情页右上角「⋮」菜单选「编辑信息」，进入独立页面修改本地歌单的名称（最长 120 字）、简介（最长 2000 字）与封面。封面可从系统文件选择器换成自定义图片，或恢复为自动封面（跟随歌单内歌曲）；「我喜欢」歌单名称固定、不可修改。存储暂时不可用时页面转为只读并在顶部提示。新建歌单时名称同样最长 120 字。
- 新增「多选」：在歌单、专辑、榜单等详情页点「多选」，在「最近播放」页右上角「⋮」选「批量管理」，或在「本地音乐」的「全部」页点「多选」，进入独立的多选页，勾选任意多首歌曲后可批量「下一首播放」「加入歌单」或「下载」，顶部可查看已选数量并一键全选 / 取消全选。本地歌单还支持拖动把手调整曲目顺序（松手即生效），以及把选中曲目从歌单移除；「最近播放」可批量移出播放记录；「本地音乐」可批量从本地库移除（下次扫描会重新加回、不动物理文件）（以上移除前都会二次确认）。插件来源的歌单 / 专辑 / 榜单为只读，仅提供上述批量操作。「下载」按钮暂未开放。
- 新增「查看评论」：在单曲「更多」面板或正在播放页封面区点「评论」，打开该歌曲的评论页，滚动到底自动加载下一页。评论显示头像、昵称、正文、时间、归属地与点赞数，长评论折叠为 6 行并可「展开全文」，有回复的评论可展开查看回复。评论由音源插件提供，只能浏览、不能发表；当前音源不支持评论时入口置灰。
- 新增「备份与恢复」：从侧边抽屉进入，点「导出备份」打开面板，可直接「保存到下载」或「上传到 WebDAV」；面板里还有一条「备份内容」，默认全部备份，需要时可只勾选歌单、收藏歌单、插件、歌曲配置信息、设置中的几项（至少留一类）。备份是一个 `.json`，存到默认下载路径时文件名带导出时间，上传 WebDAV 则固定存放于 `/MusicFree/MusicFreeBackup.json`。WebDAV 需先在「WebDAV 连接」里填服务器地址与账号密码，可测试连接；地址不是 HTTPS 时会提示凭据与备份内容将明文传输。「保存到下载」可导出任意大小的备份。当前版本恢复时会拒绝超过 64 MiB 的备份文件，包括本机导出的备份。「上传到 WebDAV」时，超过 64 MiB 会提示并停止上传。未超过 64 MiB 但曲目较多时，只会提示其他设备或旧版本可能读不了。点「恢复备份」可从本机文件、WebDAV 或链接读取备份，读出来先弹出确认面板列出备份来源、备份时间与备份里实际有的内容。每类内容默认全选、可按需取消（至少留一类），并可选择歌单是「追加到现有歌单」还是「替换现有歌单」（替换会先清空对应内容、需二次确认），确认后才写入。本地曲目仅可在同一安装中恢复。恢复顺利时只提示一句，有内容没恢复上时会进入「恢复结果」页逐项交代歌单、收藏歌单、插件、歌曲配置信息、设置各自的结果与计数。
- 新增「悬浮歌词」（Android）：在正在播放页的歌词工具行开启（首次需按提示授予悬浮窗权限），在其它应用之上显示歌词。默认形态是「桌面歌词卡」——左上角是应用图标（点一下回到正在播放页）、右上角是关闭按钮，中间两行居中显示歌词，下面一行依次是锁定、上一首、播放 / 暂停、下一首、设置。卡片可上下拖动，位置会记住；一段时间不碰它，除歌词外的按钮会淡出，再碰一下即恢复（开启读屏时不自动淡出）。点「设置」在卡片下方展开一条色带和五档字号，随手就能调；背景透明度在应用内的「悬浮歌词」设置里调整。点「锁定」后卡片不再接收触摸，可以直接点到它下面的桌面图标；此时从播放通知的歌词按钮或应用内的「悬浮歌词」设置解锁。
- 悬浮歌词新增第二种形态「状态栏条」（Android）：在「悬浮歌词」设置里的「形态」切换。它显示单行歌词，宽度跟着文字走、不占满整行，默认没有背景只有文字，**完全不接收触摸**——底下的应用照常点。因为不能拖，位置改在设置里调：三个快捷档（顶部 / 中部 / 底部，默认贴近顶部）加一条纵向微调。字号、背景透明度与桌面歌词卡各自独立，互不影响；两种形态互斥，同时只显示一种。
- 播放通知（Android）新增「收藏」与「桌面歌词卡」两个按钮，分列播放控制两侧（通知展开时可见）：左侧心形按钮即时收藏 / 取消收藏当前歌曲，已收藏时图标填充；右侧按钮开关桌面歌词卡，卡片处于锁定状态时它变为解锁。正在显示状态栏条时，该按钮显示为未开启，点一下会把状态栏条换成桌面歌词卡。
- 「最近播放」与「本地音乐」的「全部」页新增顶栏搜索按钮：点一下在当前列表内按歌名 / 歌手筛选（支持拼音），点结果仍按整份列表播放。列表为空时不显示该按钮。
- 恢复旧版的「处于歌曲详情页时常亮」：开启后，停留在正在播放页期间屏幕不会自动熄灭，离开该页即恢复正常息屏。旧版开启过此项的用户升级后沿用原设置，新的开关入口随设置页一并提供。
- 新增「定时关闭」：从侧边抽屉，或在任意歌曲的「更多」菜单进入，选 15 / 30 / 60 / 90 分钟或自定义时长（1 分钟至 12 小时），到点自动停止播放。面板底部的「播完整首歌后再停止」默认开启——到点时若正在放歌，会等这首放完再停，而不是拦腰切断；关掉则到点立即暂停。定时期间面板顶部显示剩余时间并可「+10 分钟」，侧边抽屉与「更多」菜单的入口同样显示剩余时间。选「不开启」即取消。面板里的操作都不会关闭面板，可以来回调整。应用退到后台或息屏时定时照常走。
- 侧边抽屉新增「退出应用」（Android）：在列表最底部、与其它入口以分隔线隔开并标为警示色，点一下直接结束应用与后台播放，不必再去系统任务栏清理。iOS 不显示该入口。
- 侧边抽屉新增「主题」「设置」「关于」三个入口，其中「关于」一行右侧显示当前版本号；「主题」进入「外观与主题」：内置的浅色 / 深色可直接点选，也可创建自己的主题（最多 20 套），每套主题各自拥有完整配色与一张背景图；长按主题卡可编辑、创建副本、重命名或删除。新建的主题以深色为底并立即生效，想从当前这套改起就用「创建副本」。打开「跟随系统」后，可分别为日间与夜间绑定不同的主题；此时在列表里点选主题只替换当前时段那一档，不会把配好的日 / 夜配对整个撤掉。编辑主题时整屏坐在该主题的背景上实时预览：从相册选图后可直接在预览区拖动调整位置，并调节模糊、缩放、背景可见度与控件不透明度（后两者不设下限，可以让壁纸全裸，也可以让控件完全透明）；配色可逐个指定页面底、卡片、正文、次要文字、强调色、分割线等语义颜色，除页面底色外都可以带透明度——把卡片调透，自定义背景下它就不会糊成一块；状态色与派生角色收在「高级」里，派生角色没手动指定时自动跟随主色。面板上实时显示正文与背景的对比度，只提示不拦截；另有「文字自动适配背景」开关，对比度不足时给文字加一层轻微阴影。所有改动即时生效、随时可切回内置主题，重启后保留。设置了背景图后，顶栏、卡片、侧边栏与播放条会按设定的「控件不透明度」透出背景；弹窗与提示条不吃这条旋钮，默认保持不透明以便阅读（除非你自己给卡片色配了透明度，那按你设的来）。
- 新增「关于」页：从侧边抽屉进入。顶部是应用图标、名称与版本号，点版本号即可复制（报问题时用得上），旁边是「检查更新」——已是最新会直接提示，有新版则弹出版本号与更新说明，可选择首选或备用地址下载，也可跳过该版本；App 启动时会在后台尝试自动检查，每天最多访问网络一次，只有发现未跳过的新版本才弹窗，失败不打扰。往下依次是：「作者」区，除头像与名字外，有公众号 / B 站 / 小红书三个渠道（点公众号出二维码），以及「开发者的话」——作者的自述原文，内嵌二维码与扫码提示纵向排列并水平居中；「反馈」区可去 GitHub Issue 提问题，或扫码关注公众号留言；「官方渠道」区列出官方网站与代码仓库地址，便于核对来源；「开源与条款」区可查看开源许可（跳转仓库中的协议全文）、作者对二次开发者的约定，以及本应用用到的第三方开源组件清单（涵盖 JavaScript 依赖、Android 原生依赖与内置的原生库，逐条列出协议、版权声明，点开可看条款全文）。
- 正在播放页歌词工具行的「更多」新增「复制歌词」：复制当前整首歌词纯文本、不带时间戳；正在显示译文时，译文会一并复制。这首没有歌词时该项置灰。
- 歌词现在会缓存到本机：取到过的歌词下次直接读本地，离线或音源临时不可用时照样显示；确认过没有歌词的曲目一天内不再重复请求。缓存自动淘汰，无需手动清理。
- 新增「歌词缺失时自动搜索」开关（设置 → 歌词，默认关闭）：当前音源没有歌词时，会按插件顺序从其它已启用插件查找相似歌曲的歌词；自动结果不会改动手动关联或歌词编辑内容。
- 新增「使用移动网络播放」开关（设置 → 播放，默认关闭）：关闭时用移动数据不会播放需要联网的歌曲，会提示「已关闭移动网络播放」并停在当前这首，不会一首接一首往下翻。本地音乐与已下载的歌不受影响，照常播放。
- 新增「播放页默认显示」（设置 → 界面，默认封面）：可改为每次进入正在播放页时先显示歌词，仍可随时左右滑或点顶栏切换。
- 新增「启动时自动更新插件」开关（设置 → 插件，默认关闭）：开启后 App 启动时在后台静默更新已启用的插件，每天最多检查一次，失败不打扰，也不阻塞启动流程。
- 新增「缓存」设置：播放时的音乐缓存默认开启并按容量上限自动淘汰，可选择 256 MB 至 8 GB（完全退出并重新打开 App 后生效）、查看当前占用并清除音乐缓存，也可清除封面与头像的图片缓存；清理不会删除已下载歌曲。
- 新增「编辑歌词」：在正在播放页歌词工具行的「更多」里，或任意歌曲的「更多」面板里进入，打开独立的歌词编辑页。进页面会先装上这首歌当前生效的那份词（自定义的、搜索关联来的或音源自带的），可直接粘贴、修改，或从文件导入一份 `.lrc`。编辑区下方常驻一行说明当前这份词是什么状况——多少行、有没有时间轴（没有时间轴的纯文本不会随播放滚动），译文与正文行数对不上时也会提示可能错位。默认只编辑正文，需要译文时从右上角「⋮」的「添加译文」加一段，之后顶部出现「正文 / 译文」切换。清空正文再保存等于恢复默认歌词，右上角也有一步直达的「恢复默认歌词」。有未保存的改动时返回会先确认。
- 单曲「更多」面板新增「搜索歌词」与「编辑歌词」：以前只能给正在播放的歌换歌词，现在任意一首歌都可以，不必先播放它。
- 支持 m4b 有声书：可被本地音乐扫描收录，也可从系统文件管理器「用 MusicFree 打开」。
- MusicFree 可被 Android 系统、语音助手和 Android Auto 等车机识别为音乐应用。可在车机上浏览「正在播放」「我喜欢」「最近播放」并点播，每个列表最多显示 200 首。点「我喜欢」里的歌曲会用整张歌单替换播放队列，点另外两个列表里的歌曲会直接播放所选歌曲。还未在手机上打开 MusicFree 时，车机列表只显示提示，打开后会自动刷新。暂不支持在车机上搜索或语音点歌。
- 新增「显示歌词」开关（Android，设置 → 车机与蓝牙，默认关闭）。开启后，车机屏幕、蓝牙设备、锁屏和播放通知会用当前这句歌词替代歌名，第二行显示「歌名 - 歌手」。暂停、无歌词或播放纯音乐时照常显示歌名。开启后也会通过歌词字段向小米 CarWith、vivo Jovi InCar 等支持读取该字段的车机投屏系统发送当前这句歌词。

### 变更

- 将「下载完成后加入本地音乐」移至「设置 → 下载」的「使用移动网络下载」下方，移除说明文字；仍默认开启并保留已有选择，管理扫描范围页不再显示或回写此开关。
- 手机横屏与矮窗口下收紧顶栏、迷你播放条及首页入口布局，为列表留出更多空间；本地音乐分栏按实际安全区计算可用宽度，集合信息与「全部播放」随曲目列表滚动。
- 正在播放页的手机分栏布局将进度条放在封面下方并加宽，歌名、歌手与音源合为一行，为歌词留出更多高度；该形态下尝试隐藏状态栏，离开后恢复。
- 正在播放页适配手机横屏与矮窗口：封面、歌词改为分栏，播放控件随可用空间调整；本地音乐在宽屏下可并排浏览分类、集合与曲目。
- 榜单与推荐歌单的封面网格随可用宽度增加列数，手机横屏、分屏、折叠屏展开和车机上同屏可见更多；手机竖屏仍为两列。
- 可用宽度足够（约 600dp 以上）时，歌单 / 专辑 / 榜单 / 本地集合详情在手机横屏、分屏等宽而矮的窗口下也改为左右分栏：左栏是封面、标题、「全部播放」与简介，右栏是满高的曲目列表；封面随可用高度缩放并给标题留出足够宽度。窗口特别矮时「全部播放」固定在左栏顶部，始终在首屏。
- 下载队列不为空时也可修改下载目录，已开始的任务继续在原目录完成，新传输使用新目录；选择目录与恢复默认目录分别显示忙碌状态。恢复默认目录前增加二次确认，明确已有文件不会移动或删除。
- 正在播放页的强调色跟随自定义主题主色，并调整播放按钮、进度条与背景之间的对比度。
- 优化简体中文、繁体中文与英文界面文案，统一播放队列等术语，并让错误、备份恢复、下载与扫描提示更简洁准确。
- 主题编辑与悬浮歌词设置中的滑杆数值会在拖动时实时更新；颜色选择器的 Hex 输入框也会同步显示当前拖到的颜色，不再等松手后才刷新。
- 平板、折叠屏与横屏适配（第一步）：列表在宽屏下不再把一行拉满整屏，而是收窄居中，避免「左边一个小封面、中间一大片空白」；封面网格与主题卡改为按屏宽自动增减列数，屏幕越宽同屏看到越多；并修复了横屏时内容可能被刘海或挖孔挡住的问题。手机竖屏下的列数与排布与此前完全一致。
- 平板与折叠屏适配（第二步，完整版）：本条针对窗口最小边不小于 600dp 的平板与折叠屏；手机横屏的调整见上文。横屏时凡有第二栏内容的页面改为分栏——正在播放页封面与歌词并排，不再左右翻页；歌单 / 专辑 / 榜单 / 本地集合详情与歌手页把封面、简介和「播放全部」固定在左栏，曲目在右栏满高滚动；设置页左侧是分区目录、右侧只显示当前分区；插件管理左侧是列表、右侧常驻插件详情；多来源搜索时左侧是来源目录、切来源不丢滚动位。只有一列内容的页面（历史、下载、编辑、备份、关于等）在横屏坐在一张居中的纸上，两侧露出背景或壁纸，顶栏的返回键、标题与底部按钮都对齐到同一条内容线。列表行的最大宽度放宽到 840dp，正文与表单保持 680dp；平板竖屏的底部面板收窄到 560dp 居中；评论页在宽屏下补了条目分隔线。
- 「外观与主题」的主题卡角标改用图标：固定选中是对勾，跟随系统时日间是太阳、夜间是月亮，同一套主题同时绑了日夜则显示日月合一的图标。此前用「日」「夜」两个字拼接，英文下会挤成 DayNight。读屏现在也会念出绑定关系（如「深色，日间与夜间都使用」），此前只念主题名。
- 第三方开源许可面板不再显示组件收录范围说明，打开后直接展示许可清单。
- 分享海报面板改为模糊当前页面并叠加偏黑遮罩，海报与操作按钮保持清晰；Android 12 以下为避免全屏模糊拖慢设备，保留纯深色遮罩。
- 统一本地音乐、本地集合与本地歌单的排序文案和选择方式：每个选项直接说明排序方向，本地音乐不再把字段与升序 / 降序拆成两段；本地歌单新增按标题、歌手、专辑倒序，新建歌单的默认排序也可选择这些正序 / 倒序档。
- 侧边抽屉改版：每一行加上图标，并按用途分成三组、以间距区隔（插件管理·设置 ／ 主题·语言 ／ 定时关闭·备份与恢复·关于），「语言」一行右侧显示当前语言。抽屉宽度、遮罩浓度与右缘分隔线改为跟随应用主题，按压反馈改为淡入淡出。
- 歌词工具行「更多」里的「解除关联歌词」改名为「恢复默认歌词」——它说的是结果（回到音源自带的那份词），不再让用户去理解「关联」这个内部机制。

- 统一了各页面内容的左右留白，并校正边缘按钮的对齐：此前顶栏的返回 / 更多等图标、列表行右侧的「⋮」、首页歌单区的「+」与「⋮」等，因为按钮点击区带内边距而比同页文字更向内缩，现在这些图标都与文字对齐在同一条边线上（点击范围不变）。正在播放页此前用的是更宽的一档留白，现已并入统一值，其工具行也改为真正满幅。迷你播放条右侧按钮同样与左侧封面对齐。
- Toast 提示由「整条按类型填充语义色」改为「统一中性底色 + 前缀图标按类型着色」：消息文字改用常规正文色，操作按钮改用主色，四种类型（成功/错误/警告/信息）仍以图标形状与颜色区分。
- ActionSheet（条目级带标题）的标题统一为标准底部面板标题样式，与其它面板/对话框一致，不再小一号。
- 面板/对话框底部动作按钮的文字略微收小（各尺寸字号下调一档，如大号 18→16），按钮尺寸不变，视觉更匀称。
- 插件的安装与「全部更新」进度改为页顶统一提示、完成后弹结果 toast；切到其它页面再回到插件管理，进行中的进度依然保留。
- 从网络地址安装插件订阅（.json）时，提交后立即关闭输入框、安装转入后台进行，不再卡在输入框直到装完。
- 批量安装插件订阅时改为并发下载，明显更快。
- 首页歌单区在没有歌单时的空状态，由一行小字改为居中的图标加文案占位，与应用内其它空状态样式一致。
- 单曲「更多」面板：复制来源 / ID / 歌手 / 专辑后不再关闭面板，便于连续复制。
- 单曲「更多」面板重排：顶部快捷动作改为收藏、添加到歌单、下一首播放（换了图标）、分享，「加入播放队列」下移到列表中；原来的「复制 ID / 复制歌手 / 复制专辑」改为直接显示内容的「来源: …」「ID: …」「歌手: …」「专辑: …」，点任意一行即复制该内容；歌手或专辑为空时不再显示该行。「查看歌手」「查看专辑」「清除插件缓存」三个占位项不再显示。
- 单曲「更多」面板的「下载」可以用了：它不在顶部快捷条而在下方列表里，点一下按设置里的默认下载音质加入下载队列，可在「下载管理」查看进度；已下载过的歌该行改为显示「已下载」与实际音质、不再可点（想换音质请先删除文件、改设置后重新下载）。设备本地音乐与当前不支持下载的平台上，该行直接不显示。
- 歌曲列表里已下载到本机的歌，在「歌手 - 专辑」那一行末尾显示一个小对勾。搜索结果、歌单、榜单等任何列表都会显示；扫描得来的设备本地音乐不显示（它们本来就在设备上）。
- 正在播放页封面区的「下载」可以用了：点一下把当前歌曲加入下载队列；下载完成后该按钮变为绿色的「已下载」。播放的是设备本地音乐时，「下载」与「音质」两个按钮置灰（本地文件无需下载、也没有音质档可选）。
- 多选页的「下载」按钮开放：勾选多首后一次性加入下载队列，并如实告知实际加入了多少首（已下载过、已在队列中、以及设备本地音乐会被跳过）。
- 下载失败的任务不再一律显示「下载失败」，改为说明原因：网络错误、服务器返回错误、音源不可用、存储空间不足、无写入权限；仍分不出来的才显示「下载失败」。
- 复制成功的提示由「已复制」改为「已复制到剪贴板」。
- 单曲「更多」面板的动作改为连续一列，仅在危险操作（从历史 / 歌单移除）前保留一条分隔线；各底部面板的列表条目文字下调一档、行高一并收紧，列表更紧凑。
- 在歌单 / 专辑 / 榜单等详情页把整张列表「添加到歌单」时，若选「新建歌单」，名称会预填为当前集合的标题并整体选中：可直接确认沿用，也可打字整体替换。
- 弹出输入框（新建歌单、导入单曲 / 歌单、从网络地址安装插件订阅）的右侧新增清除按钮，有内容时出现，点一下清空重填。
- 首页歌单行的行高收紧，与歌单详情页里的歌曲行更接近。
- 首页「本地 / 收藏」Tab 与下方歌单列表之间增加一点间距。
- 底部面板过长时的高度上限收到约屏高八成，不再几乎顶到屏幕顶部。
- 播放列表面板的头部更规整：曲目数改小一档，不再和歌名读起来同级；右侧「循环模式 / 清空」两个按钮的内距收窄，从两块飘散的文字变成一组工具；头部与下方列表之间加了一条细分隔线，滚动时列表不再直接从标题下穿过。
- 歌词译文的显示开关合并为一个：在正在播放页歌词工具行点「翻译」，正在播放页与桌面歌词同时跟随，不再各管各的。
- 播放通知里的上一首 / 播放 / 暂停 / 下一首改用与应用内同一套图标，不再是系统默认样式。
- 播放列表面板里正在播放的那一行，现在和其它列表一样带整行浅色底，配合原有的标题高亮与跳动指示，滚动时更容易一眼找到。
- 统一应用内媒体封面的兜底：封面缺失或加载失败时，显示「中性底色 + 对应类型图标」（单曲 / 专辑用唱片、歌手用人像、歌单用列表图标，「我喜欢」用心形），覆盖列表、网格、迷你播放条、正在播放页大封面、加入歌单面板、歌单 / 专辑 / 合集详情页等。此前部分位置会留白或显示一张通用兜底图，现在都能一致回退到语义图标（封面 URL 加载失败同样兜底）。
- 无封面（或封面链接失效）的歌曲在通知栏 / 锁屏 / 蓝牙 / 车机的封面区，现显示占位（中性底 + 唱片图标，随系统深浅切换），不再是系统默认空白。
- 未设自定义封面的歌单，其自动封面改为取「最近加入的、有封面的那首歌」的封面；此前只取最近加入的那一首，若它恰好没有封面就会回退成占位图标。
- 歌单 / 专辑 / 榜单等详情页封面底部熔进背景的渐隐、以及歌手页封面的遮罩，过渡更平滑柔和——消除了此前肉眼可见的分层 / 色带与生硬边界；详情页浮层顶栏的暗色遮罩也更柔和，滚动歌手页时不再叠出突兀的深色块。
- 安装包体积减小约 6 MB（arm64 版由 31 MB 降到 25 MB），各架构均有相近幅度的缩减。
- 搜索页「搜索历史」区的纵向间距重排：上方留白收紧、标题与下方历史词更贴近，整块不再显得浮在页面上部；历史词的行距略微加大，相邻两行的点击区不再重叠。
- 确认 / 提示对话框（如删除前的二次确认）的底部按钮改用标准尺寸，文字更清晰、点击区域更大；说明文字补上行高，多行文案不再挤成一团。
- 播放列表面板的歌曲行收紧（行高 56 → 48），同样高度下能多看到约一行半，点击区域仍满足触达要求。
- 「悬浮歌词」设置里的「开启」「锁定」两行改为整行可点，三行（含「文字颜色」）统一为设置项样式并带按压反馈，不必再精准点中右侧的开关。
- 设置里原先的一个「检查插件版本兼容性」开关拆成两个，各管一件事：「允许旧版本插件覆盖新版本插件」只影响安装时要不要拦住装回旧版本；「忽略插件的 APP 兼容性要求」决定插件声明的适配版本与当前应用不符时是否仍然启用。此前一个开关同时控制两者，想装回旧版本就不得不连兼容性检查一起关掉。两个开关默认都关闭。
- 「忽略插件的 APP 兼容性要求」改后立即生效：因版本不符而被停用的插件当场恢复可用，不必重启应用。
- 播放历史上限改小后立即生效：多出来的记录当场从「最近播放」中移除，不必再等下一次播放才收敛。
- 设置里的「任务间隔」改为限制新任务的**开始频率**：同一个间隔内最多开始「最大同时下载数」那么多首。此前它是「相邻两首之间隔这么久」，只要单首下载比间隔快，同时下载数就永远上不去。档位同时调整为不等待 / 1 秒 / 3 秒 / 5 秒 / 10 秒（默认仍是不等待）。注意两项设置是取严的：单首下载较快时，同时下载数仍可能达不到上限，设置项说明已写明。
- 下载管理页的任务状态说得更准：正在获取音源的任务显示「正在获取音源」并计入「进行中」（此前它们和真正在排队的一样显示「排队中」，看起来像并发设置没生效）；因任务间隔而等待的那一条显示「等待任务间隔结束」。
- 超过 64 MiB 的备份在上传到 WebDAV 前就会提示，不再覆盖服务器上已有的备份。
- 插件更新优先使用插件自己声明的更新地址，取不到时再回退到当初的安装地址（镜像），插件作者迁移地址后可正常更新。
- 列表、播放条与正在播放页减少了切歌和播放进度带来的无谓刷新，滑动与切歌更流畅。
- 底层框架升级到 React Native 0.88 与 Expo SDK 58，Android 以 SDK 37 编译。插件可 `require` 的 axios 升级到 1.21.1，修复安全问题；其余第三方库（如 cheerio、crypto-js、dayjs 等）与注入的 `URL` 版本保持不变。插件可能感知的差异：`axios.VERSION` 变为 `1.21.1`，响应（含 `error.response`）新增 `duration` 字段，自定义 adapter 返回的同名字段会被覆盖，少数错误的 `error.stack` 末尾多出「Caused by:」段，默认请求头分组（如 `defaults.headers.common`）须为普通对象或 AxiosHeaders，设置了 `onDownloadProgress` 时同一节流窗口内的最后一次下载进度可能不交付（请求结果不受影响）；另有少量边角行为调整：循环引用的 `params` 改抛 `ERR_BAD_OPTION_VALUE`、拦截器 `clear()` 后 id 不归零、`formToJSON` 对稀疏下标的处理、请求方法别名（如 `axios.get`）改为异步函数。

### 修复

- 修复删除歌曲本地文件（含在歌单、本地音乐或系统文件管理器中删除后重新扫描）后，部分歌曲仍残留「已下载」标记的问题。
- 修复插件显式设置的 `Cookie` 请求头在二次请求时被系统原生 Cookie 存储覆盖，导致部分依赖 Cookie 鉴权的音源首次请求后失效的问题。
- 修复部分已下载歌曲移动并重新扫描后仍使用在线音源，或在本地列表播放失败后跳过的问题。
- WebDAV 备份统一直接写入固定文件，兼容坚果云等不支持 MOVE 覆盖已有文件的服务；不再创建远端临时文件或保留多版本备份。
- 修复从链接恢复备份时，取消后仍占用操作状态、阻止后续备份的问题；降低本机文件与链接恢复大备份时的内存峰值。
- 修复已恢复但尚未安装音源的歌曲配置再次备份时遗漏、恢复插件顺序重启后改变，以及部分歌曲导出字段不完整的问题。
- 恢复插件前显示插件与订阅来源并要求确认信任；旧备份缺少创建时间时显示「备份时间未知」。
- WebDAV 恢复始终校验实际文件大小；修复部分 Digest 认证失败时上传或发布被误报为成功的问题。认证、权限、远端路径、限流、配额和不支持的操作分别提示原因，并记录不含凭据的请求诊断，连接配置补充应用授权密码提示。
- 修复正在播放页滑动歌词时，右侧定位时间可能超过歌曲总时长的问题；时间提示与实际跳转均限制在歌曲时长范围内，总时长未知时暂不显示定位入口。
- 修复关闭「播放失败时停止播放」后，连续失败 5 次仍会强制停止的问题：现在会继续尝试当前播放队列中尚未失败的歌曲，全部失败后才停止；同一首重复报错不重复计数，成功播放或主动重新播放后重新统计，切歌等待最长 4 秒。
- 修复部分旧 MP3 标签在本地音乐中显示乱码的问题（Android）：扫描时按应用语言尝试修复错误声明的文本编码，旧缓存与语言切换后的标签会在下次扫描时重新读取；仅修复读取结果，不修改音频文件。
- 修复弹层遮罩可能让拖动手势穿透到底层滑杆或进度条的问题，弹层退场期间也会继续拦截触摸。
- 修复 WebDAV 服务器无响应时备份操作长时间停留在加载中的问题，增加超时提示与取消处理，离开页面后不再继续弹出恢复确认。
- 修复部分歌词因换行格式、时间标签间空白或时间戳与正文分行而显示空行、残留时间戳的问题；正文后的合法时间戳会拆成下一句，普通方括号文字保留，译文使用相同解析规则。
- 本地歌单详情加载失败时会记录捕获到的错误，可在「关于 → 错误日志」复制报告协助排查；原有失败提示和重试行为不变。
- 修复歌曲封面字段格式异常时，旧歌单可能加载失败、批量加入或收藏可能在实际写入后仍提示失败的问题；无效封面不再阻断歌单操作，显示时回退为占位图标，歌曲原始字段保持不变。
- 修复长时间后台播放后重新打开应用时，界面会短暂无响应、并停留在切到后台那一刻的播放状态的问题。此前只收敛了播放引擎往应用里推送进度的频率，但界面状态在后台仍按每秒两次的节奏更新，而系统在应用不可见时并不会把这些更新真正画到屏幕上、只是一直攒着，回到前台时一次补完——攒得越久卡得越久。现在应用不可见时只保留最新的一份状态，回到前台一次性呈现；后台放多久都不再影响。桌面歌词、播放进度的记录与恢复不受影响，后台照常工作。
- 修复 Android release 包中保存或分享歌曲海报会提示操作失败的问题，并让分享图片的媒体类型与实际文件格式保持一致。
- 修复本地音乐按时长排序时，未知时长会被当作最短、带来源声明的下载歌曲可能按插件声明时长而非文件实测时长排序的问题；现在优先使用文件的实测时长，未知时长始终排在末尾。
- 修复「最大同时下载数」设置不生效、任务实际总是一首一首下载的问题。此前每首歌获取音源那一段是排队进行的，一首歌往往在下一首的音源还没取到时就已经下完，于是并发数怎么设都填不满；现在多首歌可以同时获取音源，并发能真正跑到设定的上限。顺带修好两处相关问题：某个音源卡住时不再拖住整个下载队列（此前最长可卡住 30 秒），以及在下载过程中调高同时下载数时会立刻补上新任务。
- 修复恢复已暂停的下载时，任务会从「进行中」瞬间跳到「排队中」再跳回来的问题。现在正在获取音源的任务留在「进行中」并显示「正在获取音源」。
- 修复删除已下载文件时，若删的正是当前播放的歌，会把它从播放队列移除并自动跳到下一首的问题。现在删除下载副本只删文件，歌曲仍留在队列里，之后播放会尝试改用在线音源；只有设备本地音乐（文件即歌曲本体）删除后才会移出队列。
- 修复下载失败后（如断网时）点顶部刷新重试可能导致应用闪退的问题。
- 修复插件管理页顶部进度提示（安装 / 更新 / 同步插件时）左侧加载图标偏左凸出、未与下方插件列表对齐的问题，现加载图标对齐到列表行的序号列、文案对齐到插件名列。
- 「最近播放」页底部现在也会显示迷你播放条，与首页、榜单等页面保持一致（此前该页缺少播放条，无法在页内直接控制当前播放）。
- 修复迷你播放条在缓冲时加载图标静止不转的问题，现与其它加载指示一致做匀速旋转。
- 修复播放过程中 App 被系统回收或异常退出后，重新打开可能从当前曲开头恢复、丢失播放进度的问题：播放位置现每 3 秒自动记录一次，最多只回退几秒。
- 修复恢复备份后，备份里的关联歌词全部失效、仍显示原曲自带歌词的问题。
- 修复只有正文带时间轴、译文是纯文本时译文完全不显示的问题。现在只要有一轨没有时间轴，就按行号逐行对应（两轨都有时间轴时仍按时间戳精确匹配）。
- 固定 Toast 消息文字的行高，减少不同设备字体度量造成的图标与文案垂直对齐偏差。
- 修复 Toast 进场时阴影先于卡片满强度闪现的问题（Android 高程阴影现随内容一起淡入）。
- 修复开关圆钮略微偏下、未垂直居中的问题，并将圆钮收小、四周留白改为均等。
- 统一底部面板的滚动条位置：可滚动面板的滚动条现贴面板边缘显示，不再内缩贴着内容（此前部分面板不一致）。
- 修复冷启动恢复上次播放（暂停态）时，进度条总时长显示为 00:00、滑块卡在最左的问题：现会记住并恢复上次曲目时长，无需按播放即显示正确进度。
- 修复「加入歌单」时，若歌曲已存在于目标歌单仍误报「已加入」的问题，现会正确提示歌曲已在歌单中。
- 修复在歌单 / 专辑等详情页点「搜索」时，界面先卡住约一秒才跳转的问题：现在点按即刻开始跳转，歌曲列表在进场动画结束后随即出现。
- 修复播放列表里逐首移除歌曲时，队列很长会明显卡顿的问题：移除后列表即时更新，队列的保存改为合并处理。
- 修复在后台播放时，遇到无法播放的歌曲不会自动跳到下一首、要回到应用界面才继续的问题。
- 修复搜索框的提示文字过长时（如在名字很长的歌单里搜索）折成两行、被输入框裁掉半截的问题，现单行显示、超出部分以省略号收尾。
- 修复「全部播放」操作条上下留白不等（上方约为下方三倍）、整条看起来偏下的问题，现上下等距；该条在本地音乐「全部」以及歌单 / 专辑 / 榜单等详情页共用，整条占位高度不变。
- 修复随机播放模式下，从歌单 / 专辑 / 榜单 / 搜索结果 / 本地音乐点单曲播放时，播放列表仍是原顺序、后续也按顺序播的问题：现会随机打乱队列，点中的那首照常起播。
- 修复在随机播放下关闭应用、重新打开后切回顺序播放，播放列表停留在上次的乱序、无法还原原始顺序的问题。
- 修复蓝牙耳机、通知栏在暂停一段时间（尤其是息屏后）按上一首 / 下一首无效的问题；暂停时划掉任务后再用耳机恢复播放，通知栏会一并恢复。
- 修复用耳机、通知暂停或拔出耳机后修改默认音质，歌曲会自己重新开始播放的问题；修复 App 内暂停后用耳机恢复，遇到音源失效不再自动跳到下一首的问题。
- 修复当前歌曲已从播放队列移除时，上一首 / 下一首没有反应的问题。
- 修复通知栏、车机等控制器有时缺少上一首 / 下一首按钮的问题。
- 修复音质自动降级或「播放失败时尝试更换音源」后，缓存混用导致杂音或无法播放、且重启后仍不恢复的问题。
- 修复关闭「使用移动网络播放」时快速切歌，可能误撤下一首预加载或错误地连续跳歌的问题。
- 修复歌词插件长时间无响应时歌词一直显示加载中的问题；使用音源自带歌词且开启「歌词缺失时自动搜索」时，超时会转去其他插件查找。修复保存自定义歌词失败时可能丢失原有歌词的问题。
- 修复选择均衡器预设后立即调整单个频段，实际音效与界面不一致的问题。
- 修复「播放失败时尝试更换音源」按别名搜到的结果被漏掉、超长歌名可能导致卡顿的问题。
- 修复插件返回的歌名、歌手、封面等字段格式异常时，列表、播放条或详情页整页崩溃的问题。
- 修复弹出的面板或对话框在显示内容时出错导致整个应用进入错误页的问题，现在只关闭出错的那一层并提示操作失败。
- 修复编辑歌词、编辑歌单信息保存失败后已输入内容丢失的问题：保存失败会留在当前页，可再次保存；歌单名称已保存而封面失败时会单独提示。恢复默认歌词不再等待联网取词。
- 修复评论或推荐歌单某页为空时一直转圈、无法继续加载的问题。
- 修复同一榜单出现在多个分组时榜单页显示错乱的问题。
- 修复在不支持跳转的音源上拖动进度条后，进度条停在拖动位置不动的问题。
- 修复面板关闭动画中按返回键没有反应、下层面板未关闭的问题。
- 修复切换语言后，部分筛选标签、歌词状态与歌手缺省名称仍显示旧语言的问题。
- 修复手机横屏等矮窗口下，颜色选择面板底部控件够不着、长正文对话框按钮被挤出屏幕、歌词搜索与播放队列面板底部被截断的问题。
- 修复从 0.x 版本升级后歌单自定义封面丢失的问题，启动后会自动找回。
- 修复覆盖（替换）恢复遇到内容不完整的歌单或收藏备份时会删掉现有数据的问题：该项会整项跳过并在结果页说明，可改用「追加」恢复；非 UTF-8 编码的备份文件会提示内容异常。
- 修复插件之间网络请求配置互相影响的问题。
- 修复主题设置数据损坏时，启动后会删除用户背景原图的问题。
- 修复调高「过滤短音频」时长后重新扫描，库中未变化的短音频仍然保留的问题。
- 修复下载完成瞬间文件丢失时，任务一直显示下载中的问题，现在会显示为失败并可重试。
- 修复旧版本残留的无效设置值原样生效的问题：超出范围的数值设置（如同时下载数）会就近取有效值，类型不对的旧值回到默认值。
