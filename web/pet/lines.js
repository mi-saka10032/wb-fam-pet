// 台词库：池名与挑词规则对齐上游 pet/lines.js
export const POOL_LABELS = {
  idle: '闲时（清醒）', think: '思考中（洗酒杯）', happy: '大获全胜', sad: '失手扫兴',
  drunk: '醉话（上头/烂醉）', lowBalance: '余额不足', credited: '硬币到账',
  peakTime: '峰价时段', valleyTime: '谷价时段', turnEnd: '一轮收杯', turnInterrupted: '被打断',
  error: '烈酒炸杯（出错）', compaction: '上下文压缩（吐出旧记忆）',
  toolSuccess: '酒诡奏效（工具成功）', toolFail: '酒诡失手（工具失败）',
  interact: '点击（通用）', interactSober: '点击（清醒 · Stage A）',
  interactTipsy: '点击（微醺 · Stage A+）', interactDrunk: '点击（上头 · Stage B）',
  interactWasted: '点击（烂醉 · Stage C）', blackout: '狂醉/呕心吐魂（Stage C 满醉）',
}

export const INTERACT_BY_LEVEL = ['interactSober', 'interactTipsy', 'interactDrunk', 'interactWasted', 'blackout']

export let LINES = {}

export async function loadLines(url) {
  try {
    const r = await fetch(url, { cache: 'no-store' })
    if (r.ok) {
      const j = await r.json()
      delete j._readme
      LINES = j
    }
  } catch (e) {}
  return LINES
}

export const pick = list => (Array.isArray(list) && list.length ? list[Math.floor(Math.random() * list.length)] : '')

/** 按池名挑候选词，权重规则与上游一致：当前醉度池放两份，狂醉再叠一份烂醉池 */
export function pickPool(name, level) {
  if (name === 'interact') {
    const stageLines = LINES[INTERACT_BY_LEVEL[level]] || []
    const extra = level >= 4 ? (LINES.interactWasted || []) : []
    const merged = [].concat(stageLines, stageLines, extra, LINES.interact || [])
    return merged.length ? merged : (LINES.idle || [])
  }
  if (name === 'idle') {
    if (level >= 4) return [].concat(LINES.blackout || [], LINES.drunk || [])
    if (level >= 2) return [].concat(LINES.drunk || [], LINES.idle || [])
  }
  if (name === 'turnEnd' && (LINES.happy || []).length && Math.random() < 0.35) return LINES.happy
  if ((name === 'toolFail' || name === 'turnInterrupted') && (LINES.sad || []).length && Math.random() < 0.3) return LINES.sad
  return LINES[name] || LINES.idle || []
}
