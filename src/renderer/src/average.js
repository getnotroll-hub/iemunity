// Purata beberapa ukuran (cth. IEM yang sama daripada beberapa sumber). Dijajar pada 1 kHz, grid log, julat sepunya.
import { interpolate, rigClassOfRig } from './dsp'

export function averageCurves(curves) {
  const list = (curves || []).filter((c) => c && Array.isArray(c.points) && c.points.length > 1)
  if (list.length < 2) return { error: 'Pick at least two curves to average' }
  // curve import/sim tiada rig yang diketahui: boleh disertakan dengan mana-mana
  const known = list.filter((c) => c.rig && c.rig !== 'custom' && c.rig !== 'sim')
  if (new Set(known.map((c) => rigClassOfRig(c.rig))).size > 1) return { error: 'These curves come from different rigs, so their average would be misleading' }
  const lo = Math.max(...list.map((c) => c.points[0][0]))
  const hi = Math.min(...list.map((c) => c.points[c.points.length - 1][0]))
  if (!(hi > lo * 4)) return { error: 'These curves do not overlap enough to average' }
  const level = list.reduce((s, c) => s + interpolate(c.points, 1000), 0) / list.length
  const N = 256
  const points = []
  for (let i = 0; i < N; i++) {
    const f = lo * Math.pow(hi / lo, i / (N - 1))
    const v = list.reduce((s, c) => s + interpolate(c.points, f) - interpolate(c.points, 1000), 0) / list.length
    points.push([Math.round(f * 100) / 100, Math.round((v + level) * 100) / 100])
  }
  return { points, rig: known.length ? known[0].rig : 'custom' }
}
