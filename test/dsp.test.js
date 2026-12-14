import { describe, it, expect } from 'vitest'
import {
  biquadCoeffs, biquadDb, filterChainDb, calcPreamp, eqPeakBoostDb, eqMeanDb, autoEQ, parseEqText, eqToText,
  eqToAutoEqParametric, eqToEqualizerApo, eqToSquigParametric, graphicEqToText, harmanPprOverEar, binomialTwoSided,
  rigOffsetDb, eqCascadeCoeffs, signaturePoints, interpolate
} from '../src/renderer/src/dsp.js'

const dbAt = (f, type, fc, gain, q, fs = 48000) => biquadDb(biquadCoeffs(type, fc, gain, q, fs), f, fs)
const logGrid = (a, b, n) => Array.from({ length: n }, (_, i) => a * Math.pow(b / a, i / (n - 1)))

describe('biquad filters', () => {
  it('peaking filter hits its gain at the centre and is flat far away', () => {
    expect(dbAt(1000, 'PK', 1000, 6, 1.41)).toBeCloseTo(6, 1)
    expect(dbAt(1000, 'PK', 1000, -4, 2)).toBeCloseTo(-4, 1)
    expect(Math.abs(dbAt(30, 'PK', 1000, 6, 1.41))).toBeLessThan(0.3)
  })
  it('low shelf boosts lows and leaves highs; high shelf does the opposite', () => {
    expect(dbAt(30, 'LSQ', 200, 6, 0.7)).toBeCloseTo(6, 0)
    expect(Math.abs(dbAt(10000, 'LSQ', 200, 6, 0.7))).toBeLessThan(0.2)
    expect(dbAt(15000, 'HSQ', 5000, 5, 0.7)).toBeCloseTo(5, 0)
    expect(Math.abs(dbAt(50, 'HSQ', 5000, 5, 0.7))).toBeLessThan(0.2)
  })
  it('LP/HP are -3 dB at the corner for Q=0.707 and attenuate beyond it', () => {
    expect(dbAt(1000, 'LP', 1000, 0, Math.SQRT1_2)).toBeCloseTo(-3, 0)
    expect(dbAt(8000, 'LP', 1000, 0, Math.SQRT1_2)).toBeLessThan(-30)
    expect(dbAt(1000, 'HP', 1000, 0, Math.SQRT1_2)).toBeCloseTo(-3, 0)
    expect(dbAt(100, 'HP', 1000, 0, Math.SQRT1_2)).toBeLessThan(-30)
  })
  it('notch cuts deeply at its centre only', () => {
    expect(dbAt(1000, 'NO', 1000, 0, 5)).toBeLessThan(-40)
    expect(Math.abs(dbAt(100, 'NO', 1000, 0, 5))).toBeLessThan(0.2)
  })
  it('survives degenerate input (empty number fields) without NaN', () => {
    for (const bad of [0, NaN, '', undefined, -3]) {
      const c = biquadCoeffs('PK', bad, bad, bad)
      expect(c.every(Number.isFinite)).toBe(true)
    }
    expect(Number.isFinite(filterChainDb([{ type: 'PK', freq: 0, gain: 3, q: 0 }], 1000))).toBe(true)
  })
  it('disabled filters are skipped', () => {
    expect(filterChainDb([{ type: 'PK', freq: 1000, gain: 9, q: 1, enabled: false }], 1000)).toBe(0)
  })
})

describe('pre-amp and headroom', () => {
  it('pre-amp cancels the largest boost (rounded up to 0.1 dB)', () => {
    const f = [{ type: 'PK', freq: 1000, gain: 6, q: 1.41 }]
    expect(eqPeakBoostDb(f)).toBeGreaterThan(5.5)
    expect(calcPreamp(f)).toBeLessThanOrEqual(-5.5)
    expect(calcPreamp(f)).toBeGreaterThanOrEqual(-6.3)
  })
  it('is 0 when there are only cuts or no filters', () => {
    expect(calcPreamp([])).toBe(0)
    expect(calcPreamp([{ type: 'PK', freq: 1000, gain: -5, q: 1 }])).toBe(0)
  })
  it('mean level shift includes the pre-amp', () => {
    expect(eqMeanDb([], -3)).toBeCloseTo(-3, 5)
    expect(eqMeanDb([{ type: 'PK', freq: 1000, gain: 6, q: 1 }], 0)).toBeGreaterThan(0)
  })
  it('cascade coefficients only include enabled filters', () => {
    const co = eqCascadeCoeffs([{ type: 'PK', freq: 1000, gain: 3, q: 1 }, { type: 'PK', freq: 2000, gain: 3, q: 1, enabled: false }], 44100)
    expect(co).toHaveLength(1)
    expect(co[0]).toHaveLength(5)
  })
})

