// DSP: biquad filters, FR computation, AutoEQ optimization

export function biquadCoeffs(type, freq, gainDb, q, fs = 48000) {
  // Guard input: q=0 / freq=0 / NaN (cth. input number dikosongkan) menghasilkan NaN → graph "NaN" & path rosak
  freq = Math.min(Math.max(Number.isFinite(+freq) ? +freq : 1000, 1), fs / 2 - 1)
  gainDb = Number.isFinite(+gainDb) ? +gainDb : 0
  q = Number.isFinite(+q) && +q > 0.05 ? +q : 0.05
  const A = Math.pow(10, gainDb / 40)
  const w0 = (2 * Math.PI * freq) / fs
  const alpha = Math.sin(w0) / (2 * q)
  const cw = Math.cos(w0)
  let b0, b1, b2, a0, a1, a2
  if (type === 'PK') {
    b0 = 1 + alpha * A
    b1 = -2 * cw
    b2 = 1 - alpha * A
    a0 = 1 + alpha / A
    a1 = -2 * cw
    a2 = 1 - alpha / A
  } else if (type === 'LSQ') {
    const sq = 2 * Math.sqrt(A) * alpha
    b0 = A * (A + 1 - (A - 1) * cw + sq)
    b1 = 2 * A * (A - 1 - (A + 1) * cw)
    b2 = A * (A + 1 - (A - 1) * cw - sq)
    a0 = A + 1 + (A - 1) * cw + sq
    a1 = -2 * (A - 1 + (A + 1) * cw)
    a2 = A + 1 + (A - 1) * cw - sq
  } else if (type === 'HSQ') {
    const sq = 2 * Math.sqrt(A) * alpha
    b0 = A * (A + 1 + (A - 1) * cw + sq)
    b1 = -2 * A * (A - 1 + (A + 1) * cw)
    b2 = A * (A + 1 + (A - 1) * cw - sq)
    a0 = A + 1 - (A - 1) * cw + sq
    a1 = 2 * (A - 1 - (A + 1) * cw)
    a2 = A + 1 - (A - 1) * cw - sq
  } else if (type === 'LP') {
    // RBJ low-pass (Q-based) — gain diabaikan
    b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
  } else if (type === 'HP') {
    b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
  } else if (type === 'NO') {
    b0 = 1; b1 = -2 * cw; b2 = 1
    a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha
  } else {
    b0 = 1; b1 = 0; b2 = 0; a0 = 1; a1 = 0; a2 = 0
  }
  return [b0 / a0, b1 / a0, b2 / a0, 1, a1 / a0, a2 / a0]
}

// Jenis filter yang diketahui (LP/HP/NO tiada kawalan gain)
export const FILTER_TYPES = ['PK', 'LSQ', 'HSQ', 'LP', 'HP', 'NO']
export const GAINLESS_TYPES = ['LP', 'HP', 'NO']

// Koefisien cascade [b0,b1,b2,a1,a2] bagi filter yang aktif, pada kadar sampel tertentu — untuk AudioWorklet
export function eqCascadeCoeffs(filters, fs = 48000, side) {
  const out = []
  for (const f of side ? filtersFor(filters, side) : filters) {
    if (f.enabled === false) continue
    const [b0, b1, b2, , a1, a2] = biquadCoeffs(f.type, f.freq, f.gain, f.q, fs)
    out.push([b0, b1, b2, a1, a2])
  }
  return out
}

export function biquadDb(coeffs, freq, fs = 48000) {
  const [b0, b1, b2, , a1, a2] = coeffs
  const w = (2 * Math.PI * freq) / fs
  const cw = Math.cos(w)
  const sw = Math.sin(w)
  const c2w = Math.cos(2 * w)
  const s2w = Math.sin(2 * w)
  const numR = b0 + b1 * cw + b2 * c2w
  const numI = -(b1 * sw + b2 * s2w)
  const denR = 1 + a1 * cw + a2 * c2w
  const denI = -(a1 * sw + a2 * s2w)
  const num = Math.sqrt(numR * numR + numI * numI)
  const den = Math.sqrt(denR * denR + denI * denI)
  return 20 * Math.log10(num / den || 1e-12)
}

