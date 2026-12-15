# wb-fam-pet · 梵·醺儿（WorkBuddy / Cursor）

把《酒鬼女神的酒诡》（*Drunken Goddess Reflux*）里万魔殿的酒魔 **梵·醺儿 / Femme Soule**
请进 **WorkBuddy** 或 **Cursor** 的菜单栏。

这次她喝的不是烈酒，是你这个会话里越堆越多的上下文。

> 本项目是《酒鬼女神的酒诡》的**非官方同人作品**，与 Alliance Arts / WHO YOU 无隶属或背书关系。
> *A fan work of “Drunken Goddess Reflux”. Not affiliated with or endorsed by the rights holders.*

> **素材不在开源许可内**：`web/assets/video/*.mp4`、`web/assets/pet/poster.png` 与 `icons/*`
> 来自游戏官方素材，权利归 **Alliance Arts / WHO YOU** 及原权利人，
> **不属于 MIT 授权**，不得再分发到素材站、不得训练 AI、不得铸造成 NFT、不得商用。
> 详见 [`NOTICE.md`](NOTICE.md)。

> [!NOTE]
> 移植自 [`dsh-fam-pet`](https://github.com/ste1lifex/dsh-fam-pet)（作者 ste1lifex，MIT）。
> 原项目面向 DeepSeek Harness 与 Codex 桌面；本项目改为菜单栏看板，
> 数据源是 WorkBuddy 与 Cursor 的本地 SQLite。动画、状态机、台词库与气泡视觉规范沿用上游。

> [!TIP]
> **已支持 Cursor。** 点角色打开卡片，再点右上齿轮，标题下第一行「数据源」可在 WorkBuddy / Cursor 之间切换，选择会记住。
> Cursor 跟的是当前会话的上下文占比和 token 窗口；「今日」额度在云端，本地对不上，这一格显示 `—`。

<div align="center">
  <img src="docs/preview/pet.png" alt="梵·醺儿在 WorkBuddy 菜单栏看板里的实际运行效果" width="342" />
</div>

---

## 它现在跟随什么

设置里可在 **WorkBuddy** 和 **Cursor** 之间手动切换，选择记在本机，重启还在。默认仍是 WorkBuddy。

WorkBuddy 只读 `~/.workbuddy/workbuddy.db`，每秒一次：

| 数据 | 字段 | 用途 |
|---|---|---|
| 上下文占用 | `session_usage.used / size` | 醉度分档、待机动作选择 |
| 累计消耗 | `session_usage.credit_json` 求和 | 涨得快就播「喝酒」 |
| 当前会话 | `sessions.last_activity_at` 最大者（若有 `working` 优先） | 决定跟随哪个会话 |
| 是否在跑 | `sessions.status = 'working'` | 在跑切「思考」姿态，转空闲播「干杯」 |
| 今日/本月消耗 | `credit_json` 的 turnId 若为 UUIDv7 取其时间戳，否则取 `session_usage.updated_at` | 看板 Credits |

醉度分档（与上游一致）：0–14 清醒 / 15–29 微醺 / 30–60 上头 / 61–79 烂醉 / 80–100 狂醉。

Cursor 只读本机 `state.vscdb`（`composerHeaders` + `cursorDiskKV` 里的 `composerData`），同样每秒一次。上下文占比、token 窗口、是否正在生成，都能对上醉度、喝酒、压缩和思考/干杯。

**对不上的数**：看板「今日」在 WorkBuddy 是 `credit_json` 汇总的额度。Cursor 的请求额度 / 美元消耗在云端账单里，本地库的 `usageData` 是空的，没有可汇总的 Credits。切到 Cursor 时「今日」显示 `—`，不拿上下文 token 冒充额度。

**拿不到的信号**：工具调用成功/失败、上下文压缩次数、单轮结束。两边都不对外暴露这些，只能用可用字段推：
| 上下文占比回落 ≥2 个点，或 token 掉 ≥3 万 | 当作发生压缩，播 puke / puke_b 并说压缩台词 |
- 占比上涨 ≥1.5 个点 → 当作喝了酒
- `status` 从 running 变空闲 → 当作一轮结束，播干杯

## 为什么素材要转码

上游是 VP9-alpha 的 WebM。在 macOS 的 WKWebView 里实测：能解码、能播，但 **alpha 通道丢失**（角落像素 alpha 恒为 255，画面上是黑底方块）。

现在的做法是把每段素材转成「左半画面 + 右半遮罩」左右拼合的 H.264 MP4，前端用 canvas 把右半当 alpha 贴回去，实测还原干净（角落 alpha=0）。这样体积和原素材接近（33 段共 6.66MB，原 6.4MB）。

```bash
node scripts/build-assets.mjs ../dsh-fam-pet/assets/pet assets/video
```

## 跨平台注意（Windows 移植）

### 数据路径

`src/workbuddy.rs` 的 `config_dir()` 解析顺序：

1. `WORKBUDDY_CONFIG_DIR` 环境变量（WorkBuddy 自己拉子进程时会注入，跨平台一致，优先级最高）
2. Windows：`%USERPROFILE%\.workbuddy`
3. macOS / Linux：`$HOME/.workbuddy`
4. 兜底：`%HOMEDRIVE%%HOMEPATH%\.workbuddy`

`src/cursor.rs` 的数据库路径，命中第一个存在的文件：

1. `CURSOR_STATE_DB`（直接指向 `state.vscdb`）
2. `CURSOR_DATA_DIR` 下面的 `User/globalStorage/state.vscdb`
3. macOS：`~/Library/Application Support/Cursor/User/globalStorage/state.vscdb`，其次 `Cursor - Insiders`
4. Windows：`%APPDATA%\Cursor\User\globalStorage\state.vscdb`（没有 `APPDATA` 时用 `%USERPROFILE%\AppData\Roaming\Cursor\...`），其次 `Cursor - Insiders`
5. Linux：`$XDG_CONFIG_HOME/Cursor/User/globalStorage/state.vscdb`，否则 `~/.config/Cursor/...`

用户名依次取 `USER` / `USERNAME` / `LOGNAME`。数据源选择写在应用配置目录 `com.misakayu.wbpet/source`（macOS 在 `~/Library/Application Support/`，Windows 在 `%APPDATA%`）。

### 表结构自检

`check_schema()` 在打开数据库后核对表与字段，缺什么直接报在界面上，例如：

```
session_usage 表缺少字段：size, updated_at（实际字段：session_id, used）
```

Windows 版若用不同的库结构，一眼就能看出差在哪，不会显示成一堆 0。


`src/main.rs` 里定位相关三处已按 Windows 实测特性处理：

1. **缩放按图标所在屏取**（`monitor_at`）：不依赖窗口的 current_monitor。多显示器 DPI 不同时，窗口可能还停在旧屏上，用旧的缩放会把间距算歪。
2. **边界用工作区**（`Monitor::work_area`）：排除任务栏、菜单栏、Dock，窗口不会压到它们上面。
3. **双击也算点击**：Windows 手快时系统发的是 `TrayIconEvent::DoubleClick` 而不是两次 `Click`，只匹配 `Click` 会漏响应。macOS 双击是两次独立 Click，不受影响。

**Windows 上唯一的硬限制**：托盘图标若被收进「隐藏的图标」溢出区（任务栏 `^`），tray-icon 内部 `Shell_NotifyIconGetRect` 会失败，事件被直接丢弃（`None => return 0`），表现为**点击毫无反应**。这不是坐标不准，是事件根本没到。规避办法是把图标拖到任务栏常显区；代码层可以检测「图标 rect 长时间取不到」并提示，但 Tauri 没暴露这个状态。

## 朝向：跟着托盘图标走

你说的这条是核心原则，已经按它实现：**动画紧贴托盘图标，内容紧跟在后面，尾巴指向角色。**

窗口弹出方向由托盘图标在所在屏幕上的最近边决定（`src/main.rs` 的 `edge_of`）：

| 托盘位置 | 窗口弹出方向 | 排列 |
|---|---|---|
| 顶部（macOS 菜单栏） | 图标下方 | 角色在上，卡片在下 |
| 底部（Windows 任务栏等） | 图标上方 | 卡片在上，角色在下 |
| 左侧竖排栏 | 图标右侧 | 角色在左，卡片在右 |
| 右侧竖排栏 | 图标左侧 | 卡片在左，角色在右 |

卡片小尾巴始终指向角色那一侧；窗口尺寸按内容实测（`layout` 命令），再用当前屏幕的可用范围夹住，避免贴边时被切掉。

布局有两个坑，都已处理：

1. **Tauri 命令参数必须严格 camelCase**：`layout` 和 `sync_anchor` 的 `petOx/petOy` 若写成 `pet_ox/pet_oy`，会被 Tauri 以 `missing required key petOx` 拒绝，且被 `.catch()` 静默吞掉——`layout` 参数写错表现为窗口尺寸从不更新、卡片底部边框被裁；`sync_anchor` 写错表现为拖拽后锚点没记住，下次点击展开卡片时窗口飞回托盘图标。两处都已修正。
2. **`set_size` 会清空 canvas**：WKWebView 重建 backing store 后，`drawFrame` 的 `currentTime` 去重会以为已画过而跳过，画面变黑。`layout` 成功后调用 `player.redraw()` 重置标记并重画一帧。

高度余量按卡片 `rotate(-.7deg)` 的外扩包围盒 + `box-shadow` 3px 实心下阴影 + 圆角留 20px。

调试：`WBPET_EDGE=bottom ./target/release/wb-pet` 可强制指定朝向验证布局（top/bottom/left/right）。

## 交互（与上游插件一致）

- 菜单栏图标左键展开/收起：展开时在图标外侧弹出；**再点一次整块收起**（不是只暂停动画），失焦不收起。
- 卡片右上「×」= **收进菜单栏**（等价于收起），不是退出程序。真正退出在托盘右键菜单和设置面板里。
- 「透明度」设置只作用于角色，不与收起的整块淡出冲突。
- **打开应用默认只显示动画动作**，下方气泡（`#bubble`）不显示。**点角色一次**才亮出卡片，**10 秒后自动收起**；期间再点会重新计时（每次都刷新 10 秒）。卡片收起时窗口同步收缩到只包住动画，不留透明死区挡住下层点击。
- 气泡就是上游的「气泡」：头顶「梵·醺儿」+ 醉度标签（阶段 + 百分比），正文是台词，下面是醉度进度条，脚下三行账（今日 Credits / 上下文 tokens / 醉度 %）。**只显示当前会话**。切到 Cursor 时「今日」是 `—`，上下文仍显示已用 token / 窗口大小。
- **拖拽**：在角色动画区域**按住拖动**即可把整个看板挪到任意位置，**可跨显示器拖动**。用的是 Tauri 原生拖拽（`data-tauri-drag-region` → macOS `performWindowDragWithEvent`），系统直接接管鼠标移动，没有 JS→IPC 坐标往返，跟手且不会因窗口重绘产生闪烁。拖拽期间其它功能全部暂停（动画定格）。停下后以「角色中心」为锚点：卡片显隐、台词换行导致窗口伸缩时，角色始终留在你放下的位置；收起再展开也保持。想回到托盘图标旁，右键托盘 →「回到菜单栏图标旁」。
- 拖动与点击靠位移区分：**短按（没挪动）= 点击换台词**；**挪动了 = 拖拽**（判定依据是系统发出的 `tauri://move` 事件，不依赖鼠标事件是否派发）。
- 点角色：**每次点击都换一句**（不节流，只保留 260ms 连点去抖；连续两次不会抽到同一句），并按当前醉度从对应台词池抽词（清醒 / 微醺 / 上头 / 烂醉 / 狂醉，各 4~5 句），并播对应档位的两段动作。
- **单实例**：重复双击 app / exe 不会开第二个进程，而是把已有实例的看板展开一次（`tauri-plugin-single-instance`，必须最先注册）。
- 闲时搭话：30 秒一拍，距上次说话超过 12 分钟且有 50% 概率插一句，醉度高时换成醉话。
- 音效：WebAudio 现场合成的碰杯 / 气泡 / 打嗝，可在设置里关。
- 右上齿轮打开设置（**数据源**、大小、透明度、气泡大小、音量、显示气泡、音效、镜像、报账、收起、完成），样式沿用上游 `panel.js`；镜像「自动」按窗口在屏幕左右半边判断。数据源默认 WorkBuddy，可改成 Cursor。

## 发布（GitHub Actions）

推 tag 自动构建并发布四个安装包：

```bash
./scripts/bump-version.sh 0.0.2      # 同步 Cargo.toml 与 tauri.conf.json
git commit -am "chore: release v0.0.2"
git tag v0.0.2
git push origin main --tags
```

| 产物 | 构建机 |
|---|---|
| `梵·醺儿_<版本>_aarch64.dmg` | macos-15（Apple Silicon） |
| `梵·醺儿_<版本>_x64.dmg` | macos-15-intel（Intel） |
| `wb-pet_<版本>_x64-setup.exe` | windows-latest |
| `wb-pet_<版本>_arm64-setup.exe` | windows-latest |

外加 `SHA256SUMS.txt`。流程见 `.github/workflows/release.yml`：

1. **preflight**：tauri.conf.json 与 Cargo.toml 版本必须一致，且与 tag 对上（`v0.0.1` ↔ `0.0.1`）；33 段动画素材与图标齐全。不过就不浪费构建机时。
2. **macos / windows** 并行构建。
3. **release** 汇总、算校验和、创建 GitHub Release。

### 签名（可选）

不配置也能发布，产物为 ad-hoc 签名，用户首次打开需 `xattr -cr`。要正式签名并公证，在仓库 Secrets 里配：

| Secret | 说明 |
|---|---|
| `APPLE_CERTIFICATE` | Developer ID Application 证书 .p12 的 base64 |
| `APPLE_CERTIFICATE_PASSWORD` | .p12 密码 |
| `APPLE_SIGNING_IDENTITY` | 如 `Developer ID Application: Name (TEAMID)` |
| `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` | 公证用，APPLE_PASSWORD 是 App 专用密码 |

### 为什么 dmg 不用 Tauri 自带的

`cargo tauri build --bundles dmg` 在本机实测失败：

```
grep: bad regex '/dev/disk4s': brackets ([ ]) not balanced
ERROR: unable to proceed with final disk image creation
```

Tauri 2.13 的 `bundle_dmg.sh` 用 grep 解析 hdiutil 输出找设备名，遇到带分区号的 `/dev/disk4s1` 就中止。所以改为 `--bundles app` + `scripts/make-dmg.sh`（hdiutil 直接打，内含 Applications 快捷方式）。

## 构建与运行

### macOS

打包成 .app（推荐，也是唯一能长期挂着跑的方式）：

```bash
./scripts/build-app.sh        # 产物在 ../dist/梵·醺儿.app
open "../dist/梵·醺儿.app"
```

**必须用 open 启动**。直接 `./target/release/wb-fam-pet` 会让进程属于当前 shell 的进程组，会话结束就被一起回收，表现为「跑一会儿自己退出、退出码 0」。open 走 LaunchServices，进程挂到 launchd 之下，与会话无关。

### Windows

```powershell
.\scripts\build-win.ps1
.\scripts\build-win.ps1 -Target aarch64-pc-windows-msvc
```

脚本先做环境检查，缺什么直接报出来：

| 检查项 | 缺失时的提示 |
|---|---|
| Rust 目标 | 提示 `rustup target add x86_64-pc-windows-msvc` |
| `cl.exe` | 提示装 Visual Studio Build Tools 的「使用 C++ 的桌面开发」，或从 x64 Native Tools 提示符启动 |
| `icons/icon.ico` | 提示在 mac 侧跑 `node scripts/build-icon.mjs` |

产物：`dist\windows\wb-fam-pet.exe` + `README.txt`，另打一个 `wb-fam-pet-win64.zip`。exe 用 ASCII 名，避免中文名在某些解压工具下乱码。

**为什么需要 C 编译器**：`rusqlite` 开了 `bundled` 特性，SQLite 的 C 源码要现场编译，这是交叉编译在这台机器上过不去的唯一原因。

### 图标

```bash
node scripts/build-icon.mjs ../dsh-fam-pet/icon.png icons
```

一次生成 7 个尺寸的 `icon.ico`（16/24/32/48/64/128/256，PNG 内嵌，保留 alpha）和 `icon.icns`。两个打包脚本都复用这个。

### 诊断

Windows 上双击 exe 看不到日志，用诊断开关跑一次：

```powershell
$env:WBPET_DIAG=1; .\wb-fam-pet.exe
```

输出写到 `%TEMP%\wbpet-diag.txt`，包含：平台、配置目录、数据库路径及是否存在、用户名、快照是否成功及错误原因、窗口缩放与位置、所有显示器的位置/尺寸/缩放/工作区、**托盘 rect 是否取到**、判定出的朝向。这几项一摆，问题在哪一目了然。


## 许可

| 范围 | 许可 |
|---|---|
| 代码（`src/`、`web/`、`scripts/`、`.github/`） | **MIT**，见 [`LICENSE`](LICENSE) |
| `web/assets/video/*.mp4`、`web/assets/pet/poster.png`、`icons/*`（角色动画与形象） | **不在 MIT 范围内**，权利归 Alliance Arts / WHO YOU 及原权利人，仅限同人性质的个人使用 |
| `web/pet/lines.json`、`web/pet/*.js`、`NOTICE.md`、`README` 的文字 | 随代码 MIT（其中角色台词属同人创作，角色仍归原权利人） |

- 本移植版是**非官方同人作品**，遵循官方 [Fan Content & Streaming Guidelines](https://alliance-arts.co.jp/en/news-detail/2794/)：
  已按指引标注同人身份；**不用于训练生成式 AI / NFT / 商业用途**；不发布到 Steam / Epic / 主机 / 应用商店。
- 仓库里的官方素材是 `web/assets/video/` 的 33 段成品动画（6.7 MB）、海报与 `icons/`（由上游 `icon.png` 生成）。
- 素材来源、官方指引条款与撤回承诺见 [`NOTICE.md`](NOTICE.md)。
- 运行期使用 Tauri 2 与系统 WebView（macOS WKWebView / Windows WebView2），依赖说明见 [NOTICE.md](NOTICE.md#6-第三方)。
- **本软件按「现状」提供**，不附带任何担保；使用、修改、分发带来的后果由使用者自行承担。