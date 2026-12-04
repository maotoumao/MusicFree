<div align="center">

<img src="./src/assets/images/app-icon.png" width="120" alt="">

# MusicFree

[中文](./readme.md) | **English**

![GitHub Repo stars](https://img.shields.io/github/stars/maotoumao/MusicFree)
![GitHub forks](https://img.shields.io/github/forks/maotoumao/MusicFree)
![star](https://gitcode.com/maotoumao/MusicFree/star/badge.svg)

![GitHub License](https://img.shields.io/github/license/maotoumao/MusicFree)
![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/maotoumao/MusicFree/total)
![GitHub Issues](https://img.shields.io/github/issues/maotoumao/MusicFree)
![GitHub package.json version](https://img.shields.io/github/package-json/v/maotoumao/MusicFree)

<a href="https://trendshift.io/repositories/1028" target="_blank"><img src="https://trendshift.io/api/badge/repositories/1028" alt="maotoumao%2FMusicFree | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/></a>

</div>

## Introduction

A free, plugin-based, customizable, ad-free music player. It supports Android and HarmonyOS, with dedicated layouts for phones, tablets, foldables and in-car landscape screens.

> **The desktop version is here: <https://github.com/maotoumao/MusicFreeDesktop>**

Downloads, plugin usage and plugin development docs live at <https://musicfree.catcat.work>. For news, follow the WeChat official account 「一只猫头猫」.

<p align="center"><img src="./src/assets/images/official-account-qr.png" width="200px" alt="WeChat official account QR code"></p>

> [!NOTE]
> - Any paid, "ad-free" or "cracked" version you find elsewhere is fake — this is an open-source project. **Please report paid versions.**
> - This is a hobby project, primarily for personal use and shared in the hope that it helps others. It is maintained as time allows and updates are irregular, so please use it with that in mind.
> - Third-party plugins and the data they produce have nothing to do with this app. Use them legally and delete any copyrighted data in time.
> - **Do not promote this app as a "VIP" or "cracked" player.** The example plugins wrap public web APIs, **filter out all VIP, preview and paid songs**, and will **never provide cracking features**.
> - Official information about this app is **only published in the Git repositories and the WeChat official account 「一只猫头猫」**. You are welcome to write about the app, but please **describe it truthfully and blur example plugin sources**. If descriptions conflict, this repository prevails.

## Usage terms

This project is licensed under AGPL 3.0. In addition:

1. When packaging or redistributing, **keep a link to the source**: <https://github.com/maotoumao/MusicFree>
2. Do not use it for commercial purposes; use the code legally.
3. License changes will be announced in this GitHub repository without separate notice.

> [!CAUTION]
> "MusicFree" apps on <ins>Xiaomi / Huawei / vivo app stores</ins> are not this app — **they are adware reusing its name and logo**.

## Features

- **Plugin-based**: the app is only a player and **ships no music sources**. Online search, playback and playlist import all come from **plugins**; local music plays directly.
- **What plugins can provide**: search (songs, albums, artists, playlists), playback, album and artist pages, charts, recommended playlists, comments, importing songs and playlists, lyrics, and more.
- **Local music**: scan audio on the device and SD cards (including m4b audiobooks), browse by folder / album / artist, or open files from the system file manager with MusicFree.
- **Lyrics**: cached lyrics, display of plugin-provided lyric translations, time offset, manual search and linking, and custom editing. Android supports a floating lyric card or a status-bar lyric line.
- **Playback**: an in-house playback engine with an equalizer, sleep timer, playback speed, a mobile-data switch, automatic source fallback, and playing alongside other apps.
- **Themes**: light / dark / follow system, plus multiple custom themes, each with its own colors and background image; the accent color can be picked from the theme's background image.
- **Adaptive layouts**: phones in portrait and landscape, tablets, foldables and wide in-car screens each get tailored layouts (split collection pages, side-by-side cover and lyrics, and more).
- **Backup & restore**: export to the device or WebDAV and choose what to include. Preview a backup before restoring. When restoring playlists or starred playlists, choose whether to append or replace.
- **Privacy**: app data is stored on your device by default. If you choose to upload to WebDAV, the selected backup contents are uploaded. The app collects no personal information.

## Plugins

A plugin is a CommonJS module that implements the plugin protocol: search, playback sources, album and artist details, playlist import, lyrics and so on. Plugin authors only handle inputs and outputs; MusicFree takes care of paging, caching and the rest. See the [plugin development docs](https://musicfree.catcat.work/plugin/introduction.html).

- If you use third-party plugins, judge their safety yourself (*do not install things from unknown sources*). Losses caused by malicious plugins are not this app's responsibility.
- Plugins may produce copyrighted data unrelated to this app. Use them at your own discretion and delete such data in time. This app does not endorse or provide any cracking; you can host your own offline music library instead.

To install a plugin, go to **Side drawer → Plugins → Add plugin (top right) → Install from URL / Install from File**. Both `.js` files and `.json` manifests are supported. Example plugins are available in [MusicFreePlugins](https://github.com/maotoumao/MusicFreePlugins) and can be installed from <https://raw.gitcode.com/maotoumao/MusicFreePlugins/raw/master/plugins.json>.

See the [illustrated installation guide](https://musicfree.catcat.work/usage/mobile/install-plugin.html).

## Download

See the [releases page](https://github.com/maotoumao/MusicFree/releases) (replace github with gitcode if it does not load). You can also reply with `MusicFree` to the WeChat official account 「一只猫头猫」 to get the download link.

## FAQ and feedback

- FAQ: [MusicFree Q&A](https://musicfree.catcat.work/qa/mobile.html)
- **Please submit external contributions through issues. Pull requests from anyone other than the repository owner are automatically closed when opened or reopened.** To report a bug or suggest a feature, [open an issue](https://github.com/maotoumao/MusicFree/issues/new/choose) using a template. For bug reports, attach the error report if available. See [CONTRIBUTING.md](./CONTRIBUTING.md) for details. For problems with a specific plugin, contact its author.
- Questions and ideas: [Discussions](https://github.com/maotoumao/MusicFree/discussions)
- Join the [QQ group 683467814](https://jq.qq.com/?_wv=1027&k=upVpi2k3) for technical discussion and tech chat (not a support group). For casual chat, use the [QQ channel](https://pd.qq.com/s/cyxnf0jj1).

## Screenshots

**The screenshots below show UI samples using a demo plugin with fictional data. The app itself ships no music sources.**

<div align="center">
<table>
<tr>
<td><img src="./.imgs/v1/01-home.jpg" width="240" alt="Home"></td>
<td><img src="./.imgs/v1/02-drawer.jpg" width="240" alt="Drawer"></td>
<td><img src="./.imgs/v1/03-toplist.jpg" width="240" alt="Charts"></td>
</tr>
<tr>
<td align="center">Home</td><td align="center">Drawer</td><td align="center">Charts</td>
</tr>
<tr>
<td><img src="./.imgs/v1/04-collection.jpg" width="240" alt="Chart detail"></td>
<td><img src="./.imgs/v1/05-player.jpg" width="240" alt="Now playing"></td>
<td><img src="./.imgs/v1/06-lyrics.jpg" width="240" alt="Lyrics"></td>
</tr>
<tr>
<td align="center">Chart detail</td><td align="center">Now playing</td><td align="center">Lyrics</td>
</tr>
<tr>
<td><img src="./.imgs/v1/07-search.jpg" width="240" alt="Search"></td>
<td><img src="./.imgs/v1/10-local.jpg" width="240" alt="Local music"></td>
<td><img src="./.imgs/v1/09-theme.jpg" width="240" alt="Appearance and themes"></td>
</tr>
<tr>
<td align="center">Search</td><td align="center">Local music</td><td align="center">Appearance and themes</td>
</tr>
</table>
</div>

The chart and recommended playlist grids add columns as the available width increases. In landscape or wide, short windows with around 600 dp or more of available width, playlist / album / chart details use a two-pane layout, as shown below.

<p align="center"><img src="./.imgs/v1/11-collection-landscape.jpg" width="720" alt="Chart detail in phone landscape"></p>

## Building from source

Requires Node.js 22 (≥ 22.22.1), JDK 17 and the Android SDK (see `android/build.gradle` for versions).

```bash
git submodule update --init --recursive
npm ci
npm start          # dev server (expo), keep it running
npm run android    # in another terminal
```

Checks: `npx tsc --noEmit`, `npm run lint`, `npm run depcruise`, `npx jest`.

## Support the project

If you like this project or want it to keep going, you can support it in any of these ways:

1. Star the project and share it with friends;
2. Follow the WeChat official account 「一只猫头猫」 or the author on Bilibili: [不想睡觉猫头猫](https://space.bilibili.com/12866223);
3. Follow the author on [Xiaohongshu](https://www.xiaohongshu.com/user/profile/5ce6085200000000050213a6).

## Changelog

[See here](./changelog.md)

---

This project is for learning and reference only and is licensed under AGPL 3.0. Use it in compliance with applicable laws; commercial use is prohibited.