// ── Saluran: filter.ch = 'L' | 'R' (tiada = kedua-dua telinga) ──
export const channelOf = (f) => (f.ch === 'L' || f.ch === 'R' ? f.ch : undefined)
export const hasChannelFilters = (filters) => (filters || []).some((f) => f.enabled !== false && channelOf(f))
export const filtersFor = (filters, side) => filters.filter((f) => !channelOf(f) || channelOf(f) === side)

// side = 'L' | 'R'; tanpa side, EQ dengan filter per saluran memberi purata kedua-dua telinga
export function filterChainDb(filters, freq, fs = 48000, side) {
  if (side) return chainDb(filtersFor(filters, side), freq, fs)
  if (hasChannelFilters(filters)) return (chainDb(filtersFor(filters, 'L'), freq, fs) + chainDb(filtersFor(filters, 'R'), freq, fs)) / 2
  return chainDb(filters, freq, fs)
}

function chainDb(filters, freq, fs) {
  let db = 0
  for (const f of filters) {
    if (f.enabled === false) continue
    db += biquadDb(biquadCoeffs(f.type, f.freq, f.gain, f.q, fs), freq, fs)
  }
  return db
}

export function applyFiltersToPoints(points, filters, fs = 48000, side) {
  return points.map(([f, v]) => [f, v + filterChainDb(filters, f, fs, side)])
}

function interp(points, f) {
  if (f <= points[0][0]) return points[0][1]
  if (f >= points[points.length - 1][0]) return points[points.length - 1][1]
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid][0] < f) lo = mid
    else hi = mid
  }
  const [f0, v0] = points[lo]
  const [f1, v1] = points[hi]
  if (f1 === f0) return v0
  const t = (Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))
  return v0 + t * (v1 - v0)
}
export { interp as interpolate }

// ── Skor keutamaan Harman — model OVER-EAR sahaja ──
// Olive, Welti & McMullin (2013), AES 135, persamaan 4:  PPR = 114.49 − 12.62·SD − 15.52·|cerun|
// SD = sisihan piawai populasi ralat (target − ukuran) dan cerun = regresi OLS ralat lawan log2(f) (dB/oktaf),
// kedua-duanya pada 50 Hz–10 kHz atas grid log 12 titik/oktaf. Kedua-duanya tak berubah dengan anjakan malar,
// jadi frekuensi normalisasi tak mempengaruhi keputusan. Model in-ear (Olive 2017) menggunakan pemalar lain
// dan TIDAK dilaksanakan di sini — jangan guna untuk IEM.
export function harmanPprOverEar(points, targetPoints) {
  if (!points || !targetPoints || points.length < 2 || targetPoints.length < 2) return null
  const errs = []
  const xs = []
  const fMin = 50
  const fMax = 10000
  const n = Math.round(Math.log2(fMax / fMin) * 12) + 1
  for (let i = 0; i < n; i++) {
    const f = fMin * Math.pow(2, i / 12)
    if (f > fMax * 1.0001) break
    errs.push(interp(targetPoints, f) - interp(points, f))
    xs.push(Math.log2(f))
  }
  const m = errs.length
  if (m < 3) return null
  const mean = errs.reduce((a, b) => a + b, 0) / m
  const sd = Math.sqrt(errs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / m)
  const mx = xs.reduce((a, b) => a + b, 0) / m
  let cov = 0
  let vx = 0
  for (let i = 0; i < m; i++) { cov += (xs[i] - mx) * (errs[i] - mean); vx += (xs[i] - mx) * (xs[i] - mx) }
  const slope = vx > 1e-10 ? cov / vx : 0
  return { score: 114.49 - 12.62 * sd - 15.52 * Math.abs(slope), sd, slope }
}

// p-value dua-hala binomial (H0: p = 0.5) — ujian blind
export function binomialTwoSided(k, n) {
  const logC = (nn, i) => { let s = 0; for (let j = 1; j <= i; j++) s += Math.log((nn - i + j) / j); return s }
  const P = (i) => Math.exp(logC(n, i) - n * Math.LN2)
  const pk = P(k)
  let p = 0
  for (let i = 0; i <= n; i++) if (P(i) <= pk + 1e-12) p += P(i)
  return Math.min(1, p)
}

