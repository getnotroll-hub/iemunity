import { parseEqText, autoEQ, calcPreamp, filterChainDb, interpolate } from './dsp'

// ── Import EQ dari format lain ──
// Disokong: teks parametrik (AutoEq / Poweramp / Neutron / squig.link / Equalizer APO config.txt, termasuk "Filter: ON …" tanpa nombor),
// GraphicEQ satu baris (Wavelet / JamesDSP / Equalizer APO — dipadankan ke penapis parametrik), dan JSON IEMunity ({preamp, filters}).

const FILTER_TYPES = new Set(['PK', 'LSQ', 'HSQ', 'LP', 'HP', 'NO'])

// Nama jenis dalam JSON luar → nama dalaman
const TYPE_ALIAS = { PEAKING: 'PK', PEAK: 'PK', PK: 'PK', LSC: 'LSQ', LS: 'LSQ', LSQ: 'LSQ', LOWSHELF: 'LSQ', HSC: 'HSQ', HS: 'HSQ', HSQ: 'HSQ', HIGHSHELF: 'HSQ', LPQ: 'LP', LP: 'LP', LOWPASS: 'LP', HPQ: 'HP', HP: 'HP', HIGHPASS: 'HP', NO: 'NO', NOTCH: 'NO' }

export function detectEqFormat(text) {
  const s = String(text || '')
  const head = s.trimStart()
  if (head.startsWith('{') || head.startsWith('[')) return 'json'
  if (/^\s*GraphicEQ\s*:/im.test(s)) return 'graphiceq'
  if (/^\s*Filter\s*\d*\s*:/im.test(s)) return 'parametric'
  return 'unknown'
}

// "GraphicEQ: 20 -1.2; 21 -1.1; ..." (boleh merentasi beberapa baris/Include) → [[freq, dB], ...]
export function parseGraphicEq(text) {
  const m = String(text || '').match(/^\s*GraphicEQ\s*:\s*([^\r\n]*)/im)
  if (!m) return []
  const pts = []
  for (const part of m[1].split(';')) {
    const [f, g] = part.trim().split(/\s+/)
    const fv = parseFloat(f)
    const gv = parseFloat(g)
    if (Number.isFinite(fv) && Number.isFinite(gv) && fv > 0) pts.push([fv, gv])
  }
  return pts.sort((a, b) => a[0] - b[0])
}

// Padankan lengkung (graphic EQ) ke ≤ maxFilters penapis parametrik. Lengkung dinormalkan pada 1 kHz (paras mutlak
// dikira semula melalui pre-amp supaya tak clip). Pulangkan juga ralat RMS (dB) antara lengkung asal dan penapis.
export function fitGraphicToFilters(points, { maxFilters = 10, gainMax = 15 } = {}) {
  if (!points || points.length < 2) return { filters: [], preamp: 0, rms: 0 }
  const ref = interpolate(points, 1000)
  const shape = points.map(([f, v]) => [f, v - ref])
  const flat = shape.map(([f]) => [f, 0])
  const filters = autoEQ(flat, shape, { maxFilters, freqMin: 20, freqMax: 20000, gainMax, normFreq: 1000 })
  let sum = 0
  let n = 0
  for (const [f, v] of shape) {
    if (f < 20 || f > 20000) continue
    const d = filterChainDb(filters, f) - v
    sum += d * d
    n++
  }
  return { filters, preamp: calcPreamp(filters), rms: n ? Math.sqrt(sum / n) : 0 }
}

// Penapis daripada sumber tak dipercayai (pautan kongsi, sesi/workspace tersimpan): buang yang boleh merosakkan app
export function sanitizeFilters(arr) {
  const out = []
  for (const f of Array.isArray(arr) ? arr : []) {
    if (!f || typeof f !== 'object') continue
    const type = TYPE_ALIAS[String(f.type || 'PK').toUpperCase()] || null
    const freq = +(f.freq ?? f.fc ?? f.frequency)
    const gain = +(f.gain ?? 0)
    const q = +(f.q ?? f.Q ?? 1.41)
    if (!type || !FILTER_TYPES.has(type) || !Number.isFinite(freq) || freq <= 0 || !Number.isFinite(gain)) continue
    out.push({ type, freq, gain, q: Number.isFinite(q) && q > 0 ? q : 1.41, enabled: f.enabled !== false && f.disabled !== true, ...(f.ch === 'L' || f.ch === 'R' ? { ch: f.ch } : {}), ...(f.by === 'match' || f.by === 'hearing' ? { by: f.by } : {}) })
  }
  return out
}

// Titik masuk tunggal: kenal pasti format → { format, filters, preamp, note }. Baling Error dengan mesej mesra bila tak boleh dibaca.
export function parseAnyEq(input, opts = {}) {
  const text = String(input || '').replace(/^\uFEFF/, '')
  const format = detectEqFormat(text)
  if (format === 'parametric') {
    const { filters, preamp } = parseEqText(text)
    if (!filters.length) throw new Error('No usable "Filter … Fc … Hz Gain … dB Q …" lines were found')
    return { format, filters, preamp, note: `${filters.length} filters` }
  }
  if (format === 'graphiceq') {
    const pts = parseGraphicEq(text)
    if (pts.length < 8) throw new Error('GraphicEQ line has too few bands to fit')
    const { filters, preamp, rms } = fitGraphicToFilters(pts, opts)
    if (!filters.length) return { format, filters, preamp: 0, note: 'The GraphicEQ curve is flat — nothing to import' }
    return { format, filters, preamp, note: `GraphicEQ ${pts.length} bands fitted to ${filters.length} filters (RMS error ${rms.toFixed(2)} dB, level re-based to the pre-amp)` }
  }
  if (format === 'json') {
    let j
    try { j = JSON.parse(text) } catch (e) { throw new Error(`Invalid JSON: ${e.message}`) }
    const arr = Array.isArray(j) ? j : j.filters || j.parametricEQ?.filters || j.eq?.filters
    const filters = sanitizeFilters(arr)
    if (!filters.length) throw new Error('JSON has no usable filters (expected {"filters":[{type,freq,gain,q}]})')
    const preamp = Number.isFinite(+j.preamp) ? +j.preamp : Number.isFinite(+j.parametricEQ?.globalGain) ? +j.parametricEQ.globalGain : calcPreamp(filters)
    return { format, filters, preamp, note: `${filters.length} filters` }
  }
  throw new Error('Unrecognised EQ file — expected "Filter N: ON PK Fc … Hz Gain … dB Q …", "GraphicEQ: …" or IEMunity JSON')
}
