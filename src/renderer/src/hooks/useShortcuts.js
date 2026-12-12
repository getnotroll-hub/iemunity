import { useEffect } from 'react'

export const SHORTCUTS = [
  ['S / Ctrl+S', 'Export graph as PNG'],
  ['D', 'Toggle A−B diff'],
  ['L', 'Toggle curve labels'],
  ['I', 'Toggle inspector'],
  ['U', 'Toggle unit variance band'],
  ['H', 'Hide the last visible curve'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo EQ changes'],
  ['+ / −', 'Zoom frequency range'],
  ['Esc', 'Close menu / dialog'],
  ['Arrows (EQ node focused)', 'Move the focused EQ node (Shift = bigger steps)'],
  ['?', 'Show this help'],
  ['Scroll / Drag', 'Zoom / pan on graph'],
  ['Right-click', 'Add EQ node, set target, pin curve'],
  ['Double-click node', 'Remove EQ filter'],
  ['Ctrl+Alt+E', 'Toggle system EQ (global hotkey — enable in Library → App settings)'],
  ['Ctrl+Alt+PgUp / PgDn', 'Next / previous profile (global hotkey — enable in Library → App settings)']
]

// SATU listener keyboard; nilai terkini dibaca melalui `kb` ref (di-set oleh App sebelum return) supaya tak stale
// (dulu exportPng terperangkap tema lama) dan tak didaftar semula setiap curves/xDomain berubah.
// setters = { setShowHelp, setDiffOn, setShowLabels, setInspector, setUnitVariance, setXDomain } — semuanya stabil (setState).
export function useShortcuts(kb, setters) {
  useEffect(() => {
    const { setShowHelp, setDiffOn, setShowLabels, setInspector, setUnitVariance, setXDomain } = setters
    const zoomX = (factor) => {
      // factor < 1 = zoom in, > 1 = zoom out; kira dalam ruang log supaya sentiasa relatif kepada julat semasa
      const [x0, x1] = kb.current.xDomain
      const l0 = Math.log10(x0)
      const l1 = Math.log10(x1)
      const mid = (l0 + l1) / 2
      const half = ((l1 - l0) / 2) * factor
      const n0 = Math.max(20, Math.pow(10, mid - half))
      const n1 = Math.min(20000, Math.pow(10, mid + half))
      if (n1 / n0 >= 1.05) setXDomain([n0, n1])
    }
    const onKey = (e) => {
      const k = e.key.toLowerCase()
      // Ctrl/Cmd+S — berfungsi di mana-mana (dulu 's' + Ctrl+S dua handler berasingan → eksport PNG dua kali)
      if ((e.ctrlKey || e.metaKey) && k === 's') {
        e.preventDefault()
        kb.current.exportPng()
        return
      }
      if (k === 'escape') { setShowHelp(false); return }
      // skip bila menaip, atau bila ada modifier (Ctrl+D/L/I dll. milik browser/OS)
      const t = e.target
      const tag = t && t.tagName
      // hanya medan yang menerima TEKS menyekat shortcut — checkbox/range/button tidak (dulu selepas klik chip
      // "Labels" fokus kekal pada checkbox & semua shortcut senyap sehingga klik tempat lain)
      const typing = tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'color'].includes(t.type))
      if (typing || (t && t.isContentEditable)) return
      if (e.ctrlKey || e.metaKey) {
        // undo/redo EQ (di medan teks, biar undo teks asli browser)
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); kb.current.undo() }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); kb.current.redo() }
        return
      }
      if (e.altKey) return
      switch (k) {
        case 's': kb.current.exportPng(); break
        case 'd': setDiffOn((v) => !v); break
        case 'l': setShowLabels((v) => !v); break
        case 'i': setInspector((v) => !v); break
        case 'u': setUnitVariance((v) => !v); break
        case '?': setShowHelp((v) => !v); break
        case 'h': { // hide curve terakhir yang visible (guna id — dulu guna name & tak pernah padan)
          const vis = kb.current.curves.filter((c) => !c.hidden)
          if (vis.length) {
            const c = vis[vis.length - 1]
            kb.current.setCurveField(c.id || c.name, 'hidden', true)
          }
          break
        }
        case '+': case '=': zoomX(1 / 1.4); break
        case '-': case '_': zoomX(1.4); break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