// AutoEQ: greedily optimize peak filters to minimize error vs target
// opts.hearingProfile: { freqHz: level } — level 0=normal, 1=mild(+10dB), 2=moderate, 3=severe, 4=not audible
// Regions dengan hearing loss diberi weight rendah — EQ tak buang filters di situ
export function hearingWeight(f, hearingProfile) {
  if (!hearingProfile) return 1
  // find nearest tested band
  let nearest = null
  let nearestDist = Infinity
  for (const k of Object.keys(hearingProfile)) {
    const bf = parseFloat(k)
    const d = Math.abs(Math.log(f / bf))
    if (d < nearestDist) { nearestDist = d; nearest = hearingProfile[k] }
  }
  if (nearest === null || nearest === 0) return 1
  if (nearest >= 4) return 0        // not audible — jangan EQ di sini langsung
  return Math.pow(0.5, nearest)     // mild=0.5, moderate=0.25, severe=0.125
}

export function autoEQ(measurement, target, opts = {}) {
  const {
    maxFilters = 8,
    freqMin = 40,
    freqMax = 10000,
    gainMax = 12,
    fs = 48000,
    hearingProfile = null,
    // Had device: peranti PK-sahaja tak boleh menerima shelf. Dulu AutoEQ menjana shelf dan hanya memberi amaran selepas itu.
    allowLS = true,
    allowHS = true
  } = opts
  const normF = opts.normFreq || 1000
  const offset = interp(measurement, normF) - interp(target, normF)
  const resid = measurement.map(([f, v]) => [f, v - offset - interp(target, f)])
  const filters = []
  // Q grid dikawal: max 5 untuk treble (Q=8 terlalu tajam/harsh), mids boleh sampai 6
  const FREES = [0.65, 0.78, 0.9, 1, 1.12, 1.28, 1.45]
  const GAINS = [1, 0.85, 0.7, 0.55]
  const TYPES = ['PK', ...(allowLS ? ['LSQ'] : []), ...(allowHS ? ['HSQ'] : [])]
  const qGridFor = (freq) => {
    // treble tinggi (>4kHz): hadkan Q 4 — elak filter sempit yang harsh
    if (freq > 4000) return [0.6, 1, 1.8, 3, 4]
    // bass rendah (<200Hz): Q rendah untuk shelf smooth
    if (freq < 200) return [0.6, 0.9, 1.4, 2]
    return [0.6, 1, 1.8, 3, 5]
  }

  for (let i = 0; i < maxFilters; i++) {
    // find worst residual point — weighted by hearing profile & mids
    let worst = null
    let worstVal = 0
    for (const [f, v] of resid) {
      if (f < freqMin || f > freqMax) continue
      const hw = hearingWeight(f, hearingProfile)
      if (hw === 0) continue
      const wv = v * hw
      if (Math.abs(wv) > Math.abs(worstVal)) {
        worst = f
        worstVal = wv
      }
    }
    if (worst === null || Math.abs(worstVal) < 0.8) break

    let best = null
    let bestErr = Infinity
    for (const fMul of FREES) {
      const fc = worst * fMul
      if (fc < freqMin || fc > freqMax) continue
      for (const gainMul of GAINS) {
        const gain = worstVal * gainMul
        if (Math.abs(gain) > gainMax) continue
        for (const q of qGridFor(fc)) {
          for (const type of TYPES) {
            // shelf hanya relevan di hujung spektrum — elak shelf di mids
            if (type === 'LSQ' && fc > 500) continue
            if (type === 'HSQ' && fc < 4000) continue
            const cand = {
              type,
              freq: Math.round(fc * 10) / 10,
              gain: Math.round(Math.min(gainMax, Math.max(-gainMax, -gain)) * 10) / 10,
              q,
              enabled: true
            }
            let err = 0
            let wsum = 0
            // coeffs dikira SEKALI per calon (dulu dikira semula untuk setiap titik resid — ~4x lebih perlahan)
            const co = biquadCoeffs(type, cand.freq, cand.gain, cand.q, fs)
            for (const [f, v] of resid) {
              if (f < freqMin * 0.7 || f > freqMax * 1.3) continue
              const corr = v + biquadDb(co, f, fs)
              const w = (f < 200 ? 0.5 : f > 8000 ? 0.5 : 1) * hearingWeight(f, hearingProfile)
              err += w * corr * corr
              wsum += w
            }
            err /= wsum || 1
            if (err < bestErr) {
              bestErr = err
              best = cand
            }
          }
        }
      }
    }
    if (!best) break
    filters.push(best)
    const bestCo = biquadCoeffs(best.type, best.freq, best.gain, best.q, fs)
    for (const p of resid) {
      p[1] += biquadDb(bestCo, p[0], fs)
    }
  }
  return filters
}

