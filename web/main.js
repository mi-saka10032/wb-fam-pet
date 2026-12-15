// 主入口。行为与视觉均按上游 dsh-fam-pet 移植，数据源换成 WorkBuddy 本地库。
//
// 只显示当前会话的上下文使用情况（上游就是这么设计的）：会话名不单独占一行，
// 它出现在气泡头顶的标签位；正文是台词；进度条是醉度；脚下三行数字是今日/上下文/醉度。
import { createPlayer } from './pet/player.js'
import { createMachine } from './pet/machine.js'
import { LINES, loadLines, pick, pickPool } from './pet/lines.js'
import { createSfx } from './core/sfx.js'
import { settings, loadSettings, saveSettings } from './core/settings.js'
import { drunkStage, drunkLevel, clamp, BUBBLE_SCALE_BASE } from './core/protocol.js'

window.addEventListener('error', e => showErr(e.message + ' @ ' + (e.filename || '').split('/').pop() + ':' + e.lineno))
window.addEventListener('unhandledrejection', e => showErr('rejection: ' + ((e.reason && e.reason.message) || e.reason)))
function showErr(msg) {
  let el = document.getElementById('err')
  if (!el) { el = document.createElement('div'); el.id = 'err'; document.body.appendChild(el) }
  el.textContent = msg
}

const T = window.__TAURI__ || null
const invoke = T && T.core ? T.core.invoke : null
const listen = T && T.event ? T.event.listen : null
const $ = r => document.querySelector('[data-role=' + r + ']')

loadSettings()
const sfx = createSfx(() => settings)
await loadLines('pet/lines.json')

const manifest = await (await fetch('manifest.json')).json()
const stage = document.getElementById('stage')
let machine = null
const player = createPlayer({ stage, manifest, baseUrl: '', onEnd: () => machine && machine.onEnded() })

window.__plays = []
window.__hist = []   // 差分判定历史：{t, from, to, tokenDrop, fired}
const _play = player.play
player.play = function (n, o) { window.__plays.push(n); return _play(n, o) }

let percent = null
let level = 0
let snap = null
machine = createMachine({ player, manifest, getLevel: () => level, getPercent: () => percent })
machine.start()

// —— 气泡：与上游 bubble.js 同一套 DOM/样式，这里只做渲染与计时 ——
const bubbleEl = document.getElementById('bubble')
let hideTimer = 0
let hideFxTimer = 0
let lastSayAt = 0
let lastText = ''
let lastForceAt = 0
let currentText = ''

function durationFor(text) {
  return clamp(2600 + String(text || '').length * 128, 3200, 11000)
}

/** 台词节流规则照搬上游：普通 1.6s 内不重复刷屏，force 4s 一次 */
function say(pool, options) {
  const opts = options || {}
  if (!settings.bubble) return null
  const now = Date.now()
  // always：用户主动点击，要求「点一次换一句」，跳过节流；
  // 其余由宿主事件驱动的台词仍按上游规则节流，避免刷屏。
  if (!opts.always) {
    if (opts.force) { if (now - lastForceAt < 4000) return null }
    else if (now - lastSayAt < 1600) return null
  }
  const list = pickPool(pool, level)
  if (!list || !list.length) return null
  let text = pick(list)
  // 用户要求「点一次换一句」：连抽两次不重样（池里至少两句时）
  if (text && text === lastText && list.length > 1) {
    for (let i = 0; i < 6 && text === lastText; i++) text = pick(list)
  }
  if (!text) return null
  lastSayAt = now
  lastText = text
  if (opts.force) lastForceAt = now
  showBubble(text, opts)
  sfx.play('pop')
  return text
}

// 看板常开：卡片常驻，只换正文，不自动隐藏。
// （上游气泡是浮在桌面上的，几秒后消失；这里的卡片本身就是看板，
//   隐藏会在窗口顶部留一片透明死区，反而挡住下面的点击）
function showBubble(text, opts) {
  currentText = text
  $('text').textContent = text
  if (!cardVisible) return   // 卡片没亮出来时只记下台词，等点她再显示
  bubbleEl.dataset.state = 'in'
  bubbleEl.style.display = ''
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0 }
  fit()
}

function hideBubble() {
  bubbleEl.dataset.state = 'out'
}

// —— 卡片显隐：打开时只给她，点一次才亮出气泡，10s 后自动收起 ——
// 与上游「气泡浮在桌面上几秒后消失」一致；窗口尺寸会随卡片显隐重新贴合，
// 不会在顶部留下一片透明死区挡住点击。
let cardVisible = false
let cardTimer = 0

