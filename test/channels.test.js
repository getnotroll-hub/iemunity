import { describe, it, expect } from 'vitest'
import { filterChainDb, calcPreamp, eqCascadeCoeffs, eqToEqualizerApo, parseEqText, hasChannelFilters } from '../src/renderer/src/dsp'
import { sanitizeFilters } from '../src/renderer/src/eqImport'
import { normalizeProfile } from '../src/renderer/src/profiles'
import { makeBackup } from '../src/renderer/src/deviceBackup'
import { compareEq } from '../src/renderer/src/eqCompare'
import { cardModel } from '../src/renderer/src/eqCard'
import { moondropParseSlot } from '../src/renderer/src/devicePackets'

const both = { type: 'PK', freq: 100, gain: 2, q: 1, enabled: true }
const left = { type: 'PK', freq: 1000, gain: 6, q: 1, enabled: true, ch: 'L' }
const right = { type: 'PK', freq: 1000, gain: -4, q: 1, enabled: true, ch: 'R' }

describe('left / right filters', () => {
  it('knows when an EQ needs separate channels', () => {
    expect(hasChannelFilters([both])).toBe(false)
    expect(hasChannelFilters([both, { ...left, enabled: false }])).toBe(false)
    expect(hasChannelFilters([both, left])).toBe(true)
  })
  it('computes each side, and the mean of both when no side is asked for', () => {
    expect(filterChainDb([left, right], 1000, 48000, 'L')).toBeCloseTo(6, 1)
    expect(filterChainDb([left, right], 1000, 48000, 'R')).toBeCloseTo(-4, 1)
    expect(filterChainDb([left, right], 1000)).toBeCloseTo(1, 1)
    expect(eqCascadeCoeffs([both, left, right], 48000, 'L')).toHaveLength(2)
  })
  it('sets the pre-amp from the louder side, so neither clips', () => {
    expect(calcPreamp([left, right])).toBeCloseTo(-6, 1)
  })
  it('writes Equalizer APO channel blocks and reads them back', () => {
    const text = eqToEqualizerApo([left, both, right], -6)
    expect(text.split('\n').filter(Boolean).map((l) => l.replace(/:.*Fc/, ': Fc').replace(/ Gain.*$/, ''))).toEqual([
      'Preamp: -6.0 dB', 'Filter 1: Fc 100.0 Hz', 'Channel: L', 'Filter 2: Fc 1000.0 Hz', 'Channel: R', 'Filter 3: Fc 1000.0 Hz', 'Channel: all'
    ])
    expect(parseEqText(text).filters.map((f) => [f.freq, f.ch])).toEqual([[100, undefined], [1000, 'L'], [1000, 'R']])
  })
  it('leaves the output unchanged when there are no channel filters', () => {
    expect(eqToEqualizerApo([both], 0)).not.toContain('Channel')
  })
  it('keeps the channel through saving, loading, backup and profiles', () => {
    expect(sanitizeFilters([left, both, { ...right, ch: 'bogus' }]).map((f) => f.ch)).toEqual(['L', undefined, undefined])
    expect(normalizeProfile({ name: 'p', filters: [left] }).filters[0].ch).toBe('L')
    expect(makeBackup({ filters: [right] }).filters[0].ch).toBe('R')
  })
  it('does not call a left EQ and a right EQ the same', () => {
    const c = compareEq({ filters: [left], preamp: 0 }, { filters: [{ ...left, ch: 'R' }], preamp: 0 })
    expect(c.sameResponse).toBe(false)
    expect(c.inSync).toBe(false)
  })
  it('labels the side on the EQ card', () => {
    expect(cardModel({ curveName: 'x', filters: [left, both], preamp: 0 }).rows.map((r) => r.type)).toEqual(['PK L', 'PK'])
  })
})

describe('Moondrop read-back', () => {
  const reply = (freq) => { const d = new Uint8Array(40); d[27] = freq & 0xff; d[28] = freq >> 8; d[29] = 0; d[30] = 1; d[31] = 0; d[32] = 0xfe; d[33] = 2; return d }
  it('keeps an empty slot as a neutral filter so later filters do not move up', () => {
    expect(moondropParseSlot(reply(0))).toEqual({ type: 'PK', freq: 1000, gain: 0, q: 1, enabled: true })
    expect(moondropParseSlot(reply(500))).toEqual({ type: 'PK', freq: 500, gain: -2, q: 1, enabled: true })
    expect(moondropParseSlot(new Uint8Array(10))).toBe(null)
  })
})
