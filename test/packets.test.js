import { describe, it, expect } from 'vitest'
import {
  FIIO, fiioGainBytes, fiioParseGain, fiioGlobalGainPacket, fiioCountPacket, fiioFilterPacket, fiioSavePacket,
  computeIIRFilter, toLEBytes, walkplayFilterPacket, walkplayGainPacket, WALKPLAY_COMMIT,
  ktmBandPackets, ktmPregainPacket, KTM_CLEAR_PACKET, KTM_COMMIT_PACKET,
  moondropFilterPacket, moondropCoeffPacket, moondropPregainPacket, MOONDROP_SAVE_PACKET,
  fosiFilterPacket, fosiApplyPacket, fosiSelectPacket, fosiCommitPacket, jdsCommand, verifyReadback, NEUTRAL_FILTER
} from '../src/renderer/src/devicePackets'
import { biquadCoeffs } from '../src/renderer/src/dsp'

// Nilai "emas" di bawah dikira TANGAN daripada format protokol (bukan disalin daripada output kod) — ujian ini menangkap
// perubahan tak sengaja pada bait yang dihantar ke perkakasan. Ia TIDAK membuktikan protokol betul pada peranti sebenar.
const bytes = (p) => [...new Uint8Array(p)] // sama seperti conversion ke Uint8Array sebelum dihantar
const PK = (freq, gain, q, type = 'PK') => ({ type, freq, gain, q })

describe('FiiO packets', () => {
  it('encodes gain as 0.1 dB two\'s complement, big-endian, and parses it back', () => {
    expect(fiioGainBytes(3)).toEqual([0, 30])
    expect(fiioGainBytes(-3)).toEqual([0xff, 0xe2])
    expect(fiioGainBytes(0)).toEqual([0, 0])
    for (const g of [-12, -7.5, -0.1, 0.1, 4.4, 12]) expect(fiioParseGain(...fiioGainBytes(g))).toBeCloseTo(g, 5)
  })
  it('builds a filter packet byte-for-byte', () => {
    expect(fiioFilterPacket(2, PK(1000, 3, 1.41))).toEqual([0xaa, 0x0a, 0, 0, 0x15, 8, 2, 0, 30, 0x03, 0xe8, 0, 141, 0, 0, 0xee])
    expect(fiioFilterPacket(0, PK(60, -3, 0.7, 'LSQ'))).toEqual([0xaa, 0x0a, 0, 0, 0x15, 8, 0, 0xff, 0xe2, 0, 60, 0, 70, 1, 0, 0xee])
    expect(fiioFilterPacket(9, PK(9000, 1, 2, 'HSQ'))[13]).toBe(2)
  })
  it('never writes an unsupported type as a different filter silently from this builder (unknown → PK 0; the UI blocks them earlier)', () => {
    expect(fiioFilterPacket(0, PK(1000, 1, 1, 'LP'))[13]).toBe(0)
  })
  it('global gain = maxGain + pre-amp in 0.1 dB, little-endian, two\'s complement for negatives', () => {
    expect(fiioGlobalGainPacket(12, -5)).toEqual([0xaa, 0x0a, 0, 0, 0x17, 2, 70, 0, 0, 0xee])
    expect(fiioGlobalGainPacket(12, -15)).toEqual([0xaa, 0x0a, 0, 0, 0x17, 2, 226, 255, 0, 0xee])
    expect(fiioGlobalGainPacket(12, undefined)).toEqual([0xaa, 0x0a, 0, 0, 0x17, 2, 120, 0, 0, 0xee])
  })
  it('count and save packets (custom save command honoured)', () => {
    expect(fiioCountPacket(5)).toEqual([0xaa, 0x0a, 0, 0, 0x18, 1, 5, 0, 0xee])
    expect(fiioSavePacket(undefined, 7)).toEqual([0xaa, 0x0a, 0, 0, FIIO.SAVE, 1, 7, 0, 0xee])
    expect(fiioSavePacket(0x21, 160)[4]).toBe(0x21)
  })
})