/** 点角色后亮出卡片，并重新计时 10 秒 */
function revealCard() {
  cardVisible = true
  bubbleEl.style.display = ''
  bubbleEl.dataset.state = 'in'
  if (cardTimer) clearTimeout(cardTimer)
  cardTimer = setTimeout(() => {
    cardVisible = false
    hideBubble()
    bubbleEl.style.display = 'none'
    fit()   // 卡片收起后窗口收缩到只剩动画，避免透明死区
  }, 5000)
  fit()
}

/** 收起整个看板时：卡片隐藏 + 停掉计时；展开时默认仍只给动画 */
function showCard(on) {
  if (!on && cardTimer) { clearTimeout(cardTimer); cardTimer = 0 }
  cardVisible = false
  bubbleEl.style.display = 'none'
  if (on) bubbleEl.dataset.state = 'in'
  fit()
}

/** 报账：WorkBuddy 报今日 Credits；Cursor 本地没有额度，只报上下文 */
function bill() {
  let c
  if (!snap || !snap.ok) c = '还没连上账本呢，亲爱的。'
  else if (snap.source === 'cursor') c = '上下文 ' + (percent == null ? '—' : percent.toFixed(1) + '%') + '。额度在 Cursor 云端，这边对不上。'
  else c = '今日 ' + fmtC(snap.today_credit) + ' Credits，上下文 ' + (percent == null ? '—' : percent.toFixed(1) + '%')
  showBubble(c, { durationMs: 9000 })
  sfx.play('pop')
}

// —— 标签 / 进度 / 底账（上游 statusTag）：阶段 + 百分比 ——
function statusTag() {
  const stage = drunkStage(percent == null ? 0 : percent)
  return percent == null ? stage.label : stage.label + ' ' + percent.toFixed(0) + '%'
}