// Boost puncak (dB) rantai filter merentasi 20Hz–20kHz — asas pre-amp & ramalan clipping
export function eqPeakBoostDb(filters) {
  let maxBoost = 0
  const sides = hasChannelFilters(filters) ? ['L', 'R'] : [undefined]
  for (let f = 20; f <= 20000; f *= 1.02) {
    for (const side of sides) {
      const db = filterChainDb(filters, f, 48000, side)
      if (db > maxBoost) maxBoost = db
    }
  }
  return maxBoost
}

export function calcPreamp(filters) {
  return -Math.ceil(eqPeakBoostDb(filters) * 10) / 10 || 0 // `|| 0` menukar -0 kepada 0 (muncul sebagai "-0" dalam JSON/perbandingan)
}

// Purata anjakan aras (dB) EQ + pre-amp merentasi 100Hz–8kHz (grid log = berat bersamaan dengan pink noise/muzik).
// Digunakan untuk LEVEL-MATCH A/B: versi bypass dinaikkan/diturunkan sebanyak ini supaya sama kuat dengan versi EQ.
// (Tanpa ini, versi EQ — yang dipotong pre-amp — sentiasa lebih perlahan dan "kalah" dalam ujian dengar.)
export function eqMeanDb(filters, preamp = 0) {
  let sum = 0
  let n = 0
  for (let f = 100; f <= 8000; f *= 1.05) {
    sum += filterChainDb(filters, f)
    n++
  }
  return (n ? sum / n : 0) + (preamp || 0)
}

// Nama jenis filter AutoEq/Poweramp/Neutron: LSC/HSC (bukan LSQ/HSQ)
const AUTOEQ_TYPE = { PK: 'PK', LSQ: 'LSC', HSQ: 'HSC', LP: 'LPQ', HP: 'HPQ', NO: 'NO' }
// Nama untuk eksport teks generik (squig.link) — LP/HP/NO tak boleh ditulis sebagai "LP" kosong
const TEXT_TYPE = { LP: 'LPQ', HP: 'HPQ' }
export function eqToAutoEqParametric(filters, preamp) {
  let out = `Preamp: ${(preamp || 0).toFixed(1)} dB\n`
  let n = 0
  for (const f of filters) {
    if (f.enabled === false) continue
    n++
    const gainPart = ['LP', 'HP', 'NO'].includes(f.type) ? '' : ` Gain ${(+f.gain).toFixed(1)} dB`
    out += `Filter ${n}: ON ${AUTOEQ_TYPE[f.type] || 'PK'} Fc ${(+f.freq).toFixed(0)} Hz${gainPart} Q ${(+f.q).toFixed(2)}\n`
  }
  return out
}

// Anggaran KASAR perbezaan rig (5128 tolak 711), dB. Sumber: corak umum — pinna 5128 lebih "hidup" di 2–5k dan
// 7–10k. BUKAN kalibrasi tepat; hanya untuk meredakan salah-tafsir ketara. Sahkan dengan telinga.
const RIG_5128_MINUS_711 = [[20, 0], [500, 0], [1000, 0], [2000, 1], [3000, 2], [4500, 1], [6000, 2], [8000, 4], [10000, 3], [14000, 1], [20000, 0]]
// `custom` (pilihan) = { points: [[freq, dB]…] } jadual "5128 tolak 711" buatan pengguna sendiri (lihat buildRigCompensation) —
// menggantikan anggaran kasar di atas dengan data ukuran sebenar model yang sama pada kedua-dua rig.
export function rigOffsetDb(fromRig, toRig, f, custom = null) {
  if (fromRig === toRig || (fromRig !== '5128' && fromRig !== '711') || (toRig !== '5128' && toRig !== '711')) return 0
  const t = custom && Array.isArray(custom.points) && custom.points.length > 1 ? custom.points : RIG_5128_MINUS_711
  let v = t[t.length - 1][1]
  if (f <= t[0][0]) v = t[0][1]
  else {
    for (let i = 1; i < t.length; i++) {
      if (f <= t[i][0]) {
        const [f0, v0] = t[i - 1]
        const [f1, v1] = t[i]
        v = v0 + ((Math.log(f) - Math.log(f0)) / (Math.log(f1) - Math.log(f0))) * (v1 - v0)
        break
      }
    }
  }
  // 5128→711: tolak; 711→5128: tambah
  return fromRig === '5128' ? -v : v
}