describe('WalkPlay / Moondrop IIR coefficients', () => {
  const dec = (b) => [0, 1, 2, 3, 4].map((i) => (b[i * 4] | (b[i * 4 + 1] << 8) | (b[i * 4 + 2] << 16) | (b[i * 4 + 3] << 24)) / 1073741824)
  it('matches an independent biquad implementation (Q30, a-coefficients negated)', () => {
    for (const f of [30, 100, 1000, 4000, 12000]) for (const g of [-9, -2, 0, 3, 9]) for (const q of [0.5, 1, 2.5, 6]) {
      const c = biquadCoeffs('PK', f, g, q, 96000)
      const d = dec(computeIIRFilter(f, g, q))
      const want = [c[0], c[1], c[2], -c[4], -c[5]]
      want.forEach((w, i) => expect(d[i], `f=${f} g=${g} q=${q} i=${i}`).toBeCloseTo(w, 6))
    }
  })
  it('always produces 20 byte values and stays within the signed Q30 range for realistic filters', () => {
    for (const f of [20, 50, 200, 1000, 5000, 10000, 16000]) for (const g of [-12, 0, 12]) for (const q of [0.3, 1, 8]) {
      const b = computeIIRFilter(f, g, q)
      expect(b).toHaveLength(20)
      expect(b.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)).toBe(true)
      expect(Math.max(...dec(b).map(Math.abs))).toBeLessThan(2)
    }
  })
  it('toLEBytes splits little-endian and handles negatives as two\'s complement', () => {
    expect(toLEBytes(1000, 2)).toEqual([0xe8, 0x03])
    expect(toLEBytes(-768, 2)).toEqual([0x00, 0xfd])
  })
})

describe('WalkPlay packets', () => {
  it('lays out a filter packet at the offsets the pull parser reads (27/29/31/33)', () => {
    const p = walkplayFilterPacket(3, PK(1000, 3, 1), {}, 101)
    expect(p).toHaveLength(37)
    expect(p.slice(0, 7)).toEqual([1, 9, 0x18, 0, 3, 0, 0])
    expect(p.slice(27, 29)).toEqual([0xe8, 0x03]) // freq 1000
    expect(p.slice(29, 31)).toEqual([0x00, 0x01]) // q 1.0 × 256
    expect(p.slice(31, 33)).toEqual([0x00, 0x03]) // gain 3 × 256
    expect(p.slice(33)).toEqual([2, 0, 101, 0]) // PK, pad, slot, END
  })
  it('encodes negative gain, shelf types and a per-model slot override (including slot 0)', () => {
    expect(walkplayFilterPacket(0, PK(100, -3, 0.7, 'LSQ'), { defaultIndex: 0 }, 101).slice(31)).toEqual([0x00, 0xfd, 1, 0, 0, 0])
    expect(walkplayFilterPacket(0, PK(8000, 2, 1, 'HSQ'), {}, 101)[33]).toBe(3)
    expect(walkplayFilterPacket(0, PK(1000, 0, 1), {}, 101)[7 + 3]).toBe(0x40) // b0 = 1.0 in Q30 when gain = 0 → 0x40000000
  })
  it('global gain honours the hardware buffer and never boosts', () => {
    expect(bytes(walkplayGainPacket(-7, -5))[4]).toBe(254) // -2 dB written
    expect(bytes(walkplayGainPacket(-3, -5))[4]).toBe(0) // buffer covers it
    expect(bytes(walkplayGainPacket(-3, null))[4]).toBe(253) // no buffer: write as is
    expect(bytes(walkplayGainPacket(undefined, null))[4]).toBe(0)
  })
  it('commit sequence matches the vendor app order', () => {
    expect(WALKPLAY_COMMIT).toEqual([[1, 5, 0], [1, 0x17, 0], [1, 0x0a, 4, 0, 0, 255, 255, 0], [1, 1, 0]])
  })
})