const fmtC = n => (Number(n) || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtK = n => n == null ? '—' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : (n / 1e3).toFixed(1) + 'k'

function sourceLabel(name) {
  return name === 'cursor' ? 'Cursor' : 'WorkBuddy'
}

function renderBubble() {
  $('tag').textContent = statusTag()
  $('meter').style.width = clamp(percent == null ? 0 : percent, 0, 100).toFixed(1) + '%'
  const today = $('today')
  if (snap && snap.credits_known) {
    today.textContent = fmtC(snap.today_credit) + ' Credits'
    today.title = ''
  } else if (snap && snap.source === 'cursor') {
    today.textContent = '—'
    today.title = 'Cursor 的额度在云端，本地数据库里没有这笔账'
  } else {
    today.textContent = snap ? fmtC(snap.today_credit) + ' Credits' : '—'
    today.title = ''
  }
  $('tokens').textContent = snap && snap.ok ? fmtK(snap.used_tokens) + ' / ' + fmtK(snap.window_tokens) : '—'
  $('pct').textContent = percent == null ? '—' : percent.toFixed(0) + '%'
  const suf = document.querySelector('[data-role=suffix]')
  if (suf) suf.textContent = sourceLabel(snap && snap.source ? snap.source : settings.source)
}

// —— 设置应用（大小 / 透明度 / 气泡大小 / 镜像）——
function applySettings() {
  const petwrap = document.getElementById('petwrap')
  const w = Math.round(182 * (Number(settings.size) || 1))
  petwrap.style.width = w + 'px'
  petwrap.style.height = w + 'px'
  // 只改角色的透明度变量；#app 的 opacity 交给 body.closed 控制
  document.getElementById('petwrap').style.setProperty('--pet-opacity', String(settings.opacity))
  document.documentElement.style.setProperty('--bubble-scale', String((Number(settings.bubbleScale) || BUBBLE_SCALE_BASE) / 100))
  // 镜像：auto 时按窗口在屏幕右半边判断（上游按 cx > vp.w/2）
  const flip = settings.mirror === 'always' ? true
    : settings.mirror === 'never' ? false
    : (snap && snap.on_right === true)
  document.getElementById('petwrap').classList.toggle('flip', flip)
  const suf = document.querySelector('[data-role=suffix]')
  if (suf) suf.textContent = sourceLabel(settings.source)
  const p = document.getElementById('panel')
  if (p && !p.hidden) syncPanel()
  fit()
}

// —— 设置面板 ——
function syncPanel() {
  const p = document.getElementById('panel')
  p.querySelector('[data-set=size]').value = Math.round(settings.size * 100)
  p.querySelector('[data-out=size]').textContent = Math.round(settings.size * 100) + '%'
  p.querySelector('[data-set=opacity]').value = Math.round(settings.opacity * 100)
  p.querySelector('[data-out=opacity]').textContent = Math.round(settings.opacity * 100) + '%'
  p.querySelector('[data-set=bubbleScale]').value = Math.round(settings.bubbleScale)
  p.querySelector('[data-out=bubbleScale]').textContent = Math.round(settings.bubbleScale) + '%'
  p.querySelector('[data-set=volume]').value = Math.round(settings.volume * 100)
  p.querySelector('[data-out=volume]').textContent = Math.round(settings.volume * 100) + '%'
  p.querySelector('[data-set=bubble]').checked = !!settings.bubble
  p.querySelector('[data-set=sound]').checked = !!settings.sound
  p.querySelectorAll('[data-seg=mirror] button').forEach(b => {
    b.setAttribute('data-on', b.getAttribute('data-val') === settings.mirror ? '1' : '0')
  })
  const src = settings.source === 'cursor' ? 'cursor' : 'workbuddy'
  p.querySelectorAll('[data-seg=source] button').forEach(b => {
    b.setAttribute('data-on', b.getAttribute('data-val') === src ? '1' : '0')
  })
}
function openPanel(open) {
  const p = document.getElementById('panel')
  p.hidden = !open
  if (open) syncPanel()
  fit()
}

// 面板交互
document.getElementById('panel').addEventListener('input', e => {
  const k = e.target.getAttribute && e.target.getAttribute('data-set')
  if (!k) return
  if (e.target.type === 'range') {
    const v = Number(e.target.value)
    settings[k] = k === 'size' ? v / 100 : k === 'opacity' ? v / 100 : k === 'volume' ? v / 100 : v
  } else if (e.target.type === 'checkbox') {
    settings[k] = e.target.checked
    document.body.classList.toggle('no-bubble', !settings.bubble)
  }
  saveSettings()
  applySettings()
})
document.getElementById('panel').addEventListener('click', e => {
  const srcBtn = e.target.closest && e.target.closest('[data-seg=source] button')
  if (srcBtn) {
    settings.source = srcBtn.getAttribute('data-val') === 'cursor' ? 'cursor' : 'workbuddy'
    saveSettings()
    applySettings()
    if (invoke) invoke('set_source', { source: settings.source }).then(s => apply(s)).catch(e => console.warn('[wbpet] set_source', e))
    return
  }
  const seg = e.target.closest && e.target.closest('[data-seg=mirror] button')
  if (seg) { settings.mirror = seg.getAttribute('data-val'); saveSettings(); applySettings(); return }
  const act = e.target.closest && e.target.closest('[data-act]')
  if (!act) return
  const a = act.getAttribute('data-act')
  if (a === 'bill') { revealCard(); bill() }
  if (a === 'home') { openPanel(false); if (invoke) invoke('hide_panel') }
  if (a === 'done') openPanel(false)
})

// —— 顶栏按钮 ——
bubbleEl.addEventListener('click', e => {
  const act = e.target.closest && e.target.closest('[data-act]')
  if (!act || !invoke) return
  const a = act.getAttribute('data-act')
  if (a === 'settings') openPanel(true)
  if (a === 'close') invoke('hide_panel')
})

// —— 点她 / 拖她 ——
// 按住角色拖动窗口；按下到抬起位移小于阈值算「点击」（换台词+动作），否则算拖拽。
// 原来的 click 监听拆成 pointer 手势，避免拖拽结束浏览器又补一个 click 导致误触。
const hit = document.getElementById('hit')
let lastClickAt = 0

function onPetClick() {
  const now = Date.now()
  if (now - lastClickAt < 260) return   // 上游的连点去抖
  lastClickAt = now
  sfx.play('clink')
  // 点一次：亮出卡片并重新开始 10 秒计时（每次点击都续期）
  revealCard()
  if (machine.getBase() === 'idle' && percent != null && percent > 60) {
    // >60% 待机点击：上游会播 Standby_C01 并蠕动到另一侧
    machine.fire('interact')
    say('interact', { force: true, always: true })
    return
  }
  if (!settings.bubble) {
    // 关掉气泡后只「演」不说：随机一个小动作
    const acts = ['interact', 'cheer', 'drink', 'victory', 'bow']
    machine.fire(acts[Math.floor(Math.random() * acts.length)])
    return
  }
  machine.fire('interact')
  say('interact', { force: true, always: true })
}

// 自检钩子原本用 hit.click() 触发，改为调用统一的处理函数
window.__click = onPetClick
// 托盘「回到菜单栏图标旁」会清掉锚点后调它，重新贴合
window.__refit = () => fit()

// 拖拽交给 Tauri 原生（data-tauri-drag-region → performWindowDragWithEvent）：
// 系统级处理鼠标移动，没有 JS→IPC 坐标往返，跟手且天然跨屏。
// 代价：mousedown 时 drag.js 会 stopImmediatePropagation 并进入系统模态循环，
// 期间 JS 暂停 —— 正好符合「拖拽时其它功能全部暂停」。
//
// 拖拽结束的判定用 tauri://move（窗口真的移动了才发），不依赖 mouseup 是否派发。
// 点击（没移动）则靠 mouseup/click 兜底。
let drag = null
let dragPauseTimer = 0   // 移动停止后延迟恢复动画的防抖

hit.addEventListener('mousedown', e => {
  if (e.button !== 0) return
  const wrap = document.getElementById('petwrap').getBoundingClientRect()
  drag = {
    sx: e.clientX, sy: e.clientY,
    ox: wrap.left + wrap.width / 2,
    oy: wrap.top + wrap.height / 2,
    moved: false,
  }
  // 立即暂停动画：原生拖拽期间页面不渲染，暂停可避免 CPU 合成出现空白帧
  player.pauseAll()
}, { capture: true })   // 捕获阶段：早于 drag.js 的冒泡监听被拦之前执行

// 窗口真的被移动了 —— 这是「拖拽」的可靠信号（系统发出，不依赖 DOM 鼠标事件）
if (listen) {
  listen('tauri://move', () => {
    if (!drag) return
    drag.moved = true
    // 每次移动重置防抖：停止 180ms 后认为拖拽结束，恢复动画并重设锚点
    if (dragPauseTimer) clearTimeout(dragPauseTimer)
    dragPauseTimer = setTimeout(() => {
      const d = drag
      drag = null
      if (!document.body.classList.contains('closed')) player.resumeAll()
      if (d && invoke) invoke('sync_anchor', { petOx: d.ox, petOy: d.oy }).catch(e => console.warn('[wbpet] sync_anchor', e))
    }, 180)
  }).catch(() => {})
}

// mouseup：没发生移动就是点击 → 换台词；同时兜底恢复动画（防止 tauri://move 丢失）
window.addEventListener('mouseup', e => {
  if (!drag) return
  const d = drag
  const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy)
  if (!d.moved && dist < 5) {
    drag = null
    if (dragPauseTimer) { clearTimeout(dragPauseTimer); dragPauseTimer = 0 }
    if (!document.body.classList.contains('closed')) player.resumeAll()
    onPetClick()   // 点击换台词
  }
  // 已判定为拖拽时什么都不做，交给 tauri://move 的防抖收尾
}, true)


