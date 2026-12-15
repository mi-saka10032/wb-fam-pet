// 常量与分档，数值与上游 dsh-fam-pet/assets/src/shared/protocol.js 一致
export const SIZE_MIN = 0.5
export const SIZE_MAX = 2.2
export const BUBBLE_SCALE_BASE = 100
export const IDLE_CHATTER_MINUTES_DEFAULT = 12
export const IDLE_CHATTER_CHANCE_DEFAULT = 0.5

export const DRUNK_STAGES = [
  { id: 'sober', at: 0, label: '清醒', en: 'Sober' },
  { id: 'tipsy', at: 15, label: '微醺', en: 'Tipsy' },
  { id: 'drunk', at: 30, label: '上头', en: 'Drunk' },
  { id: 'wasted', at: 61, label: '烂醉', en: 'Wasted' },
  { id: 'blackout', at: 80, label: '狂醉', en: 'Unhinged' },
]

export function drunkStage(percent) {
  const p = Number(percent) || 0
  let stage = DRUNK_STAGES[0]
  for (const item of DRUNK_STAGES) if (p >= item.at) stage = item
  return stage
}

export function drunkLevel(percent) {
  const p = Number(percent) || 0
  for (let i = DRUNK_STAGES.length - 1; i >= 0; i--) if (p >= DRUNK_STAGES[i].at) return i
  return 0
}

export const clamp = (n, lo, hi) => (n < lo ? lo : n > hi ? hi : n)

export const SETTINGS_DEFAULTS = Object.freeze({
  source: 'workbuddy',
  mirror: 'auto',
  size: 1,
  bubble: true,
  bubbleScale: BUBBLE_SCALE_BASE,
  opacity: 1,
  sound: true,
  volume: 0.6,
})

export function normalizeSettings(raw, base) {
  const out = { ...(base || SETTINGS_DEFAULTS) }
  if (!raw || typeof raw !== 'object') return out
  if (raw.mirror === 'auto' || raw.mirror === 'always' || raw.mirror === 'never') out.mirror = raw.mirror
  if (raw.source === 'cursor' || raw.source === 'workbuddy') out.source = raw.source
  const size = Number(raw.size)
  if (Number.isFinite(size)) out.size = clamp(size, SIZE_MIN, SIZE_MAX)
  const scale = Number(raw.bubbleScale)
  if (Number.isFinite(scale)) out.bubbleScale = clamp(scale, 70, 160)
  const op = Number(raw.opacity)
  if (Number.isFinite(op)) out.opacity = clamp(op, 0.3, 1)
  const vol = Number(raw.volume)
  if (Number.isFinite(vol)) out.volume = clamp(vol, 0, 1)
  if (typeof raw.bubble === 'boolean') out.bubble = raw.bubble
  if (typeof raw.sound === 'boolean') out.sound = raw.sound
  return out
}