describe('KT Micro packets', () => {
  it('encodes gain/frequency and Q/type with 2x frequency compensation', () => {
    const [a, b] = ktmBandPackets(0x26, 0x27, PK(1000, -3, 1.5, 'LSQ'), true)
    expect(a).toEqual([0x26, 0, 0, 0, 0x57, 0, 0xe2, 0xff, 0xf4, 0x01])
    expect(b).toEqual([0x27, 0, 0, 0, 0x57, 0, 0xdc, 0x05, 3, 0])
    const [c, d] = ktmBandPackets(0x28, 0x29, PK(1000, 2.5, 1, 'HSQ'), false)
    expect(c.slice(6)).toEqual([25, 0, 0xe8, 0x03])
    expect(d.slice(6)).toEqual([0xe8, 0x03, 4, 0])
    expect(ktmBandPackets(0, 1, PK(100, 0, 1), false)[1][8]).toBe(0) // PK type
  })
  it('pre-gain, clear and commit packets', () => {
    expect(ktmPregainPacket(-3)).toEqual([0x66, 0, 0, 0, 0x57, 0, 253, 0, 0, 0])
    expect(ktmPregainPacket(2)[6]).toBe(2)
    expect(ktmPregainPacket(undefined)[6]).toBe(0)
    expect(KTM_CLEAR_PACKET).toEqual([0, 0, 0, 0, 0x43, 0, 0, 0, 0, 0])
    expect(KTM_COMMIT_PACKET).toEqual([0, 0, 0, 0, 0x53, 0, 0, 0, 0, 0])
  })
})

describe('Moondrop packets', () => {
  it('builds a 36-byte filter packet', () => {
    const p = moondropFilterPacket(1, PK(1000, 2, 1, 'HSQ'))
    expect(p).toHaveLength(36)
    expect(p.slice(0, 7)).toEqual([1, 9, 0x18, 0, 1, 0, 0])
    expect(p.slice(27)).toEqual([0xe8, 0x03, 0x00, 0x01, 0x00, 0x02, 3, 0, 7])
  })
  it('encodes negative gain and the other packets', () => {
    expect(moondropFilterPacket(0, PK(100, -3, 1)).slice(31, 33)).toEqual([0x00, 0xfd])
    expect(moondropCoeffPacket(4)).toEqual([1, 0x0a, 4, 0, 255, 255, 255])
    expect(moondropPregainPacket(-3)).toEqual([1, 0x23, 0, 0x00, 0xfd])
    expect(moondropPregainPacket(1)).toEqual([1, 0x23, 0, 0x00, 0x01])
    expect(MOONDROP_SAVE_PACKET).toEqual([1, 1])
  })
})

describe('Fosi packets', () => {
  it('writes little-endian float32 fields in a 63-byte report', () => {
    const p = fosiFilterPacket(7, 3, { type: 'PK', freq: 1000, q: 1, gain: 2 })
    expect(p).toHaveLength(63)
    expect(p.slice(0, 5)).toEqual([0x77, 0x8d, 7, 3, 2])
    expect(p.slice(5, 9)).toEqual([0x00, 0x00, 0x7a, 0x44]) // 1000.0f
    expect(p.slice(9, 13)).toEqual([0x00, 0x00, 0x80, 0x3f]) // 1.0f
    expect(p.slice(13, 17)).toEqual([0, 0, 0, 0])
    expect(p.slice(17, 21)).toEqual([0x00, 0x00, 0x00, 0x40]) // 2.0f
    expect(p.slice(21).every((x) => x === 0)).toBe(true)
    expect(fosiFilterPacket(7, 0, { type: 'LSQ', freq: 1, q: 1, gain: 0 })[4]).toBe(1)
    expect(fosiFilterPacket(7, 0, { type: 'HSQ', freq: 1, q: 1, gain: 0 })[4]).toBe(3)
  })
  it('select / apply / commit packets', () => {
    expect(fosiSelectPacket(7)).toEqual([0x77, 0x8a, 7, 0, 0])
    expect(fosiCommitPacket(7)).toEqual([0x77, 0x92, 7, 0, 0])
    const a = fosiApplyPacket(7, 5)
    expect(a).toHaveLength(63)
    expect(a.slice(0, 4)).toEqual([0x77, 0x8e, 7, 5])
  })
})