// —— 快照 → 醉度/事件 ——
let prev = null
function apply(s) {
  if (!s) return
  snap = s
  percent = s.ok ? s.context_percent : null
  level = drunkLevel(percent == null ? 0 : percent)
  renderBubble()

  if (prev && prev.source && s.source && prev.source !== s.source) {
    machine.setBase(s.running ? 'think' : 'idle')
    prev = s
    return
  }
  if (!prev || !prev.ok || !s.ok) { prev = s; return }
  const p0 = prev.context_percent || 0, p1 = s.context_percent || 0
  if (s.session_id !== prev.session_id) {
    machine.fire('bow'); say('idle')
  } else {
    // 上下文压缩：占比回落 2 个点，或实际 token 掉了 3 万以上（占 1M 窗口约 3%）
    const tokenDrop = Number(prev.used_tokens || 0) - Number(s.used_tokens || 0)
    const fired = p0 - p1 >= 2 || tokenDrop >= 30000
    window.__hist.push({ t: Date.now(), from: +p0.toFixed(1), to: +p1.toFixed(1), drop: tokenDrop, fired })
    if (window.__hist.length > 60) window.__hist.shift()
    console.log('[wbpet] 差分', p0.toFixed(1), '->', p1.toFixed(1), 'tokenDrop', tokenDrop, fired ? '触发压缩' : '')
    if (fired) {
      machine.fire('compaction')
      say('compaction', { always: true })
    }
    if (p1 - p0 >= 1.5) {
      const heavy = (s.used_tokens || 0) - (prev.used_tokens || 0) >= 50000
      machine.fire('drink', { heavy }); sfx.play('clink')
    }
    if (prev.running && !s.running) { machine.fire('cheer'); say('turnEnd'); sfx.play('clink') }
    if ((s.level || 0) > (prev.level || 0)) { sfx.play('hic'); say(s.level >= 4 ? 'blackout' : 'drunk') }
  }
  machine.setBase(s.running ? 'think' : 'idle')
  prev = s
}

