// 播放器：双缓冲 <video> 交叉淡化 + canvas 还原 alpha。
//
// 与上游的关键差异：上游直接播 VP9-alpha 的 WebM，WebKit 能解但会丢透明（实测 alpha 恒为 255）。
// 这里每段素材是「左半画面 + 右半遮罩」拼成的 H.264，解码后用 canvas 把右半当 alpha 贴回去，
// 再把 canvas 画到屏幕。因为每帧都要过一遍 getImageData/putImageData，
// 用 640x524 的离屏 canvas + willReadFrequently，避免被判定为 GPU 纹理而反复回读。

const FADE_MS = 110

export function createPlayer(opts) {
  const stage = opts.stage
  const manifest = opts.manifest
  const baseUrl = opts.baseUrl || ''
  const onFail = opts.onFail || function () {}
  const onEnd = opts.onEnd || function () {}
  let paused = false

  const W = manifest.width || 640
  const H = manifest.height || 524

  // 离屏：解出的原始帧（含右半遮罩）与合成结果
  const raw = document.createElement('canvas')
  raw.width = W * 2; raw.height = H
  const rawCtx = raw.getContext('2d', { willReadFrequently: true })

  const poster = document.createElement('img')
  poster.alt = ''
  poster.draggable = false
  poster.src = baseUrl + (manifest.poster || 'assets/pet/poster.png')
  poster.style.cssText = 'position:absolute;pointer-events:none;transition:opacity .2s'

  function makeLayer() {
    const wrap = document.createElement('div')
    wrap.className = 'layer'
    wrap.style.cssText = 'position:absolute;opacity:0;transition:opacity ' + FADE_MS + 'ms linear;pointer-events:none'
    const video = document.createElement('video')
    video.muted = true; video.playsInline = true; video.autoplay = false
    video.setAttribute('muted', ''); video.setAttribute('playsinline', '')
    video.style.display = 'none'
    const canvas = document.createElement('canvas')
    canvas.width = W; canvas.height = H
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;object-fit:contain;pointer-events:none'
    wrap.appendChild(video); wrap.appendChild(canvas)
    stage.appendChild(wrap)
    const L = { wrap, video, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), raf: 0, composited: 0 }
    // 只有前台层播完才算这一段结束，避免淡出中的旧层误报
    video.addEventListener('ended', function () { if (layers[front] === L) onEnd() })
    video.addEventListener('error', function () { if (!failed) { failed = true; poster.style.opacity = '1'; onFail(video.currentSrc) } })
    return L
  }

  stage.appendChild(poster)
  const layers = [makeLayer(), makeLayer()]
  let front = 0
  let currentName = null
  let currentLoop = false
  let failed = false

  // 把当前视频帧合成到 canvas；只在有新帧时做像素处理
  function drawFrame(L) {
    const v = L.video
    if (!v.videoWidth || v.readyState < 2) return
    if (L.composited === v.currentTime) return
    L.composited = v.currentTime
    rawCtx.clearRect(0, 0, W * 2, H)
    rawCtx.drawImage(v, 0, 0, W * 2, H)
    let src
    try {
      src = rawCtx.getImageData(0, 0, W * 2, H)
    } catch (e) { return }
    const d = new Uint8ClampedArray(W * H * 4)
    const sd = src.data
    for (let y = 0; y < H; y++) {
      const row = y * W * 2 * 4
      const out = y * W * 4
      for (let x = 0; x < W; x++) {
        const si = row + x * 4
        const mi = row + (x + W) * 4
        const oi = out + x * 4
        d[oi] = sd[si]; d[oi + 1] = sd[si + 1]; d[oi + 2] = sd[si + 2]
        d[oi + 3] = sd[mi]
      }
    }
    L.ctx.putImageData(new ImageData(d, W, H), 0, 0)
  }

  function pump(L) {
    const tick = function () {
      drawFrame(L)
      L.raf = requestAnimationFrame(tick)
    }
    cancelAnimationFrame(L.raf)
    L.raf = requestAnimationFrame(tick)
  }

  function stop(L) {
    cancelAnimationFrame(L.raf)
    L.raf = 0
  }

  function play(name, options) {
    const clip = manifest.clips[name]
    if (!clip) return false
    const loop = options && options.loop !== undefined ? options.loop : !!clip.loop
    if (name === currentName && loop) return false

    const back = 1 - front
    const L = layers[back]
    const url = baseUrl + clip.file
    // 同一段单次动作再来一遍：直接回到 0，不换层，避免闪烁
    if (name === currentName && !loop) {
      const F = layers[front]
      try { F.video.currentTime = 0 } catch (e) {}
      if (!paused) F.video.play().catch(function () {})
      return true
    }
    stop(L)
    currentName = name
    currentLoop = loop
    L.video.loop = loop
    L.video.src = url
    L.video.load()
    L.composited = -1
    if (!paused) {
      const p = L.video.play()
      if (p && p.catch) p.catch(function () {})
      pump(L)
    }

    // 交叉淡化：新层从 0 到 1，旧层到 0
    const old = layers[front]
    L.wrap.style.opacity = '1'
    old.wrap.style.opacity = '0'
    poster.style.opacity = '0'
    front = back
    setTimeout(function () { stop(old) }, FADE_MS + 60)
    return true
  }

  /** 窗口 set_size 后 WKWebView 会重建 canvas backing store 导致画面空白，
   *  但 drawFrame 按 currentTime 去重会以为已画过而跳过。重置标记强制重画。 */
  function redraw() {
    for (const L of layers) L.composited = -1
    // 让前台层重新开始泵（原 rAF 可能已停）
    pump(layers[front])
  }

  function pauseAll() {
    paused = true
    for (const L of layers) { try { L.video.pause() } catch (e) {} stop(L) }
  }

  function resumeAll() {
    paused = false
    const L = layers[front]
    L.video.play().catch(function () {})
    pump(L)
  }

  return { play, pauseAll, resumeAll, redraw, get current() { return currentName } }
}