# MusicFree

**中文** | [English](./readme-en.md)

![GitHub Repo stars](https://img.shields.io/github/stars/maotoumao/MusicFree)
![GitHub forks](https://img.shields.io/github/forks/maotoumao/MusicFree)
![star](https://gitcode.com/maotoumao/MusicFree/star/badge.svg)

![GitHub License](https://img.shields.io/github/license/maotoumao/MusicFree)
![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/maotoumao/MusicFree/total)
![GitHub Issues](https://img.shields.io/github/issues/maotoumao/MusicFree)
![GitHub package.json version](https://img.shields.io/github/package-json/v/maotoumao/MusicFree)

<a href="https://trendshift.io/repositories/1028" target="_blank"><img src="https://trendshift.io/api/badge/repositories/1028" alt="maotoumao%2FMusicFree | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/></a>

## 简介

一个插件化、定制化、无广告的免费音乐播放器，目前支持 Android 与 HarmonyOS，适配手机、平板、折叠屏与车机横屏。

> **桌面版来啦：<https://github.com/maotoumao/MusicFreeDesktop>**

软件下载方式、插件使用说明、插件开发文档可去站点 <https://musicfree.catcat.work> 查看；后续进展可以关注公众号「一只猫头猫」。

<img src="./src/assets/images/official-account-qr.png" width="200px" alt="公众号二维码">

> [!NOTE]
> - 如果你在其他的平台看到收费版/无广告版/破解版，都是假的，本来就是开源项目，**遇到收费版请直接举报**；
> - 软件首先是自用，顺带分享出来希望可以帮助到有需要的人；是业余作品，会尽量保持维护，不过每天能写的时间有限，更新频率不定，请谨慎使用；
> - 软件的第三方插件、及其所产生的数据与本软件无关，请合理合法使用，可能产生的版权数据请及时删除；
> - **请不要以 VIP/破解版为噱头进行宣传**，示例仓库基于互联网公开接口封装，并**过滤掉所有 VIP、试听、付费歌曲**，且示例仓库以后也**不会提供具备破解功能的插件**；
> - 本软件的相关信息**只会主动投放在 Git 仓库以及公众号「一只猫头猫」中**，如果希望写文章介绍本软件请自便，但还烦请**如实陈述，涉及到示例仓库请给插件源打个码**，不要给软件增加一些不实的功能；描述冲突的地方以本仓库为准。

## 项目使用约定

本项目基于 AGPL 3.0 协议开源，使用此项目时请遵守开源协议。除此外，希望你在使用代码时已经了解以下额外说明：

1. 打包、二次分发 **请保留代码出处**：<https://github.com/maotoumao/MusicFree>
2. 请不要用于商业用途，合法合规使用代码；
3. 如果开源协议变更，将在此 GitHub 仓库更新，不另行通知。

> [!CAUTION]
> ### 👎 Hall of Shame
> 👎 小米/华为/vivo 等<ins>应用市场的 MusicFree</ins> 和本软件无关，**是套用本软件名称和 Logo 的广告软件**。
>
> 👎 速悦音乐基于本软件二次开发，改动点仅仅是内置插件、修改一些 UI 以及引流，**并未遵守本项目的开源协议，且拒绝沟通**。

## 特性

- **插件化**：本软件仅仅是一个播放器，本身**并不集成**任何平台的任何音源。在线搜索、播放、歌单导入等功能全部基于**插件**，本地音乐可直接播放。
- **插件支持的功能**：搜索（音乐、专辑、歌手、歌单）、播放、专辑与歌手详情、榜单、推荐歌单、评论、导入单曲与歌单、获取歌词等。
- **本地音乐**：扫描设备与 SD 卡中的音频（含 m4b 有声书），按文件夹 / 专辑 / 歌手浏览；也可以从系统文件管理器「用 MusicFree 打开」。
- **歌词**：歌词缓存、显示歌词译文（需插件提供）、时间偏移、手动搜索与关联、自定义编辑；Android 支持桌面歌词卡与状态栏歌词两种悬浮形态。
- **播放**：自研播放引擎，支持均衡器、定时关闭、播放速率、移动网络播放开关、失败自动换源、与其他应用同时播放。
- **外观与主题**：浅色 / 深色 / 跟随系统，可创建多套自定义主题，每套主题有自己的配色与背景图，强调色可跟随壁纸取色。
- **多形态适配**：手机竖横屏、平板、折叠屏与车机宽屏各有专门的布局（分栏详情、并排的封面与歌词等）。
- **备份与恢复**：导出到本机或 WebDAV，可按内容勾选。恢复前可预览，歌单与收藏歌单可选择追加或替换。
- **隐私**：应用数据默认保存在本机。选择上传到 WebDAV 时会上传所选备份内容。本软件不会收集你的任何个人信息。

## 插件

### 插件简介

插件本质上是一个满足插件协议的 CommonJS 模块，定义了搜索、播放、专辑与歌手详情、导入歌单、获取歌词等函数。插件开发者只需要关心输入输出逻辑，分页、缓存等都交给 MusicFree 处理。插件开发文档见 [这里](https://musicfree.catcat.work/plugin/introduction.html)。

需要注意的是：

- 如果你使用第三方插件，请自行鉴别插件的安全性（*不要安装来路不明的东西*），因第三方恶意插件导致的损失与本软件无关；
- 插件使用过程中可能会产生某些和本软件无关的版权数据，插件以及插件产生的任何数据与本软件无关，请使用者自行斟酌、及时删除。本软件不提倡也不会提供任何破解行为，你可以搭建自己的离线音乐仓库使用。

### 插件使用

安装路径为「侧边栏 → 插件管理 → 右上角添加插件 → 从网络地址安装 / 从本地文件安装」，支持 `.js` 文件和 `.json` 描述文件。示例插件见 [这个仓库](https://github.com/maotoumao/MusicFreePlugins)，可以直接从网络安装：<https://raw.gitcode.com/maotoumao/MusicFreePlugins/raw/master/plugins.json>

图文版使用说明见站点：<https://musicfree.catcat.work/usage/mobile/install-plugin.html>

## 下载

请转到 [发布页](https://github.com/maotoumao/MusicFree/releases) 下载（打不开可以把 github 换成 gitcode），公众号回复 MusicFree 也可以。

## 问答与反馈

- 常见问题：[MusicFree 使用 Q&A](https://musicfree.catcat.work/qa/common.html)
- **外部贡献请通过 Issue 提交。由非仓库所有者提交的 Pull Request 会在新开或重新打开时被自动关闭。** 反馈问题或提建议请按模板 [提交 Issue](https://github.com/maotoumao/MusicFree/issues/new/choose)。反馈问题时，如有错误报告请附上，详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。具体插件的问题请联系插件作者。
- 使用求助、想法交流请到 [Discussions](https://github.com/maotoumao/MusicFree/discussions)。
- 技术交流 / 技术向闲聊欢迎加群：[683467814](https://jq.qq.com/?_wv=1027&k=upVpi2k3)（不是答疑群）；闲聊可以到 [QQ 频道](https://pd.qq.com/s/cyxnf0jj1)。

## 应用截图

**以下截图仅为 UI 样例，使用的是虚构数据的演示插件，软件内部不提供任何音源。**

<table>
<tr>
<td><img src="./.imgs/v1/01-home.jpg" width="240" alt="首页"></td>
<td><img src="./.imgs/v1/02-drawer.jpg" width="240" alt="侧边栏"></td>
<td><img src="./.imgs/v1/03-toplist.jpg" width="240" alt="榜单"></td>
</tr>
<tr>
<td align="center">首页</td><td align="center">侧边栏</td><td align="center">榜单</td>
</tr>
<tr>
<td><img src="./.imgs/v1/04-collection.jpg" width="240" alt="榜单详情"></td>
<td><img src="./.imgs/v1/05-player.jpg" width="240" alt="正在播放"></td>
<td><img src="./.imgs/v1/06-lyrics.jpg" width="240" alt="歌词"></td>
</tr>
<tr>
<td align="center">榜单详情</td><td align="center">正在播放</td><td align="center">歌词</td>
</tr>
<tr>
<td><img src="./.imgs/v1/07-search.jpg" width="240" alt="搜索"></td>
<td><img src="./.imgs/v1/10-local.jpg" width="240" alt="本地音乐"></td>
<td><img src="./.imgs/v1/09-theme.jpg" width="240" alt="外观与主题"></td>
</tr>
<tr>
<td align="center">搜索</td><td align="center">本地音乐</td><td align="center">外观与主题</td>
</tr>
</table>

榜单与推荐歌单的网格随可用宽度增加列数。可用宽度足够（约 600dp 以上）时，歌单 / 专辑 / 榜单详情采用左右分栏，如下图所示。

<img src="./.imgs/v1/11-collection-landscape.jpg" width="720" alt="手机横屏的榜单详情">

## 从源码构建

需要 Node.js 22（≥ 22.22.1）、JDK 17、Android SDK（版本见 `android/build.gradle`）。

```bash
git submodule update --init --recursive
npm ci
npm run android
```

提交前的检查：`npx tsc --noEmit`、`npm run lint`、`npm run depcruise`、`npx jest`。

## 支持这个项目

如果你喜欢这个项目，或者希望我可以持续维护下去，你可以通过以下任何一种方式支持我 ;)

1. Star 这个项目，分享给你身边的人；
2. 关注公众号「一只猫头猫」或 B 站 [不想睡觉猫头猫](https://space.bilibili.com/12866223) 获取最新信息；
3. 关注猫头猫的 [小红书](https://www.xiaohongshu.com/user/profile/5ce6085200000000050213a6)。

感谢以下小伙伴的推荐，很意外也很惊喜 ~

- 来自**果核剥壳**的安利：<https://mp.weixin.qq.com/s/F6hMbLv_a-Ty0fPA_0P0Rg>
- 来自**小棉袄**的安利：<https://mp.weixin.qq.com/s/Fqe3o7vcTw0KDKoB-gsQfg>

## 更新日志

[点击这里](./changelog.md)

---

本项目仅供学习参考使用，基于 AGPL 3.0 协议开源；请在符合法律法规的情况下合理使用本项目，禁止用于商业目的使用。
