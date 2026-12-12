import { describe, it, expect } from 'vitest'
import { makeBackup, parseBackup, backupFileName, BACKUP_KIND } from '../src/renderer/src/deviceBackup'
import { normalizeProfile } from '../src/renderer/src/profiles'

const F = [{ type: 'PK', freq: 1000, gain: 2.5, q: 1.4, enabled: true }, { type: 'LSQ', freq: 90, gain: -1, q: 0.7, enabled: false }]

describe('device EQ backup', () => {
  it('round-trips filters, pre-amp and metadata', () => {
    const b = makeBackup({ model: 'WalkPlay DSP SchemeNo16', productName: 'Protocol Max', vendorId: 0x3302, productId: 0x43cc, filters: F, preamp: -3.5, reason: 'before-push' })
    expect(b.kind).toBe(BACKUP_KIND)
    const r = parseBackup(JSON.stringify(b))
    expect(r.isBackup).toBe(true)
    expect(r.model).toBe('WalkPlay DSP SchemeNo16')
    expect(r.preamp).toBe(-3.5)
    expect(r.filters).toEqual(F)
    expect(r.savedAt).toBe(b.savedAt)
  })
  it('also reads a plain IEMunity EQ JSON (no metadata)', () => {
    const r = parseBackup(JSON.stringify({ preamp: -1, filters: [{ type: 'PK', freq: 100, gain: 1, q: 1 }] }))
    expect(r.isBackup).toBe(false)
    expect(r.filters).toHaveLength(1)
    expect(r.model).toBe('')
  })
  it('rejects text that is not a JSON EQ with a clear message', () => {
    expect(() => parseBackup('Filter: ON PK Fc 100 Hz Gain 1 dB Q 1')).toThrow(/not an IEMunity backup/)
    expect(() => parseBackup('{"filters": []}')).toThrow(/no usable filters/i)
    expect(() => parseBackup('nonsense')).toThrow()
  })
  it('does not trust hostile or malformed filters', () => {
    const r = parseBackup(JSON.stringify({ filters: [{ type: 'PK', freq: -5, gain: 1, q: 1 }, { type: 'EVIL', freq: 100 }, { type: 'PK', freq: 200, gain: 'x', q: 1 }, { type: 'HSQ', freq: 8000, gain: 2, q: 0 }] }))
    expect(r.filters.map((f) => f.type)).toEqual(['HSQ'])
    expect(r.filters[0].q).toBeGreaterThan(0)
  })
  it('creates safe, sortable file names', () => {
    const n = backupFileName('Weird/Name: <Max>?', new Date('2026-12-12T13:20:11Z'))
    expect(n).toBe('Weird-Name-Max-EQ-2026-12-12-13-20-11.json')
    expect(backupFileName('', new Date('2026-01-02T03:04:05Z'))).toBe('dongle-EQ-2026-01-02-03-04-05.json')
  })
})

describe('profile "push to dongle" flag', () => {
  it('defaults to off and only accepts a real true', () => {
    expect(normalizeProfile({ name: 'a', filters: [] }).pushToDevice).toBe(false)
    expect(normalizeProfile({ name: 'a', pushToDevice: 'yes' }).pushToDevice).toBe(false)
    expect(normalizeProfile({ name: 'a', pushToDevice: true }).pushToDevice).toBe(true)
  })
})
