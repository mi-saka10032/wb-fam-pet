# 打包 Windows 版：编译 -> 组装成可直接运行的目录 -> 打 zip。
#
# 前置条件（缺一样都会在第一步就报错退出）：
#   1. Rust toolchain + MSVC 目标：
#        rustup target add x86_64-pc-windows-msvc
#   2. Visual Studio Build Tools（带「使用 C++ 的桌面开发」）。
#       必须装，因为 rusqlite 开了 bundled 特性，要用 cl.exe 编译 SQLite 的 C 源码。
#   3. 目标机器需有 WebView2 Runtime（Win11 自带；Win10 一般随 Edge 装好了）。
#
# 用法（在 PowerShell 里）：
#   .\scripts\build-win.ps1
#   .\scripts\build-win.ps1 -Target aarch64-pc-windows-msvc
#   .\scripts\build-win.ps1 -SkipTests

param(
    [string]$Target = "x86_64-pc-windows-msvc",
    [string]$OutDir = "..\dist\windows",
    [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

Write-Host "== 环境检查" -ForegroundColor Cyan

# 1) Rust 目标是否已安装
$installed = & rustup target list --installed
if ($installed -notcontains $Target) {
    throw "缺少 Rust 目标 $Target。请先运行： rustup target add $Target"
}
Write-Host "   target  OK  $Target"

# 2) C 编译器：rusqlite bundled 需要它
$cl = Get-Command cl.exe -ErrorAction SilentlyContinue
if (-not $cl) {
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $vswhere) {
        $vsPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if ($vsPath) {
            Write-Host "   找到 Visual Studio：$vsPath" -ForegroundColor Yellow
            throw "cl.exe 不在当前 PATH。请从「x64 Native Tools Command Prompt」启动 PowerShell，或先运行 vcvars64.bat。"
        }
    }
    throw "找不到 cl.exe。请安装 Visual Studio Build Tools 的「使用 C++ 的桌面开发」组件。"
}
Write-Host "   cl.exe  OK  $($cl.Source)"

# 3) 图标（缺了 Tauri 的 generate_context 会直接编译失败）
if (-not (Test-Path "icons/icon.ico")) {
    throw "缺少 icons/icon.ico。请在 macOS 侧运行 node scripts/build-icon.mjs 后一并提交。"
}

if (-not $SkipTests) {
    Write-Host "== 单元测试" -ForegroundColor Cyan
    cargo test --release --target $Target
    if ($LASTEXITCODE -ne 0) { throw "测试失败" }
}

Write-Host "== 编译 release" -ForegroundColor Cyan
cargo build --release --target $Target
if ($LASTEXITCODE -ne 0) { throw "编译失败" }

$exe = "target\$Target\release\wb-fam-pet.exe"
if (-not (Test-Path $exe)) { throw "产物不存在：$exe" }

Write-Host "== 组装发布目录" -ForegroundColor Cyan
if (Test-Path $OutDir) { Remove-Item $OutDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

# 用 ASCII 文件名：中文 exe 名在某些解压工具/老系统上会乱码
Copy-Item $exe (Join-Path $OutDir "wb-fam-pet.exe")

$readme = @"
梵·醺儿 · WorkBuddy 桌宠（Windows 版）

启动：双击 wb-fam-pet.exe
退出：右键点击任务栏托盘图标 -> 退出（或看板右上角齿轮 -> 收起后再从托盘退出）

要求：
  - Windows 10 1809 及以上 / Windows 11
  - WebView2 Runtime（Win11 自带；Win10 通常已随 Edge 安装，
    没有的话从 https://developer.microsoft.com/microsoft-edge/webview2/ 下载 Evergreen Runtime）

如果点击托盘图标没反应：
  图标可能被收进了任务栏的「隐藏的图标」溢出区（^）。
  把它拖到任务栏常显区即可——Windows 的 Shell_NotifyIconGetRect 对隐藏图标会失败，
  这不是程序的问题。

数据来源：%USERPROFILE%.workbuddyworkbuddy.db（只读）
"@
Set-Content -Path (Join-Path $OutDir "README.txt") -Value $readme -Encoding UTF8

Write-Host "== 压缩" -ForegroundColor Cyan
$zip = Join-Path (Split-Path $OutDir -Parent) "wb-fam-pet-win64.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $OutDir "*") -DestinationPath $zip

Write-Host ""
Write-Host "完成：" -ForegroundColor Green
Write-Host "  目录：$((Resolve-Path $OutDir).Path)"
Write-Host "  压缩包：$((Resolve-Path $zip).Path)"