// Bina jadual kompensasi rig daripada DUA ukuran model yang SAMA pada rig berbeza: p5128 dan p711 (titik [freq, dB]).
// Hasil = purata terlicin (5128 − 711) pada 28 frekuensi kawalan, dijajar pada 500 Hz (= 0 dB di sana). Ralat meningkat bila
// dua ukuran bukan unit yang sama / bukan model yang sama — pengguna bertanggungjawab memilih pasangan yang betul.
export function buildRigCompensation(p5128, p711) {
  if (!p5128 || !p711 || p5128.length < 2 || p711.length < 2) return null
  const lo = Math.max(p5128[0][0], p711[0][0], 20)
  const hi = Math.min(p5128[p5128.length - 1][0], p711[p711.length - 1][0], 20000)
  if (!(hi > lo * 4)) return null
  const raw = (f) => interp(p5128, f) - interp(p711, f)
  // purata dalam tetingkap 1/3 oktaf di sekeliling setiap frekuensi kawalan
  const mean = (f) => {
    let s = 0
    const N = 9
    for (let i = 0; i < N; i++) s += raw(f * Math.pow(2, (i / (N - 1) - 0.5) / 3))
    return s / N
  }
  const freqs = []
  for (let i = 0; i < 28; i++) freqs.push(Math.round(lo * Math.pow(hi / lo, i / 27)))
  const ref = mean(Math.min(Math.max(500, lo), hi))
  return freqs.map((f) => [f, Math.round((mean(f) - ref) * 100) / 100])
}

export function eqToText(filters, preamp) {
  let out = `Preamp: ${preamp.toFixed(1)} dB\n`
  filters.forEach((f, i) => {
    if (f.enabled === false) return
    const gainPart = ['LP', 'HP', 'NO'].includes(f.type) ? '' : ` Gain ${f.gain.toFixed(1)} dB`
    out += `Filter ${i + 1}: ON ${TEXT_TYPE[f.type] || f.type} Fc ${f.freq.toFixed(1)} Hz${gainPart} Q ${f.q.toFixed(2)}\n`
  })
  return out
}

// Format squig.link / AutoEq generik (nama LSQ/HSQ)
export function eqToSquigParametric(filters, preamp) {
  let out = `Preamp: ${(preamp || 0).toFixed(1)} dB\n`
  let n = 0
  for (const f of filters) {
    if (f.enabled === false) continue
    n++
    const gainPart = ['LP', 'HP', 'NO'].includes(f.type) ? '' : ` Gain ${(+f.gain).toFixed(1)} dB`
    out += `Filter ${n}: ON ${TEXT_TYPE[f.type] || f.type} Fc ${(+f.freq).toFixed(1)} Hz${gainPart} Q ${(+f.q).toFixed(2)}\n`
  }
  return out
}

// Equalizer APO / Peace: PK, LSC, HSC, LPQ, HPQ, NO (nama LSQ/HSQ tidak dikenali APO)
export function eqToEqualizerApo(filters, preamp) {
  let out = `Preamp: ${(preamp || 0).toFixed(1)} dB\n`
  let n = 0
  const line = (f) => {
    n++
    const gainPart = ['LP', 'HP', 'NO'].includes(f.type) ? '' : ` Gain ${(+f.gain).toFixed(1)} dB`
    out += `Filter ${n}: ON ${AUTOEQ_TYPE[f.type] || 'PK'} Fc ${(+f.freq).toFixed(1)} Hz${gainPart} Q ${(+f.q).toFixed(2)}\n`
  }
  const on = filters.filter((f) => f.enabled !== false)
  on.filter((f) => !channelOf(f)).forEach(line)
  if (hasChannelFilters(on)) {
    for (const side of ['L', 'R']) {
      const own = on.filter((f) => channelOf(f) === side)
      if (own.length) { out += `Channel: ${side}\n`; own.forEach(line) }
    }
    out += 'Channel: all\n' // supaya Include selepas ini tidak terhad kepada satu saluran
  }
  return out
}

