#!/usr/bin/env node
// 把 VP9-alpha 的 WebM 转成「画面|遮罩」左右拼合的 H.264 MP4。
// 原因：macOS 的 WKWebView 能解 VP9，但会把 alpha 通道丢掉（实测角落像素 alpha=255）。
// 拼合后由前端 canvas 逐帧还原 alpha，实测角落 alpha=0、角色内部 255，干净可用。
import { readdir, mkdir, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'

const run = promisify(execFile)
const SRC = process.argv[2] || './assets/pet'
const OUT = process.argv[3] || './assets/video'

await mkdir(OUT, { recursive: true })
const files = (await readdir(SRC)).filter(f => f.endsWith('.webm')).sort()

let total = 0
for (const f of files) {
  const name = path.basename(f, '.webm')
  const dest = path.join(OUT, name + '.mp4')
  const args = [
    '-y', '-v', 'error',
    '-c:v', 'libvpx-vp9', '-i', path.join(SRC, f),
    '-filter_complex',
    '[0:v]format=rgba,split[a][b];[a]format=rgb24[c];[b]alphaextract[m];[c][m]hstack[out]',
    '-map', '[out]',
    '-c:v', 'libx264', '-crf', '20', '-preset', 'medium',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    dest,
  ]
  await run('ffmpeg', args)
  const s = await stat(dest)
  total += s.size
  console.log(name.padEnd(16), (s.size / 1024).toFixed(0).padStart(5) + ' KB')
}
console.log('---', files.length, '段，合计', (total / 1024 / 1024).toFixed(2), 'MB')
