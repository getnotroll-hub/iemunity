import { describe, it, expect } from 'vitest'
import { matchChannelFilters, hearingBalanceFilters, replaceTagged } from '../src/renderer/src/channelMatch'
import { filterChainDb, autoEQ } from '../src/renderer/src/dsp'
import { sanitizeFilters } from '../src/renderer/src/eqImport'
import { normalizeProfile } from '../src/renderer/src/profiles'

const grid = Array.from({ length: 200 }, (_, i) => 20 * Math.pow(1000, i / 199))
const bump = (f, at, db) => db * Math.exp(-Math.pow(Math.log(f / at) / 0.3, 2))
const curve = (fn) => grid.map((f) => [f, fn(f)])

describe('match left and right', () => {
  const L = curve((f) => bump(f, 3000, 6))
  const R = curve(() => 0)

  it('cuts the louder ear and boosts the quieter one until they nearly agree', () => {
    const filters = matchChannelFilters(L, R)
    expect(filters.length).toBeGreaterThan(0)
    expect(filters.every((f) => (f.ch === 'L' || f.ch === 'R') && f.by === 'match')).toBe(true)
    const gap = Math.max(...grid.filter((f) => f >= 100 && f <= 8000).map((f) =>
      Math.abs(bump(f, 3000, 6) + filterChainDb(filters, f, 48000, 'L') - filterChainDb(filters, f, 48000, 'R'))))
    expect(gap).toBeLessThan(2)
  })
  it('does nothing for identical ears, or for a plain level difference', () => {
    expect(matchChannelFilters(R, R)).toEqual([])
    expect(matchChannelFilters(curve(() => 3), R)).toEqual([])
  })
  it('needs both channels', () => {
    expect(matchChannelFilters(L, undefined)).toEqual([])
  })
})

describe('hearing balance', () => {
  it('turns down the more sensitive ear only, never boosts, at most 6 dB', () => {
    // nombor = aras paling perlahan yang masih didengar: lebih tinggi = telinga itu lebih lemah
    const out = hearingBalanceFilters({ L: { 1000: -50, 4000: -30, 8000: -40 }, R: { 1000: -54, 4000: -60, 8000: -41 } })
    expect(out.map((f) => [f.freq, f.ch, f.gain])).toEqual([[1000, 'R', -4], [4000, 'R', -6]])
    expect(out.every((f) => f.type === 'PK' && f.by === 'hearing' && f.enabled)).toBe(true)
  })
  it('skips bands measured on one ear only, and the unreliable extremes', () => {
    expect(hearingBalanceFilters({ L: { 31: -10, 16000: -10, 500: -40 }, R: { 31: -60, 16000: -60 } })).toEqual([])
    expect(hearingBalanceFilters(null)).toEqual([])
  })
})

describe('tagged filters', () => {
  const base = { type: 'PK', freq: 1000, gain: -2, q: 2, enabled: true }
  it('replaces only filters of the same kind', () => {
    const all = [{ ...base }, { ...base, ch: 'L', by: 'match' }, { ...base, ch: 'R', by: 'hearing' }]
    expect(replaceTagged(all, 'match', [{ ...base, ch: 'R', by: 'match' }]).map((f) => f.by)).toEqual([undefined, 'hearing', 'match'])
  })
  it('keeps the tag through reload and profiles', () => {
    expect(sanitizeFilters([{ ...base, ch: 'L', by: 'match' }])[0].by).toBe('match')
    expect(sanitizeFilters([{ ...base, by: 'evil' }])[0]).not.toHaveProperty('by')
    expect(normalizeProfile({ name: 'x', filters: [{ ...base, ch: 'R', by: 'hearing' }] }).filters[0].by).toBe('hearing')
  })
})

describe('AutoEQ high cut', () => {
  it('places no filter above freqMax', () => {
    const meas = curve((f) => bump(f, 8000, 8) + bump(f, 500, 4))
    const filters = autoEQ(meas, curve(() => 0), { freqMax: 4000 })
    expect(filters.length).toBeGreaterThan(0)
    expect(filters.every((f) => f.freq <= 4000)).toBe(true)
  })
})
