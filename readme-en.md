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

## Introduction

A plugin-based, customizable, ad-free music player. It supports Android and HarmonyOS, with dedicated layouts for phones, tablets, foldables and in-car landscape screens.

> **The desktop version is here: <https://github.com/maotoumao/MusicFreeDesktop>**

Downloads, plugin usage and plugin development docs live at <https://musicfree.catcat.work>. For news, follow the WeChat official account 「一只猫头猫」.

<img src="./src/assets/images/official-account-qr.png" width="200px" alt="WeChat official account QR code">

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
> ### 👎 Hall of Shame
> 👎 "MusicFree" apps on <ins>Xiaomi / Huawei / vivo app stores</ins> are not this app — **they are adware reusing its name and logo**.
>
> 👎 速悦音乐 is a fork that only bundles plugins, tweaks the UI and adds traffic funnels. **It does not comply with this project's license and refuses to communicate.**

## Features

- **Plugin-based**: the app is only a player and **ships no music sources**. Search, playback, playlist import and everything else come from **plugins** — if a source can be found on the internet and a plugin exists for it, MusicFree can search and play it.
- **What plugins can provide**: search (songs, albums, artists, playlists), playback, album and artist pages, charts, recommended playlists, comments, importing songs and playlists, lyrics, and more.
- **Local music**: scan audio on the device and SD cards (including m4b audiobooks), browse by folder / album / artist, or open files from the system file manager with MusicFree.
- **Lyrics**: cached lyrics, translations, time offset, manual search and linking, custom editing; on Android, a floating lyric card or a status-bar lyric line.
- **Playback**: an in-house playback engine with an equalizer, sleep timer, playback speed, a mobile-data switch, automatic source fallback, and playing alongside other apps.
- **Themes**: light / dark / follow system, plus multiple custom themes, each with its own colors and background image; the accent color can follow the wallpaper.
- **Adaptive layouts**: phones in portrait and landscape, tablets, foldables and wide in-car screens each get tailored layouts (split collection pages, side-by-side cover and lyrics, and more).
- **Backup & restore**: export to the device or WebDAV and choose what to include; preview a backup and choose to merge or replace before restoring.
- **Privacy**: all data stays on your device; the app collects no personal information.

## Plugins

A plugin is a CommonJS module that implements the plugin protocol: search, playback sources, album and artist details, playlist import, lyrics and so on. Plugin authors only handle inputs and outputs; MusicFree takes care of paging, caching and the rest. See the [plugin development docs](https://musicfree.catcat.work/plugin/introduction.html).

- If you use third-party plugins, judge their safety yourself (*do not install things from unknown sources*). Losses caused by malicious plugins are not this app's responsibility.
- Plugins may produce copyrighted data unrelated to this app. Use them at your own discretion and delete such data in time. This app does not endorse or provide any cracking; you can host your own offline music library instead.

Install plugins from **Plugin manager** in the side drawer, from a local file or a URL (`.js` files and `.json` manifests are supported). Example plugins: [MusicFreePlugins](https://github.com/maotoumao/MusicFreePlugins), installable from <https://raw.gitcode.com/maotoumao/MusicFreePlugins/raw/master/plugins.json>.

## Download

See the [releases page](https://github.com/maotoumao/MusicFree/releases) (replace github with gitcode if it does not load).

## FAQ and feedback

- FAQ: [MusicFree Q&A](https://musicfree.catcat.work/qa/common.html)
- **This repository accepts issues only — pull requests are closed automatically.** To report a bug or suggest a feature, [open an issue](https://github.com/maotoumao/MusicFree/issues/new/choose) using a template; see [CONTRIBUTING.md](./CONTRIBUTING.md). Problems with a specific plugin belong to its author.
- Questions and ideas: [Discussions](https://github.com/maotoumao/MusicFree/discussions)

## Screenshots

**The screenshots below show UI samples using a demo plugin with fictional data. The app itself ships no music sources.**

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

In phone landscape, playlist / album / chart details switch to a two-pane layout:

<img src="./.imgs/v1/11-collection-landscape.jpg" width="720" alt="Chart detail in phone landscape">

## Building from source

Requires Node.js ≥ 22, JDK 17 and the Android SDK (with NDK).

```bash
git submodule update --init --recursive
npm ci
npm run android
```

Checks: `npx tsc --noEmit`, `npm run lint`, `npm run depcruise`, `npx jest`.

## Support the project

1. Star the project and share it with friends;
2. Follow the WeChat official account 「一只猫头猫」 or the author on Bilibili: [不想睡觉猫头猫](https://space.bilibili.com/12866223);
3. Follow the author on [Xiaohongshu](https://www.xiaohongshu.com/user/profile/5ce6085200000000050213a6).

## Changelog

[See here](./changelog.md)

---

This project is for learning and reference only and is licensed under AGPL 3.0. Use it in compliance with applicable laws; commercial use is prohibited.
