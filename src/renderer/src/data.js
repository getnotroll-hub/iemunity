import { sanitizeFilters } from './eqImport'

// Lengkung daripada pautan kongsi / sesi / workspace: titik berangka sahaja, disusun; penapis dibersihkan
export function cleanCurves(list) {
  const out = []
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || !c.name || !Array.isArray(c.points)) continue
    const points = c.points
      .filter(Array.isArray)
      .map(([f, v]) => [+f, +v])
      .filter(([f, v]) => Number.isFinite(f) && Number.isFinite(v) && f > 0)
      .sort((a, b) => a[0] - b[0])
    if (points.length < 2) continue
    out.push({ ...c, name: String(c.name), points, eqFilters: sanitizeFilters(c.eqFilters) })
  }
  return out
}

// Tetapan paparan daripada fail state / workspace / sesi: hanya nilai yang boleh digunakan (yang lain diabaikan)
export function cleanView(v) {
  const out = {}
  if (!v || typeof v !== 'object') return out
  for (const k of ['smoothing', 'normFreq', 'normDb']) if (Number.isFinite(v[k])) out[k] = v[k]
  for (const k of ['xDomain', 'yDomain']) {
    const d = v[k]
    if (Array.isArray(d) && d.length === 2 && Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[0] < d[1]) out[k] = [d[0], d[1]]
  }
  if (v.targetAdj && typeof v.targetAdj === 'object') {
    out.targetAdj = {}
    for (const k of ['tilt', 'earGain', 'bass', 'treble']) out.targetAdj[k] = Number.isFinite(v.targetAdj[k]) ? v.targetAdj[k] : 0
  }
  if (typeof v.selectedTarget === 'string') out.selectedTarget = v.selectedTarget
  return out
}

// ── CSV/TXT parser ──
// Menyokong: koma/semikolon/tab/ruang putih sebagai pemisah (eksport REW & ARTA ialah teks berpisah ruang/tab),
// baris komen (* # // !), perpuluhan koma (3,2) bila pemisah bukan koma, header nama lajur, dan lajur fasa/THD
// yang dibuang (dulu eksport REW "Freq SPL Phase" menghasilkan DUA curve: SPL dan "Phase").
const COMMENT_RE = /^(\*|#|\/\/|!)/
const NON_CURVE_COL = /phase|thd|delay|deg|group|excess|impulse/i

function splitCols(line) {
  if (line.includes('\t')) return line.split('\t').map((s) => s.trim())
  if (line.includes(';')) return line.split(';').map((s) => s.trim())
  if (line.includes(',')) return line.split(',').map((s) => s.trim())
  return line.split(/\s+/)
}
const toNum = (s) => (s == null ? NaN : parseFloat(String(s).trim().replace(/^"|"$/g, '').replace(',', '.')))

export function parseCSV(content) {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !COMMENT_RE.test(l))
  const curves = []
  let current = null

  // cari baris data pertama (lajur pertama berangka) + header (baris sebelumnya, kalau bukan angka)
  const firstData = lines.findIndex((l) => Number.isFinite(toNum(splitCols(l)[0])))
  if (firstData >= 0) {
    const cols0 = splitCols(lines[firstData])
    const numeric0 = cols0.filter((c) => Number.isFinite(toNum(c))).length
    if (numeric0 > 2 && cols0.every((c) => Number.isFinite(toNum(c)))) {
      const headerLine = firstData > 0 ? lines[firstData - 1] : null
      const headerParts = headerLine ? splitCols(headerLine) : []
      const hasHeader = headerParts.length > 1 && !headerParts.every((x) => Number.isFinite(toNum(x)))
      const names = hasHeader ? headerParts.slice(1).map((h) => h.trim()) : []
      const list = []
      for (let c = 1; c < cols0.length; c++) {
        const name = names[c - 1] || `Curve ${c}`
        if (hasHeader && NON_CURVE_COL.test(name)) continue // fasa / THD bukan curve FR
        list.push({ col: c, name, points: [] })
      }
      for (const line of lines.slice(firstData)) {
        const parts = splitCols(line)
        const f = toNum(parts[0])
        if (!Number.isFinite(f)) continue
        for (const item of list) {
          const v = toNum(parts[item.col])
          if (Number.isFinite(v)) item.points.push([f, v])
        }
      }
      const out = list.filter((c) => c.points.length > 0).map(({ name, points }) => ({ name, points }))
      // satu curve dengan nama lajur generik ("SPL(dB)") → biar App guna nama fail
      if (out.length === 1 && /^(spl|db|level|mag|resp|gain|amplitude)/i.test(out[0].name)) out[0].name = 'Imported'
      return out
    }
  }

  for (const line of lines) {
    const parts = splitCols(line)
    const f = toNum(parts[0])
    const v = parts.length > 1 ? toNum(parts[1]) : NaN
    if (parts.length >= 2 && Number.isFinite(f) && Number.isFinite(v)) {
      if (!current) {
        current = { name: 'Imported', points: [] }
        curves.push(current)
      }
      current.points.push([f, v])
    } else if (parts.length === 1 && Number.isNaN(f) && !current) {
      current = { name: parts[0], points: [] }
      curves.push(current)
    }
  }
  return curves.filter((c) => c.points.length > 0)
}

export function parseData({ content, ext }) {
  if (ext === 'json') {
    const data = JSON.parse(content)
    if (Array.isArray(data)) {
      if (data.length && Array.isArray(data[0])) return [{ name: data.name || 'Imported', points: data }]
      return [{ name: data.name || 'Imported', points: data.map((d) => [d.frequency ?? d.freq ?? d.x, d.spl ?? d.db ?? d.y]).filter((p) => isFinite(p[0]) && isFinite(p[1])) }]
    }
    if (data.curves) return data.curves.map((c) => ({ name: c.name || 'Imported', points: c.points }))
    if (data.frequency && data.spl) return [{ name: data.name || 'Imported', points: data.frequency.map((f, i) => [f, data.spl[i]]) }]
    if (data.points) return [{ name: data.name || 'Imported', points: data.points }]
    throw new Error('Unknown JSON format')
  }
  return parseCSV(content)
}