export function parseEqText(text) {
  const filters = []
  const lines = text.split(/\r?\n/)
  let preamp = 0
  const pm = text.match(/Preamp:\s*(-?[\d.]+)/i)
  if (pm) preamp = parseFloat(pm[1])
  let side // blok "Channel:" semasa (Equalizer APO)
  let skip = false
  for (const line of lines) {
    const channel = line.match(/^\s*Channel\s*:\s*(.+?)\s*$/i)
    if (channel) {
      const c = channel[1].toUpperCase()
      side = c === 'L' || c === 'R' ? c : undefined
      skip = !side && c !== 'ALL' && c !== 'L R' // saluran surround: tiada padanan dalam app
      continue
    }
    if (skip) continue
    // "Filter 1: ON PK …" (AutoEq/Poweramp) DAN "Filter: ON PK …" (config.txt Equalizer APO — tiada nombor) — dulu hanya yang pertama
    if (!/^\s*Filter\s*\d*\s*:/i.test(line)) continue
    const fc = line.match(/Fc\s+([\d.]+)\s*Hz/i)
    const g = line.match(/Gain\s+(-?[\d.]+)\s*dB/i)
    const q = line.match(/\bQ\s+([\d.]+)/i)
    const bw = line.match(/\bBW\s+Oct\s+([\d.]+)/i) // APO boleh nyatakan lebar jalur dalam oktaf, bukan Q
    const typeM = line.match(/\b(PK|LSQ|HSQ|LSC|HSC|LS|HS|LPQ|HPQ|LP|HP|NO)\b/i)
    const on = /\bON\b/i.test(line)
    const off = /\bOFF\b/i.test(line)
    // LP/HP/NO tiada baris Gain dalam format APO — dulu baris sebegini dibuang senyap
    const gainless = typeM && ['LPQ', 'HPQ', 'LP', 'HP', 'NO'].includes(typeM[1].toUpperCase())
    if (fc && (g || gainless) && typeM) {
      let type = typeM[1].toUpperCase()
      // normalize APO names → internal names
      if (type === 'LSC' || type === 'LS') type = 'LSQ'
      if (type === 'HSC' || type === 'HS') type = 'HSQ'
      if (type === 'LPQ') type = 'LP'
      if (type === 'HPQ') type = 'HP'
      // Q: nilai eksplisit → BW (oktaf) ditukar → default ikut jenis (shelf 0.707, selainnya 1.41)
      let qv = q ? parseFloat(q[1]) : NaN
      if (!Number.isFinite(qv) && bw) {
        const o = parseFloat(bw[1])
        if (o > 0) qv = Math.sqrt(Math.pow(2, o)) / (Math.pow(2, o) - 1)
      }
      if (!Number.isFinite(qv) || qv <= 0) qv = type === 'LSQ' || type === 'HSQ' ? 0.707 : 1.41
      filters.push({
        type,
        freq: parseFloat(fc[1]),
        gain: g ? parseFloat(g[1]) : 0,
        q: qv,
        enabled: !off && on,
        ...(side ? { ch: side } : {})
      })
    }
  }
  return { filters, preamp }
}

export function graphicEqToText(filters, preamp) {
  // Wavelet / Equalizer APO "GraphicEQ" — SATU baris: `GraphicEQ: 20 -1.2; 21 -1.1; ...`
  // (format lama menulis 127 baris "Filter N: ON PK … Q 4.361" yang Wavelet tak boleh import)
  // Preamp digabung terus ke dalam gain setiap band sebab format ini tiada baris preamp.
  const parts = []
  for (let i = 0; i < 127; i++) {
    const f = 20 * Math.pow(1000, i / 126)
    const db = filterChainDb(filters, f) + (preamp || 0)
    parts.push(`${Math.round(f)} ${db.toFixed(1)}`)
  }
  return `GraphicEQ: ${parts.join('; ')}\n`
}

