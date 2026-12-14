import { useEffect } from 'react'
import { warn } from '../log'
import { safeSetItem, uid } from '../storage'
import { cleanCurves, cleanView } from '../data'
import { sanitizeFilters } from '../eqImport'

// Auto-simpan sesi graf (lengkung + EQ + tetapan paparan) — dipulihkan semasa dimulakan, disimpan (debounce) bila berubah.
// `s` = nilai semasa; `set` = penetap { setCurves, setEqFilters, setEqPreamp, setEqForCurve, setSelectedTarget, setSmoothing, setNormFreq, setNormDb }.
// Lengkung disusutkan supaya muat dalam quota localStorage (~5 MB).
const slim = (pts, max) => {
  if (!Array.isArray(pts) || pts.length <= max) return pts
  const step = Math.ceil(pts.length / max)
  return pts.filter((_, i) => i % step === 0)
}
const slimChannels = (ch) => {
  if (!ch || (!ch.L && !ch.R)) return {}
  return { L: ch.L ? slim(ch.L, 300) : undefined, R: ch.R ? slim(ch.R, 300) : undefined }
}
// bulatkan ke 2 desimal bila titik terlalu banyak (>400)
const slimPoints = (pts) => {
  if (!Array.isArray(pts) || pts.length <= 400) return pts
  const step = Math.ceil(pts.length / 400)
  return pts.filter((_, i) => i % step === 0).map(([f, v]) => [Math.round(f * 10) / 10, Math.round(v * 100) / 100])
}

export function serializeSession(s, withChannels) {
  return JSON.stringify({
    curves: s.curves.map(({ id, name, dbName, rig, source, points, channels, channelMode, color, hidden, pinned, dash, weight, eqFilters, preamp }) => ({
      id, name, dbName, rig, source, points: slimPoints(points), channels: withChannels ? slimChannels(channels) : {}, channelMode, color, hidden, pinned, dash, weight, eqFilters, preamp
    })),
    eq: s.eqFilters, eqPreamp: s.eqPreamp, eqFor: s.eqForCurve, target: s.selectedTarget, smoothing: s.smoothing, normFreq: s.normFreq, normDb: s.normDb, normalize: s.normalize, targetAdj: s.targetAdj
  })
}

export function useSession(s, set, setStatus) {
  // pulih sekali sahaja semasa mula
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('session') || 'null')
      if (saved && Array.isArray(saved.curves) && saved.curves.length) {
        // validate: buang curves dengan points rosak/kosong
        const valid = cleanCurves(saved.curves)
        if (valid.length) {
          set.setCurves(valid.map((c) => ({ ...c, channels: c.channels || {}, id: c.id || uid() })))
          set.setEqFilters(sanitizeFilters(saved.eq))
          set.setEqPreamp(+saved.eqPreamp || 0)
          // eqFor mesti padan dengan curve yang wujud — kalau tidak, clear
          const eqForValid = saved.eqFor && valid.some((c) => c.name === saved.eqFor)
          set.setEqForCurve(eqForValid ? saved.eqFor : '')
          if (!eqForValid && saved.eqFor) { set.setEqFilters([]); set.setEqPreamp(0) }
          const view = cleanView({ ...saved, selectedTarget: saved.target })
          set.setSelectedTarget(view.selectedTarget || '')
          set.setSmoothing(view.smoothing ?? 0.15)
          set.setNormFreq(view.normFreq || 1000)
          set.setNormDb(view.normDb || 0)
          if (typeof saved.normalize === 'boolean') set.setNormalize(saved.normalize)
          if (view.targetAdj) set.setTargetAdj(view.targetAdj)
        }
      }
    } catch (e) {
      warn('session restore', e)
      setStatus('Your last session could not be restored (the saved data was unreadable) — starting fresh.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // simpan (debounce 800 ms); kalau quota penuh, cuba semula tanpa saluran L/R
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!safeSetItem('session', serializeSession(s, true)) && !safeSetItem('session', serializeSession(s, false))) {
        setStatus('Session too large to save — some curves will be lost on restart')
      }
    }, 800)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.curves, s.eqFilters, s.eqPreamp, s.eqForCurve, s.selectedTarget, s.smoothing, s.normFreq, s.normDb, s.normalize, s.targetAdj])
}
