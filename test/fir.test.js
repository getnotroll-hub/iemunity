import { describe, it, expect } from 'vitest'
import { fft, buildFirTaps, firResponseDb, encodeWavFloat32, FIR_RATE } from '../src/renderer/src/firExport'
import { filterChainDb } from '../src/renderer/src/dsp'

describe('fft', () => {
  it('forward then inverse returns the input (scaled by N)', () => {
    const n = 64
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + (i % 5))
    const im = new Float64Array(n)
    const r0 = Array.from(re)
    fft(re, im, false)
    fft(re, im, true)
    re.forEach((v, i) => expect(v / n).toBeCloseTo(r0[i], 9))
  })
  it('finds a single tone at the right bin', () => {
    const n = 256
    const re = Float64Array.from({ length: n }, (_, i) => Math.cos(2 * Math.PI * 10 * i / n))
    const im = new Float64Array(n)
    fft(re, im)
    expect(Math.hypot(re[10], im[10])).toBeCloseTo(n / 2, 6)
    expect(Math.hypot(re[11], im[11])).toBeLessThan(1e-6)
  })
})

describe('FIR taps follow the parametric EQ', () => {
  const PK = (freq, gain, q = 1.2) => ({ type: 'PK', freq, gain, q, enabled: true })
  const filters = [PK(120, 4), PK(3000, -3, 2), { type: 'HSQ', freq: 9000, gain: 2.5, q: 0.7, enabled: true }]
  const taps = buildFirTaps(filters, -2, { taps: 8192 })

  it('has the requested length', () => {
    expect(taps.length).toBe(8192)
  })
  it('reproduces the EQ magnitude within 0.5 dB from 40 Hz to 15 kHz', () => {
    let worst = 0
    for (const f of [40, 60, 120, 250, 800, 1500, 3000, 5000, 9000, 12000, 15000]) {
      const want = filterChainDb(filters, f, FIR_RATE) - 2
      const got = firResponseDb(taps, f)
      worst = Math.max(worst, Math.abs(got - want))
    }
    expect(worst).toBeLessThan(0.5)
  })
  it('is linear phase: the energy peak sits at the centre', () => {
    let peak = 0
    for (let i = 1; i < taps.length; i++) if (Math.abs(taps[i]) > Math.abs(taps[peak])) peak = i
    expect(Math.abs(peak - taps.length / 2)).toBeLessThanOrEqual(2)
  })
  it('a flat EQ gives a unit impulse (no coloration)', () => {
    const flat = buildFirTaps([], 0, { taps: 1024 })
    expect(firResponseDb(flat, 1000)).toBeCloseTo(0, 1)
    expect(firResponseDb(flat, 8000)).toBeCloseTo(0, 1)
  })
  it('rejects a non power-of-two length', () => {
    expect(() => buildFirTaps([], 0, { taps: 1000 })).toThrow(/power of two/)
  })
})

describe('WAV encoding', () => {
  it('writes a valid 32-bit float mono WAV at 48 kHz', () => {
    const samples = Float32Array.from([0, 0.5, -0.25, 1])
    const w = encodeWavFloat32(samples, 48000)
    const v = new DataView(w.buffer)
    const s = (o, n) => String.fromCharCode(...w.slice(o, o + n))
    expect(s(0, 4)).toBe('RIFF')
    expect(s(8, 4)).toBe('WAVE')
    expect(v.getUint16(20, true)).toBe(3) // IEEE float
    expect(v.getUint16(22, true)).toBe(1) // mono
    expect(v.getUint32(24, true)).toBe(48000)
    expect(v.getUint16(34, true)).toBe(32)
    expect(s(36, 4)).toBe('data')
    expect(v.getUint32(40, true)).toBe(16)
    expect(v.getFloat32(44 + 4, true)).toBeCloseTo(0.5)
    expect(v.getUint32(4, true)).toBe(36 + 16)
  })
})
