// 极简音效：WebAudio 现场合成，不带音频文件（移植自上游 core/sfx.js）
//   clink 玻璃杯轻碰 / pop 气泡弹出 / hic 打嗝
let ctx = null
let armed = false

function arm() { armed = true }
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', arm, { capture: true, once: true })
  window.addEventListener('keydown', arm, { capture: true, once: true })
}

function audioCtx() {
  if (ctx) return ctx
  const Ctor = window.AudioContext || window.webkitAudioContext
  if (!Ctor) return null
  try { ctx = new Ctor() } catch (e) { ctx = null }
  return ctx
}

function env(ac, gainValue, start, duration) {
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gainValue), start + 0.006)
  g.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  return g
}

function tone(ac, out, freq, start, duration, gainValue, type) {
  const osc = ac.createOscillator()
  osc.type = type || 'sine'
  osc.frequency.setValueAtTime(freq, start)
  const g = env(ac, gainValue, start, duration)
  osc.connect(g); g.connect(out); osc.start(start); osc.stop(start + duration + 0.02)
}

export function createSfx(getSettings) {
  function play(name) {
    if (!getSettings().sound || !armed) return
    const ac = audioCtx()
    if (!ac) return
    if (ac.state === 'suspended') { const r = ac.resume(); if (r && r.catch) r.catch(function () {}) }
    const t = ac.currentTime
    const vol = (function () { const v = Number(getSettings().volume); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.6 })()
    const out = ac.createGain(); out.gain.value = 1; out.connect(ac.destination)
    try {
      if (name === 'clink') {
        tone(ac, out, 2320, t, 0.22, 0.16 * vol)
        tone(ac, out, 3540, t + 0.004, 0.16, 0.08 * vol)
        tone(ac, out, 4740, t + 0.008, 0.1, 0.04 * vol)
      } else if (name === 'pop') {
        const osc = ac.createOscillator(); osc.type = 'triangle'
        osc.frequency.setValueAtTime(620, t)
        osc.frequency.exponentialRampToValueAtTime(1180, t + 0.055)
        const g = env(ac, 0.09 * vol, t, 0.075)
        osc.connect(g); g.connect(out); osc.start(t); osc.stop(t + 0.09)
      } else if (name === 'hic') {
        const osc = ac.createOscillator(); osc.type = 'sawtooth'
        osc.frequency.setValueAtTime(420, t)
        osc.frequency.exponentialRampToValueAtTime(230, t + 0.1)
        const g = env(ac, 0.07 * vol, t, 0.12)
        osc.connect(g); g.connect(out); osc.start(t); osc.stop(t + 0.14)
      }
    } catch (e) {}
  }
  return { play }
}