// —— 闲时搭话：上游逻辑 —— 30s 一拍，超过 12 分钟且 50% 概率说一句；气泡开着时不插话
let greeted = false
let lastChatAt = Date.now()
setInterval(() => {
  if (!settings.bubble || document.getElementById('panel').hidden === false) return
  if (Date.now() - lastChatAt < 12 * 60000) return
  if (Math.random() > 0.5) return
  if (bubbleEl.dataset.state === 'in') return
  lastChatAt = Date.now()
  say(level >= 4 ? 'blackout' : level >= 2 ? 'drunk' : 'idle')
}, 30000)

// —— 朝向：角色贴着托盘图标那一侧，卡片跟在后面 ——
let edge = 'top'

function applyEdge(next) {
  if (!next) return
  edge = next
  document.body.dataset.pos = next
  fit()
}

/** 按朝向量内容尺寸，交给 Rust 定窗口大小并贴到图标外侧 */
let fitTimer = 0
function fit() {
  // 等这一帧布局算完再量（换台词/换字号后高度会变）
  if (fitTimer) cancelAnimationFrame(fitTimer)
  fitTimer = requestAnimationFrame(measureAndLayout)
}

function measureAndLayout() {
  fitTimer = 0
  if (!invoke) return
  const card = document.querySelector('#bubble .panel')
  const cardH = card ? card.offsetHeight : 150
  const petBox = document.getElementById('petwrap').offsetHeight || 182
  const cardW = document.getElementById('bubble').offsetWidth || 336
  const gap = 4
  const vertical = edge === 'top' || edge === 'bottom'
  const w = vertical ? Math.max(cardW, petBox) : cardW + petBox + gap
  const h = vertical ? cardH + petBox + gap : Math.max(cardH, petBox)
  // 多留几个像素给卡片 -0.7° 倾斜与尾巴，避免被窗口裁掉
  // pet_ox/pet_oy：角色中心相对窗口左上角的偏移（逻辑像素），
  // 供 Rust 在「用户拖过之后」按角色位置反推窗口位置
  const wrapRect = document.getElementById('petwrap').getBoundingClientRect()
  const pet_ox = wrapRect.left + wrapRect.width / 2
  const pet_oy = wrapRect.top + wrapRect.height / 2
  invoke('layout', { edge, w: Math.ceil(w) + 6, h: Math.ceil(h) + 20, petOx: pet_ox, petOy: pet_oy })
    .then(() => player.redraw())   // set_size 会清空 canvas，强制重画一帧
    .catch(e => console.warn('[wbpet] layout', e))
}

// 卡片尺寸一变（换台词换行、字号、设置面板显隐）就重新贴合，避免底部被窗口裁掉
if (typeof ResizeObserver === 'function') {
  const ro = new ResizeObserver(() => fit())
  ro.observe(document.querySelector('#bubble .panel'))
  ro.observe(document.getElementById('petwrap'))
}

function setOpen(open) {
  document.body.classList.toggle('closed', !open)
  if (open) { player.resumeAll(); showCard(true); applySettings() } else { player.pauseAll(); showCard(false); openPanel(false) }
}

document.addEventListener('contextmenu', e => e.preventDefault())
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !document.body.classList.contains('closed')) player.resumeAll()
})

// 演示：走真实的 apply() 差分路径注入一次上下文骤降（用于验证压缩动画）
window.__demoCompact = () => {
  const s = snap
  if (!s || !s.ok) return 'no-snapshot'
  window.__testMode = true
  const base = s.context_percent || 0
  const hiPct = Math.min(92, base + 28)
  const hi = { ...s, context_percent: hiPct, used_tokens: Math.round((s.used_tokens || 0) * 1.7), level: 3 }
  const lo = { ...s, context_percent: Math.max(4, base), used_tokens: s.used_tokens, level: 1 }
  apply(s)                        // 基线
  setTimeout(() => apply(hi), 300) // 先涨上去
  setTimeout(() => apply(lo), 1600) // 再骤降 → 触发压缩判定
  setTimeout(() => { window.__testMode = false }, 6000)
  return 'hi=' + hiPct + '% lo=' + Math.max(4, base) + '%'
}