describe('EQ text formats', () => {
  const filters = [
    { type: 'PK', freq: 1234.5, gain: -2.5, q: 1.41, enabled: true },
    { type: 'LSQ', freq: 105, gain: 4, q: 0.7, enabled: true },
    { type: 'HSQ', freq: 8000, gain: -3, q: 0.7, enabled: true },
    { type: 'LP', freq: 15000, gain: 0, q: 0.7, enabled: true },
    { type: 'PK', freq: 500, gain: 1, q: 1, enabled: false }
  ]
  it('APO and AutoEQ exports use LSC/HSC/LPQ names, never LSQ/HSQ', () => {
    const apo = eqToEqualizerApo(filters, -3)
    expect(apo).toContain('Preamp: -3.0 dB')
    expect(apo).toContain('ON LSC Fc 105.0 Hz Gain 4.0 dB')
    expect(apo).toContain('ON HSC')
    expect(apo).toContain('ON LPQ Fc 15000.0 Hz Q 0.70')
    expect(apo).not.toMatch(/LSQ|HSQ/)
    expect(apo.match(/Filter \d+:/g)).toHaveLength(4) // yang dilumpuhkan tak dieksport
    expect(eqToAutoEqParametric(filters, -3)).toContain('LSC')
  })
  it('squig/generic text keeps LSQ/HSQ', () => {
    expect(eqToSquigParametric(filters, 0)).toContain('LSQ')
  })
  it('round-trips through parseEqText', () => {
    for (const text of [eqToText(filters, -3), eqToEqualizerApo(filters, -3), eqToSquigParametric(filters, -3)]) {
      const { filters: back, preamp } = parseEqText(text)
      expect(preamp).toBe(-3)
      expect(back.map((f) => f.type)).toEqual(['PK', 'LSQ', 'HSQ', 'LP'])
      expect(back[0].freq).toBeCloseTo(1234.5, 0)
      expect(back[1].gain).toBe(4)
    }
  })
  it('parses gainless LPQ/HPQ/NO lines and APO names', () => {
    const { filters: f } = parseEqText('Preamp: -1 dB\nFilter 1: ON HPQ Fc 30 Hz Q 0.7\nFilter 2: ON NO Fc 60 Hz Q 8\nFilter 3: ON HSC Fc 9000 Hz Gain -2 dB Q 0.7\nFilter 4: OFF PK Fc 100 Hz Gain 1 dB Q 1')
    expect(f.map((x) => x.type)).toEqual(['HP', 'NO', 'HSQ', 'PK'])
    expect(f[3].enabled).toBe(false)
    expect(f[0].gain).toBe(0)
  })
  it('GraphicEQ is a single 127-band line (Wavelet/JamesDSP format)', () => {
    const txt = graphicEqToText([{ type: 'PK', freq: 1000, gain: 6, q: 1.41 }], -6)
    expect(txt.trim().split('\n')).toHaveLength(1)
    expect(txt.startsWith('GraphicEQ: 20 ')).toBe(true)
    const bands = txt.replace('GraphicEQ: ', '').trim().split('; ')
    expect(bands).toHaveLength(127)
    expect(bands[0].split(' ').length).toBe(2)
  })
})

