#!/bin/bash
# 从已构建的 .app 生成 dmg。
#
# 为什么不用 `cargo tauri build --bundles dmg`：
#   Tauri 2.13 的 bundle_dmg.sh 在本机 macOS 上直接失败：
#     grep: bad regex '/dev/disk4s': brackets ([ ]) not balanced
#     ERROR: unable to proceed with final disk image creation
#   它用 grep 解析 hdiutil 输出找挂载的设备名，遇到带分区号的 /dev/disk4s1 就炸。
#   这是 bundler 的 bug，与我们的代码无关，`.app` 本身构建是成功的。
#   所以这里改成 build app + hdiutil 自己装。
#
# 用法：./scripts/make-dmg.sh <app 路径> <输出 dmg> [卷名]
set -euo pipefail

APP="$1"
OUT="$2"
VOL="${3:-wb-fam-pet}"

if [ ! -d "$APP" ]; then echo "找不到 .app：$APP" >&2; exit 1; fi

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

# dmg 里放 app + Applications 快捷方式，用户拖进去即可安装
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
hdiutil create -volname "$VOL" -srcfolder "$STAGE" -ov -format UDZO "$OUT" >/dev/null

echo "生成：${OUT}（$(du -h "$OUT" | cut -f1)）"