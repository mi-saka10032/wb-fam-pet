#!/usr/bin/env node
// 由一张 PNG 生成多尺寸 .ico（Windows）与 .icns（macOS）。
// ICO 里直接放 PNG 数据（Vista 起支持），比 BMP 编码简单且不丢 alpha。
//
// 用法：node scripts/build-icon.mjs <源 png> <输出目录>
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'

const run = promisify(execFile)
const src = process.argv[2]
const outDir = process.argv[3] || 'icons'
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

await mkdir(outDir, { recursive: true })
const tmp = path.join(outDir, '.tmp-icon')
await rm(tmp, { recursive: true, force: true })
await mkdir(tmp, { recursive: true })

// 缩放用 sips（macOS 自带）。
for (const s of ICO_SIZES) {
  await run('sips', ['-z', String(s), String(s), src, '--out', path.join(tmp, 'i' + s + '.png')])
}

// —— ICO ——
const imgs = []
for (const s of ICO_SIZES) imgs.push({ size: s, data: await readFile(path.join(tmp, 'i' + s + '.png')) })
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(imgs.length, 4)
let offset = 6 + imgs.length * 16
const entries = []
for (const im of imgs) {
  const e = Buffer.alloc(16)
  const dim = im.size >= 256 ? 0 : im.size
  e.writeUInt8(dim, 0)
  e.writeUInt8(dim, 1)
  e.writeUInt8(0, 2)
  e.writeUInt8(0, 3)
  e.writeUInt16LE(1, 4)
  e.writeUInt16LE(32, 6)
  e.writeUInt32LE(im.data.length, 8)
  e.writeUInt32LE(offset, 12)
  offset += im.data.length
  entries.push(e)
}
await writeFile(path.join(outDir, 'icon.ico'), Buffer.concat([header, ...entries, ...imgs.map(m => m.data)]))
console.log('icon.ico  ' + imgs.length + ' 个尺寸：' + ICO_SIZES.join('/'))

// —— ICNS（仅 macOS 可用 iconutil）——
try {
  const iconset = path.join(tmp, 'icon.iconset')
  await mkdir(iconset, { recursive: true })
  const pairs = [[16, 'icon_16x16'], [32, 'icon_16x16@2x'], [32, 'icon_32x32'], [64, 'icon_32x32@2x'],
    [128, 'icon_128x128'], [256, 'icon_128x128@2x'], [256, 'icon_256x256'], [512, 'icon_256x256@2x'],
    [512, 'icon_512x512'], [1024, 'icon_512x512@2x']]
  for (const pair of pairs) {
    await run('sips', ['-z', String(pair[0]), String(pair[0]), src, '--out', path.join(iconset, pair[1] + '.png')])
  }
  await run('iconutil', ['-c', 'icns', iconset, '-o', path.join(outDir, 'icon.icns')])
  console.log('icon.icns 已生成')
} catch (e) {
  console.log('跳过 .icns（非 macOS 或缺 iconutil）')
}

await rm(tmp, { recursive: true, force: true })