describe('JDS Labs command text', () => {
  it('overwrites unused bands with a neutral filter and always sends the pre-gain, so nothing old stays active', () => {
    expect(jdsCommand([PK(100, 3, 1.414)], 0, 3)).toBe('SET PEQ 0 PK 100.0 3.0 1.414\nSET PEQ 1 PK 1000.0 0.0 1.000\nSET PEQ 2 PK 1000.0 0.0 1.000\nSET PREGAIN 0.0\n')
  })
  it('formats filters and the pre-gain line', () => {
    expect(jdsCommand([PK(100, 3, 1.414)], -2)).toBe('SET PEQ 0 PK 100.0 3.0 1.414\nSET PREGAIN -2.0\n')
    expect(jdsCommand([PK(100, 3, 1.414), PK(2500, -1.25, 2, 'HSQ')], 0)).toBe('SET PEQ 0 PK 100.0 3.0 1.414\nSET PEQ 1 HSQ 2500.0 -1.3 2.000\nSET PREGAIN 0.0\n')
  })
})

describe('read-back verification of a Push', () => {
  const W = [{ type: 'PK', freq: 1000, gain: 2, q: 1 }, { type: 'LSQ', freq: 90, gain: -1.5, q: 0.7 }]
  const same = [{ type: 'PK', freq: 1000, gain: 2, q: 1 }, { type: 'LSQ', freq: 90, gain: -1.5, q: 0.7 }]
  it('accepts identical and rounding-level differences', () => {
    expect(verifyReadback(W, same)).toEqual([])
    expect(verifyReadback(W, [{ type: 'PK', freq: 1001, gain: 2.04, q: 1.02 }, { type: 'LSQ', freq: 90, gain: -1.5, q: 0.7 }])).toEqual([])
  })
  it('flags a slot that did not take the write (the slot-3 case seen on real hardware)', () => {
    const after = [same[0], { type: 'PK', freq: 8120, gain: -2.2, q: 2 }]
    expect(verifyReadback(W, after)).toEqual([1])
    expect(verifyReadback(W, [same[0]])).toEqual([1]) // slot missing entirely
    expect(verifyReadback(W, [{ ...same[0], type: 'HSQ' }, same[1]])).toEqual([0])
  })
  it('flags leftover ACTIVE filters beyond what was written, but accepts neutral padding', () => {
    expect(verifyReadback(W, [...same, { type: 'PK', freq: 515, gain: 0.9, q: 1.8 }])).toEqual([2])
    expect(verifyReadback(W, [...same, { type: 'PK', freq: 1000, gain: 0, q: 1 }, { type: 'PK', freq: 1000, gain: 0.02, q: 1 }])).toEqual([])
  })
  it('neutral filter has zero gain and pads a Walkplay packet that does nothing', () => {
    expect(NEUTRAL_FILTER.gain).toBe(0)
    const p = walkplayFilterPacket(7, NEUTRAL_FILTER, {}, 101)
    expect(p.slice(31, 33)).toEqual([0, 0]) // gain 0
    expect(p[7 + 3]).toBe(0x40) // b0 = 1.0 (identity)
  })
})

describe('pre-amp limits', () => {
  it('never lets an extreme or broken value wrap around into a boost', () => {
    expect(walkplayGainPacket(-200, null).at(-1)).toBe(-30)
    expect(walkplayGainPacket(NaN, null).at(-1)).toBe(0)
    expect(walkplayGainPacket(500, null).at(-1)).toBe(10)
    expect(ktmPregainPacket(-200)[6]).toBe(256 - 30)
    expect(moondropPregainPacket(-200).slice(-2)).toEqual(moondropPregainPacket(-30).slice(-2))
    expect(fiioGlobalGainPacket(12, -9999)).toEqual(fiioGlobalGainPacket(12, -30))
  })
})
