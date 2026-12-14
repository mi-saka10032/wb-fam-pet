# NOTICE

> **本项目是非官方同人作品 / This is an unofficial fan work.**
> 角色与游戏的一切权利归 **Alliance Arts Inc. / WHO YOU** 及原权利人所有。
> 本项目与官方无任何隶属、授权或背书关系。
> *A fan work of “Drunken Goddess Reflux” (Japanese title: PUKEY GODDESS SHOT TRICK).*
> *Not affiliated with or endorsed by Alliance Arts Inc. or WHO YOU.*

**本 NOTICE 不授予你对任何第三方素材的权利。** 代码按 MIT（见 `LICENSE`），角色与素材的权利仍在原权利人手里。

`wb-fam-pet` 是 [`dsh-fam-pet`](https://github.com/ste1lifex/dsh-fam-pet)（作者 ste1lifex，MIT）的移植项目：
把桌宠从 DeepSeek Harness / Codex 桌面迁移到 **WorkBuddy**，形态改为菜单栏看板，
数据源改为读取 WorkBuddy 本地 SQLite（`session_usage`）的当前会话上下文占用。

移植时保留了原项目的动画清单、状态机、台词库与气泡视觉规范（这些部分按 MIT 使用，
版权声明已在 `LICENSE` 中一并保留）。

---

## 1. 代码

本项目自己写的部分（`src/`、`web/`、`scripts/`、`.github/`）采用 **MIT**，见 [`LICENSE`](LICENSE)。

沿用自上游、同属 MIT 的部分：`web/pet/machine.js`（状态机）、`web/pet/player.js`（双层播放器）、
`web/pet/lines.json`（台词库）、`web/core/sfx.js`（WebAudio 音效）、`web/core/protocol.js`（醉度分档），
以及气泡与设置面板的 CSS 规范。

**不在 MIT 范围**（权利归原权利人，见第 2、3 节）：`web/assets/video/*.mp4`、
`web/assets/pet/poster.png`、`icons/*`，以及角色「梵·醺儿 / Femme Soule」的一切形象。

## 2. 角色与游戏 IP

| 项 | 内容 |
|---|---|
| 游戏 | 《酒鬼女神的酒诡》/ *Drunken Goddess Reflux*（日文名 *PUKEY GODDESS SHOT TRICK*），Steam app 4150720 |
| 角色 | 梵·醺儿 / Femme Soule（地狱酒吧「万魔殿 Pandemonium」的迎宾酒魔） |
| 权利 | © Alliance Arts Inc. / WHO YOU 及原权利人。保留所有权利。 |
| 关系 | 本项目是个人同人作品，未获官方授权、背书或认可 |

## 3. 素材

`web/assets/video/*.mp4`（33 段角色动画）、`web/assets/pet/poster.png` 与 `icons/` 下的图标
都是官方素材的加工品，源自 `dsh-fam-pet` 的 `assets/pet/*.webm` 与 `icon.png`：

- 动画取自游戏付费 DLC「Drunken Goddess Reflux - DIGITAL ARTWORKS」（数字画册）里的角色动画帧，
  经抠白底、统一画布后转码。本移植版为适配 Chromium 与 WKWebView 的差异，
  把上游的 VP9-alpha WebM 转成了带遮罩的 MP4（透明通道解法见 `scripts/build-assets.mjs`）。
- 图标取自数字画册里的成就图标。
- **安装包内嵌同一批素材**：Tauri 在编译期把 `web/` 整个目录打进二进制，
  因此下面这些限制同样适用于发布的 dmg / exe，分发时请连同本文件与 `LICENSE` 一起提供。

**它们不在 MIT 授权范围内。** 可以：在本机用它跑这个桌宠玩、改代码。不可以：把这些动画 / 图标
再分发到素材站、Mod 站、其它项目；用于训练生成式 AI；铸成 NFT；用于商业用途。

如权利方提出异议，会立即移除相应素材。

## 4. 遵循的官方二创指引

本项目按 Alliance Arts 为《酒鬼女神的酒诡》单独发布的
[Fan Content & Streaming Guidelines](https://alliance-arts.co.jp/en/news-detail/2794/)
（2026-12-01 修订版）来做，相关条款原文摘录：

> “Always state clearly that your work is a fan work.”
> “Reposting or using official assets (images, voices, BGM, logos, etc.) as they are,
> or using them by tracing or similar methods (except screenshots and gameplay videos)” — **prohibited**
> “Using official assets to generate AI” / “Minting the Game or fan works as NFTs” — **prohibited**
> “Circumventing or altering the Game's technical protection measures” — **prohibited**

也就是说：

1. **必须标注这是同人作品** —— 本文件开头、[`README.md`](README.md) 与本文件的英文段落都做了声明。
2. 指引允许个人/同人社团非商业地制作与分发同人作品，但**把同人作品发布到
   Steam / Epic / 主机商店 / 手机应用商店**不算同人活动，需要先联系官方。
   本项目只通过 GitHub 及 Releases 自由分发，不属于上述商店渠道。
3. 素材不得原样再分发、不得喂给生成式 AI、不得铸成 NFT。

> 以上是对官方指引的理解，不构成法律意见；最终以官方日文原版为准。

## 5. 数据与隐私

**只读本地文件，不写入 WorkBuddy 的任何数据。** 没有内置遥测，不联网。

| 读什么 | 说明 |
|---|---|
| `~/.workbuddy/workbuddy.db`（Windows：`%USERPROFILE%\.workbuddy\workbuddy.db`） | 以 SQLite **只读**模式打开，查询 `sessions` 与 `session_usage` 两张表：会话标题、模型名、上下文 `used` / `size`、`credit_json`（消耗） |
| 环境变量 `WORKBUDDY_CONFIG_DIR` | 自定义配置目录（可选，WorkBuddy 拉子进程时会注入） |

- 每 1 秒轮询一次快照，只读 `used` / `size` / `credit_json` 与状态字段，**不读取对话正文**。
- `credit_json` 的键若是 UUIDv7，会读其中的时间戳来归集「今日 / 本月」消耗；否则用该行 `updated_at`。
- 启动时用 `PRAGMA table_info` 核对表结构，字段不符会在界面上直接报出缺哪一列。

**写什么（都在本机）：**

| 位置 | 内容 |
|---|---|
| WebView 的 localStorage | 显示设置（大小、透明度、气泡大小、音量、气泡开关、音效、镜像） |
| `$TMPDIR/wbpet-diag.txt` | 仅在设置 `WBPET_DIAG=1` 时写一次启动诊断 |
| 无其它写入 | Rust 侧不写数据库、不写日志、不自启、不注册服务 |

README 里的截图含角色形象。录屏或截图时若不希望露出会话名，本项目看板不显示会话名，
只显示上下文百分比与消耗，可直接使用。

## 6. 第三方

**构建期：** `tauri-cli`（MIT/Apache-2.0）、`ffmpeg`（LGPL/GPL，取决于你的构建，用于转码动画）、
`sips` / `iconutil`（macOS 自带，用于生成图标）。

**运行期：**

- 内置 Tauri 2 运行时、系统 WebView（macOS 用 WKWebView，Windows 用 WebView2）及其 Rust 依赖。
  各自许可证以 `Cargo.lock` 与各 crate 的 `LICENSE` 为准；对外分发安装包时请按相应许可证随附声明。
- `rusqlite`（MIT）读取本地 SQLite，开 `bundled` 特性会静态链接 SQLite（Public Domain）。

## 7. 免责

- 本项目按**「现状」**提供，不附带任何明示或暗示的担保（包括但不限于可用性、无错误、适合特定用途）。
- 使用、修改、分发本项目带来的任何后果由使用者自行承担；作者不对任何直接或间接损失负责。
- 素材的合法性取决于你所在司法辖区的法律与权利方的态度：**若权利方提出异议，请停止使用并删除相应素材**。
- 本 NOTICE 与 `LICENSE` 都不构成法律意见；涉及再分发或商业用途时，请自行咨询专业人士。
