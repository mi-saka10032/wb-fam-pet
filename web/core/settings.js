// 本机设置：localStorage，键名沿用上游
import { SETTINGS_DEFAULTS, normalizeSettings } from './protocol.js'

const KEY = 'wbfam-settings'

export const settings = { ...SETTINGS_DEFAULTS }

export function loadSettings() {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw) Object.assign(settings, normalizeSettings(JSON.parse(raw), settings))
  } catch (e) {}
}

export function saveSettings() {
  try { window.localStorage.setItem(KEY, JSON.stringify(settings)) } catch (e) {}
}
