import { warn } from './log'

// safe localStorage setItem — tak crash bila quota penuh
export const safeSetItem = (key, val) => {
  try {
    localStorage.setItem(key, val)
    return true
  } catch (e) {
    warn(`localStorage write failed: ${key}`, e)
    return false
  }
}

// baca localStorage dengan semakan jenis — JSON "null"/jenis salah (fail rosak/diedit) dulu crash seluruh app
// (cth. favorites.some() pada null) dan butang "Reset session" tak boleh bantu sebab bukan key 'session'.
export const loadStored = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key))
    if (v === null || v === undefined) return fallback
    if (Array.isArray(v) !== Array.isArray(fallback) || typeof v !== typeof fallback) return fallback
    return v
  } catch (e) {
    warn(`localStorage read failed: ${key}`, e)
    return fallback
  }
}

let uidCounter = 0
export const uid = () => `c${Date.now().toString(36)}${(uidCounter++).toString(36)}`