// Sound signature presets — points dari 20Hz-20kHz (log, ~150 points)
// Base: neutral flat; setiap preset definisikan shape sendiri
export const SOUND_SIGNATURES = {
  'Neutral': { desc: 'Flat, studio reference', shape: (f) => 0 },
  'Warm': { desc: 'Bass & mid emphasis, relaxed treble', shape: (f) => {
    let v = 0
    if (f <= 60) v += 4
    else if (f < 400) v += 4 * Math.max(0, 1 - Math.log(f / 60) / Math.log(400 / 60))
    v += 2 * Math.exp(-Math.pow((Math.log(f / 1200)) / 0.6, 2))
    if (f > 6000) v -= 2 * Math.min(1, Math.log(f / 6000) / Math.log(2))
    return v
  }},
  'V-Shape': { desc: 'Bass + treble boost, mids recessed', shape: (f) => {
    let v = 0
    if (f <= 60) v += 6
    else if (f < 400) v += 6 * Math.max(0, 1 - Math.log(f / 60) / Math.log(400 / 60))
    if (f >= 10000) v += 5
    else if (f > 2500) v += 5 * (Math.log(f / 2500) / Math.log(4))
    v -= 2 * Math.exp(-Math.pow((Math.log(f / 1000)) / 0.5, 2))
    return v
  }},
  'Bright': { desc: 'Treble forward, maximum detail', shape: (f) => {
    let v = 0
    if (f >= 4000) v += 4 * (Math.log(f / 4000) / Math.log(5))
    if (f < 200) v -= 2
    return v
  }},
  'Basshead': { desc: 'Maximum sub-bass', shape: (f) => {
    if (f <= 60) return 10
    if (f < 500) return 10 * Math.max(0, 1 - Math.log(f / 60) / Math.log(500 / 60))
    return 0
  }},
  'Vocal Forward': { desc: 'Midrange & vocals forward', shape: (f) => {
    let v = 0
    v += 4 * Math.exp(-Math.pow((Math.log(f / 1500)) / 0.45, 2))
    v += 3 * Math.exp(-Math.pow((Math.log(f / 350)) / 0.5, 2))
    if (f <= 80) v -= 1
    return v
  }},
  'Harman-like Fun': { desc: 'Harman with extra bass boost', shape: (f) => {
    // approx Harman 2019 IE + 3dB bass
    let v = 0
    const harman = (ff) => {
      let h = 0
      h += 6 * Math.exp(-Math.pow((Math.log(ff / 60)) / 0.7, 2))
      h += 9 * Math.exp(-Math.pow((Math.log(ff / 3000)) / 0.35, 2))
      h += 4 * Math.exp(-Math.pow((Math.log(ff / 8000)) / 0.4, 2))
      return h
    }
    v = harman(f)
    if (f <= 60) v += 3
    else if (f < 300) v += 3 * Math.max(0, 1 - Math.log(f / 60) / Math.log(300 / 60))
    return v
  }}
}

export function signaturePoints(sigName) {
  const sig = SOUND_SIGNATURES[sigName]
  if (!sig) return null
  const points = []
  for (let f = 20; f <= 20000; f *= 1.04) {
    points.push([Math.round(f * 100) / 100, sig.shape(f)])
  }
  return points
}

// noise generators
export function makePinkNoiseBuffer(ctx, seconds = 2) {
  const sr = ctx.sampleRate
  const buf = ctx.createBuffer(1, sr * seconds, sr)
  const data = buf.getChannelData(0)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1
    b0 = 0.99886 * b0 + white * 0.0555179
    b1 = 0.99332 * b1 + white * 0.0750759
    b2 = 0.969 * b2 + white * 0.153852
    b3 = 0.8665 * b3 + white * 0.3104856
    b4 = 0.55 * b4 + white * 0.5329522
    b5 = -0.7616 * b5 - white * 0.016898
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
    b6 = white * 0.115926
  }
  return buf
}

// ── Kelas rig (dikongsi: ranking, skor, laporan) ──
// '711' | '5128' | 'over-ear' — sama logik dengan EqPanel (nama rig/target).
export function rigClassOfRig(rig) {
  const r = rig || ''
  if (/4620|5128/i.test(r)) return '5128'
  if (/GRAS|HMS|over-ear|Headphone|Rtings|Innerfidelity|EARS/i.test(r)) return 'over-ear'
  return '711'
}
export function rigClassOfTarget(name) {
  const t = name || ''
  if (/5128|LMG|JM-1/i.test(t)) return '5128'
  if (/oratory|Innerfidelity|Rtings|HMS|GRAS|over-ear/i.test(t)) return 'over-ear'
  return '711'
}

// Titik kawalan editor target (16 titik) → lengkung padat; pelicinan dibuat oleh pemanggil
export const TARGET_CTRL_FREQS = [20, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000, 20000]
export function denseFromControlPoints(pts, n = 160) {
  const dense = []
  for (let i = 0; i <= n; i++) {
    const f = 20 * Math.pow(1000, i / n)
    dense.push([Math.round(f * 100) / 100, interp(pts, f)])
  }
  return dense
}
