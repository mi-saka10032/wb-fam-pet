#!/bin/bash
# 打包成 macOS .app。
#
# 为什么必须走 .app + open：直接从 shell 跑可执行文件时，进程属于当前 shell 的进程组，
# 会话一结束就被一起回收（表现为「跑一会儿就退出，退出码 0」）。
# 用 open 启动走 LaunchServices，进程挂到 launchd 之下，与会话无关。
#
# 用法：./scripts/build-app.sh [输出目录]
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="${1:-../dist}"
APP="$OUT/梵·醺儿.app"
ICON_SRC="${ICON_SRC:-../dsh-fam-pet/icon.png}"

echo "== 编译 release"
cargo build --release

echo "== 生成图标"
node scripts/build-icon.mjs "$ICON_SRC" icons

echo "== 组装 .app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp target/release/wb-fam-pet "$APP/Contents/MacOS/wb-fam-pet"
cp icons/icon.icns "$APP/Contents/Resources/wbpet.icns"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>wbpet</string>
  <key>CFBundleDisplayName</key><string>梵·醺儿</string>
  <key>CFBundleExecutable</key><string>wb-fam-pet</string>
  <key>CFBundleIdentifier</key><string>com.misakayu.wbpet</string>
  <key>CFBundleVersion</key><string>0.1.0</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>wbpet</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

codesign --force --sign - "$APP"
echo "== 完成：$APP"
echo "启动：open \"$APP\""