describe('AutoEQ', () => {
  const grid = logGrid(20, 20000, 220)
  const target = grid.map((f) => [f, 0])
  const bumpy = grid.map((f) => [f, 5 * Math.exp(-Math.pow(Math.log(f / 3000) / 0.35, 2)) + 4 * Math.exp(-Math.pow(Math.log(f / 80) / 0.8, 2))])
  const rms = (pts, filters) => {
    let s = 0, n = 0
    for (const [f, v] of pts) { if (f < 40 || f > 10000) continue; const d = v + filterChainDb(filters, f); s += d * d; n++ }
    return Math.sqrt(s / n)
  }
  it('reduces the error against the target', () => {
    const fl = autoEQ(bumpy, target, { maxFilters: 6 })
    expect(fl.length).toBeGreaterThan(0)
    expect(rms(bumpy, fl)).toBeLessThan(rms(bumpy, []) * 0.5)
  })
  it('respects the filter-count and gain limits', () => {
    const fl = autoEQ(bumpy, target, { maxFilters: 3, gainMax: 4 })
    expect(fl.length).toBeLessThanOrEqual(3)
    expect(fl.every((f) => Math.abs(f.gain) <= 4)).toBe(true)
  })
  it('device-aware: PK-only devices never receive shelves', () => {
    const fl = autoEQ(bumpy, target, { maxFilters: 8, allowLS: false, allowHS: false })
    expect(fl.every((f) => f.type === 'PK')).toBe(true)
  })
  it('does nothing when the response already matches', () => {
    expect(autoEQ(target, target)).toEqual([])
  })
})

describe('Harman over-ear preference model (Olive 2013)', () => {
  const grid = logGrid(20, 20000, 200)
  const flat = grid.map((f) => [f, 0])
  it('a perfect match scores 114.49', () => {
    const r = harmanPprOverEar(flat, flat)
    expect(r.score).toBeCloseTo(114.49, 2)
    expect(r.sd).toBeCloseTo(0, 6)
  })
  it('is invariant to a constant level offset', () => {
    const shifted = grid.map((f) => [f, 7])
    expect(harmanPprOverEar(shifted, flat).score).toBeCloseTo(114.49, 2)
  })
  it('penalises tilt through the slope term and SD', () => {
    const tilt = grid.map((f) => [f, 2 * Math.log2(f / 1000)]) // +2 dB/oct
    const r = harmanPprOverEar(tilt, flat)
    expect(Math.abs(r.slope)).toBeCloseTo(2 / Math.LN2, 1) // cerun terhadap ln f, seperti AutoEq
    expect(r.score).toBeLessThan(114.49 - 15.52 * 2.8)
  })
  it('returns null for degenerate input', () => {
    expect(harmanPprOverEar([], flat)).toBeNull()
  })
})

describe('misc helpers', () => {
  it('binomial test: 8/8 is significant, 4/8 is not, symmetric', () => {
    expect(binomialTwoSided(8, 8)).toBeCloseTo(2 / 256, 6)
    expect(binomialTwoSided(4, 8)).toBeCloseTo(1, 6)
    expect(binomialTwoSided(2, 10)).toBeCloseTo(binomialTwoSided(8, 10), 9)
    expect(binomialTwoSided(0, 5)).toBeCloseTo(2 / 32, 6)
  })
  it('rig offset is antisymmetric and zero for the same rig / unknown rigs', () => {
    for (const f of [100, 3000, 8000, 15000]) {
      expect(rigOffsetDb('5128', '711', f) + rigOffsetDb('711', '5128', f)).toBeCloseTo(0, 9)
    }
    expect(rigOffsetDb('711', '711', 3000)).toBe(0)
    expect(rigOffsetDb('over-ear', '711', 3000)).toBe(0)
  })
  it('interpolates in log-frequency and clamps outside the range', () => {
    const pts = [[100, 0], [10000, 10]]
    expect(interpolate(pts, 1000)).toBeCloseTo(5, 6)
    expect(interpolate(pts, 10)).toBe(0)
    expect(interpolate(pts, 50000)).toBe(10)
  })
  it('sound signature targets cover the audible range', () => {
    const p = signaturePoints('Warm')
    expect(p[0][0]).toBeCloseTo(20, 0)
    expect(p[p.length - 1][0]).toBeGreaterThan(19000)
  })
})
