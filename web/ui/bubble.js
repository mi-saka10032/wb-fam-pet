export function createBubble(el) {
  let timer = 0
  function hide() { el.hidden = true }
  function say(text, ms) {
    if (!text) return
    // 台词池里可能是 {text} 或纯字符串
    const s = typeof text === 'string' ? text : (text && text.text) || ''
    if (!s) return
    el.textContent = s
    el.hidden = false
    if (timer) clearTimeout(timer)
    timer = setTimeout(hide, ms || 3200)
  }
  el.addEventListener('click', hide)
  return { say, hide }
}