// 自检：塞入一/二/三行的台词，观察窗口高度是否跟着变

window.__snapErr = () => ({ ok: !!snap && snap.ok, err: snap ? snap.error : null, sessions: snap ? (snap.sessions||[]).length : -1, title: snap ? snap.title : null })

// 自检钩子
window.__openSettings = () => openPanel(true)
window.__closeSettings = () => openPanel(false)
window.__linesCount = Object.keys(LINES).length
window.__setOpen = (v) => setOpen(!!v)
// 自检：连续点三次，看每次的台词是否都变；再模拟一次上下文压缩，看是否播 puke
window.__testClick = () => new Promise(res => {
  const out = []
  let i = 0
  const step = () => {
    if (i >= 3) { res(out.join(' | ')); return }
    i++
    onPetClick()
    setTimeout(() => {
      out.push(document.querySelector('[data-role=text]').textContent.slice(0, 12) +
        '[' + Array.from(document.querySelectorAll('video')).map(v => (v.currentSrc || '').split('/').pop()).join(',') + ']')
      step()
    }, 450)
  }
  step()
})
window.__testCompaction = () => new Promise(res => {
  window.__testMode = true
  window.__plays.length = 0
  const base = { ...snap, ok: true, session_id: 'selftest', running: false,
    context_percent: 60, used_tokens: 600000, window_tokens: 1000000 }
  apply(base)
  setTimeout(() => {
    apply({ ...base, context_percent: 35, used_tokens: 350000 })
    setTimeout(() => {
      window.__testMode = false
      res('plays=' + window.__plays.join(',') + ' / text=' +
        document.querySelector('[data-role=text]').textContent.slice(0, 12))
    }, 800)
  }, 400)
})
window.__probe = () => ({
  opacity: getComputedStyle(document.getElementById('app')).opacity,
  bubbleDisp: getComputedStyle(bubbleEl).display,
  closed: document.body.classList.contains('closed'),
  pos: document.body.dataset.pos,
  hitEvents: getComputedStyle(document.getElementById('app')).pointerEvents
})
window.__sayPool = (n) => (pickPool(n, level) || []).length
window.__dbg = () => ({
  state: bubbleEl.dataset.state,
  disp: bubbleEl.style.display,
  bubbleH: bubbleEl.offsetHeight,
  appH: document.getElementById('app').offsetHeight,
  meterW: document.querySelector('[data-role=meter]').style.width,
  meterRect: Math.round(document.querySelector('[data-role=meter]').getBoundingClientRect().width)
})

// —— 启动 ——
document.body.classList.toggle('no-bubble', !settings.bubble)
applySettings()
renderBubble()
if (invoke) {
  const src = settings.source === 'cursor' ? 'cursor' : 'workbuddy'
  let initial
  try { initial = await invoke('set_source', { source: src }) }
  catch (e) { initial = await invoke('snapshot') }
  apply(initial)
  if (listen) {
    // 自检时屏蔽真实轮询，避免测试数据被真实快照打断
    await listen('pet://state', e => { if (!window.__testMode) apply(e.payload) })
    await listen('pet://visibility', e => setOpen(!!e.payload))
    await listen('pet://edge', e => applyEdge(e.payload))
    applyEdge(await invoke('current_edge').catch(() => 'top'))
    // 页面加载可能早于窗口展开，is_open 前几次可能还是 false；轮询几次等它变 true
    // （WebKit 下 rAF 只在展开后才稳定跑，收起态下轮询用 setTimeout 计时）
    let tries = 0
    const waitOpen = async () => {
      const open = await invoke('is_open').catch(() => false)
      if (open) {
        setOpen(true)
        // 首次展开只准备一句招呼，不主动亮出卡片（默认只显示动画，点她才出气泡）
        if (!greeted) {
          greeted = true
          currentText = pick(pickPool('idle', level)) || '……'
          $('text').textContent = currentText
        }
        return
      }
      setOpen(false)
      if (++tries < 12) setTimeout(waitOpen, 300)
    }
    waitOpen()
  }
} else {
  apply({ ok: true, source: 'workbuddy', credits_known: true, fetched_at: Date.now(), title: '设计稿预览会话', running: true, context_percent: 47.5,
    used_tokens: 475000, window_tokens: 1000000, level: 2, today_credit: 96.03, on_right: false })
  setOpen(true)
}