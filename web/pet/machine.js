// 动作状态机 —— 从 dsh-fam-pet 移植，只把「数据来源」换成 WorkBuddy 快照。
//
// base：底层循环（idle 按上下文占用切，think 按醉度切）
// overlay：一次性动作，按优先级排队，播完回 base
const PRIORITY = { compaction:110, puke:100, interrupt:85, victory:80, cheer:70, drink:60, interact:55, bow:50 }
// interact 上游是 1400ms；这里降到 700ms —— 用户要求「点一次换一句台词」，
// 台词已不节流，动作若还卡 1.4s 会和台词脱节。
const COOLDOWN = { compaction:4000, puke:14000, interrupt:6000, victory:10000, cheer:9000, drink:5500, interact:700, bow:3000 }

const OVERLAY_POOLS = {
  compaction: [['puke','puke_b'],['puke','puke_b'],['puke','puke_b'],['puke','puke_b'],['puke','puke_b']],
  bow:        [['bow'],['bow'],['proposal_b','bow'],['proposal_b','cheer_b'],['cheer_c1','proposal_c']],
  // 索引对齐上游 DRUNK_STAGES：0 清醒(A) 1 微醺(A+) 2 上头(B) 3 烂醉(C) 4 狂醉(C 满醉)
  interact:   [['proposal_a','accepted_a'],['proposal_b','accepted_b'],['victory','accepted_b','proposal_b'],['proposal_c','accepted_c','victory_c'],['proposal_c','accepted_c','cheer_c1','victory_c']],
  drink:      [['drink'],['drink_a2','drink'],['drink_b1','drink_b2'],['drink_b2','drink_c1'],['drink_c2','drink_c1']],
  cheer:      [['cheer'],['cheer'],['cheer_b'],['cheer_c2','cheer_b'],['cheer_c1','cheer_c2']],
  victory:    [['accepted_a'],['accepted_b','victory'],['victory','accepted_b'],['victory_c','accepted_c'],['victory_c','accepted_c']],
  interrupt:  [['cower_a'],['cower_a'],['cower_b'],['puke_hold','cower_b'],['puke_b','puke_hold']],
  puke:       [['puke','puke_hold'],['puke_hold','puke'],['puke_b','puke'],['puke_c','puke_b'],['puke_soul','puke_c']],
}

const clamp = n => (n < 0 ? 0 : n > 4 ? 4 : Math.floor(Number(n) || 0))

export function idleClipForContext(percent) {
  const p = Number(percent)
  if (!Number.isFinite(p) || p < 30) return 'lean'
  if (p <= 60) return 'idle_b2'
  return 'idle_c3'
}

export function createMachine(opts) {
  const player = opts.player
  const manifest = opts.manifest
  const getLevel = opts.getLevel || (() => 0)
  const getPercent = opts.getPercent || (() => null)
  const rand = opts.rand || Math.random

  let base = 'idle', overlay = null, overlayTimer = 0, queue = []
  const lastFired = Object.create(null)

  const hasClip = n => !!(manifest.clips && manifest.clips[n])
  const pickFrom = list => {
    const pool = list.filter(hasClip)
    const p = pool.length ? pool : ['lean']
    return p[Math.floor(rand() * p.length) % p.length]
  }

  function baseClip() {
    if (base === 'think') {
      const want = clamp(getLevel()) >= 2 ? 'deal_b' : 'deal'
      return hasClip(want) ? want : 'deal'
    }
    const want = idleClipForContext(getPercent())
    return hasClip(want) ? want : 'idle_a'
  }

  function resolveOverlay(action, options) {
    if (action === 'compaction') return pickFrom(['puke', 'puke_b'])
    if (action === 'interact' && base === 'idle') {
      const pct = Number(getPercent())
      if (Number.isFinite(pct) && pct > 60 && hasClip('idle_c1')) return 'idle_c1'
    }
    const level = clamp(getLevel())
    if (action === 'drink' && options && options.heavy && level <= 1 && hasClip('drink_a2')) return 'drink_a2'
    if (action === 'puke' && options && options.soul && hasClip('puke_soul')) return 'puke_soul'
    const tiers = OVERLAY_POOLS[action]
    if (tiers) return pickFrom(tiers[level] || tiers[0])
    return hasClip(action) ? action : 'lean'
  }

  function playBase() { player.play(baseClip(), { loop: true }) }

  function onClipEnd() {
    if (overlayTimer) { clearTimeout(overlayTimer); overlayTimer = 0 }
    if (!overlay) { playBase(); return }
    overlay = null
    const next = queue.sort((a, b) => b.priority - a.priority).shift()
    if (next) { startOverlay(next.name, next.options); return }
    playBase()
  }

  function startOverlay(action, options) {
    if (overlayTimer) { clearTimeout(overlayTimer); overlayTimer = 0 }
    const clip = resolveOverlay(action, options)
    overlay = { name: action, clip, priority: PRIORITY[action] || 50 }
    lastFired[action] = Date.now()
    const dur = options && Number(options.durationMs) > 0 ? Number(options.durationMs) : (clip === 'idle_c1' ? 1050 : 0)
    if (dur > 0) {
      player.play(clip, { loop: true })
      overlayTimer = setTimeout(onClipEnd, dur)
    } else {
      player.play(clip, { loop: false })
      // 兜底：<video> 偶发不触发 ended（被打断/解码卡住），按片段时长 + 1.2s 收尾
      const meta = manifest.clips[clip] || {}
      const ms = (meta.duration || 3) * 1000 + 1200
      overlayTimer = setTimeout(onClipEnd, ms)
    }
  }

  function fire(action, options) {
    if (!PRIORITY[action]) return false
    const now = Date.now()
    const cd = COOLDOWN[action] || 0
    if (lastFired[action] && now - lastFired[action] < cd) return false
    if (overlay) {
      if ((PRIORITY[action] || 0) <= (overlay.priority || 0)) {
        if (!queue.some(q => q.name === action)) queue.push({ name: action, options, priority: PRIORITY[action] })
        queue.sort((a, b) => b.priority - a.priority)
        if (queue.length > 3) queue.length = 3
        return false
      }
    }
    startOverlay(action, options)
    return true
  }

  return {
    fire,
    setBase(b) { if (b !== base) { base = b; if (!overlay) playBase() } },
    getBase: () => base,
    start() { playBase() },
    onEnded() { if (overlay) onClipEnd() },
  }
}