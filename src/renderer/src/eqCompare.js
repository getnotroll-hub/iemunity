import { filterChainDb, hasChannelFilters, channelOf } from './dsp'

// ── Banding dua keadaan EQ (A vs B): lengkung gabungan (termasuk pre-amp), perbezaan, dan baris penapis sebelah-menyebelah ──
// Dipakai oleh panel "Compare EQ" (preset/profil vs EQ semasa) dan oleh status sinkron peranti (peranti vs EQ aplikasi).

export function logGrid(n = 120, from = 20, to = 20000) {
  const out = []
  for (let i = 0; i < n; i++) out.push(from * Math.pow(to / from, i / (n - 1)))
  return out
}

const active = (filters) => (filters || []).filter((f) => f && f.enabled !== false)

export function eqResponse(filters, preamp, grid, side) {
  const fl = active(filters)
  return grid.map((f) => filterChainDb(fl, f, 48000, side) + (preamp || 0))
}

const sameFilter = (a, b, tol) =>
  !!a && !!b && a.type === b.type && channelOf(a) === channelOf(b) &&
  Math.abs(a.freq - b.freq) <= tol.freq * Math.max(1, a.freq / 1000) &&
  Math.abs((a.gain || 0) - (b.gain || 0)) <= tol.gain &&
  Math.abs(a.q - b.q) <= tol.q

// a, b = { filters, preamp }. tol = toleransi untuk dianggap "sama" (peranti membundarkan nilai: gain 0.1 dB, Q 0.01…)
export function compareEq(a, b, { points = 120, tolDb = 0.1, tolFilter = { freq: 1, gain: 0.11, q: 0.02 } } = {}) {
  const grid = logGrid(points)
  const aDb = eqResponse(a.filters, a.preamp, grid)
  const bDb = eqResponse(b.filters, b.preamp, grid)
  const diff = bDb.map((v, i) => v - aDb[i])
  let maxDiff = 0
  let sq = 0
  for (const d of diff) {
    if (Math.abs(d) > Math.abs(maxDiff)) maxDiff = d
    sq += d * d
  }
  // dengan filter per telinga, purata boleh sama sedangkan setiap telinga berbeza
  if (hasChannelFilters(a.filters) || hasChannelFilters(b.filters)) {
    for (const side of ['L', 'R']) {
      const sa = eqResponse(a.filters, a.preamp, grid, side)
      eqResponse(b.filters, b.preamp, grid, side).forEach((v, i) => { if (Math.abs(v - sa[i]) > Math.abs(maxDiff)) maxDiff = v - sa[i] })
    }
  }
  const fa = active(a.filters)
  const fb = active(b.filters)
  const n = Math.max(fa.length, fb.length)
  const rows = []
  for (let i = 0; i < n; i++) rows.push({ i, a: fa[i] || null, b: fb[i] || null, same: sameFilter(fa[i], fb[i], tolFilter) })
  const preampDiff = (b.preamp || 0) - (a.preamp || 0)
  const identicalFilters = rows.every((r) => r.same)
  return {
    grid, aDb, bDb, diff,
    maxDiff: Math.round(maxDiff * 100) / 100,
    rmsDiff: Math.round(Math.sqrt(sq / diff.length) * 100) / 100,
    rows,
    preampDiff: Math.round(preampDiff * 100) / 100,
    inSync: Math.abs(maxDiff) <= tolDb && identicalFilters,
    sameResponse: Math.abs(maxDiff) <= tolDb
  }
}

// Ringkasan satu baris untuk status sinkron peranti
export function describeSync(cmp, deviceMaxFilters) {
  if (!cmp) return ''
  if (cmp.inSync) return 'In sync — the device holds exactly this EQ'
  if (cmp.sameResponse) return 'Same sound, different filter layout (the device rounds or reorders filters)'
  const extra = deviceMaxFilters && cmp.rows.filter((r) => r.b).length > deviceMaxFilters ? ` The device only holds ${deviceMaxFilters} filters.` : ''
  return `Differs — up to ${Math.abs(cmp.maxDiff).toFixed(1)} dB (RMS ${cmp.rmsDiff.toFixed(1)} dB) from the app's EQ.${extra}`
}
