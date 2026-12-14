#!/bin/bash
# 同步版本号：Cargo.toml 与 tauri.conf.json 必须一致，否则发布流程会拒绝打 tag。
# 用法：./scripts/bump-version.sh 0.0.2
set -euo pipefail
cd "$(dirname "$0")/.."
V="${1:?用法: ./scripts/bump-version.sh <版本号，如 0.0.2>}"
if ! [[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then echo "版本号格式应为 x.y.z" >&2; exit 1; fi
sed -i.bak "s/^version = \".*\"$/version = \"$V\"/" Cargo.toml && rm -f Cargo.toml.bak
node -e "const f='tauri.conf.json';const fs=require('fs');const d=JSON.parse(fs.readFileSync(f));d.version='$V';fs.writeFileSync(f,JSON.stringify(d,null,2)+'\n')"
echo "已更新到 $V"
grep -n '^version' Cargo.toml
node -e "console.log('tauri.conf.json version =', require('./tauri.conf.json').version)"
