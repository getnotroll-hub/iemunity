import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { HID_DEVICE_CONFIG, SERIAL_DEVICE_CONFIG, PEQ_CONSTRAINTS, matchHidDevice, resolveConstraints } from '../src/renderer/src/deviceConfig'
import { HANDLER_CAPS, deviceRows, sendsPreamp, pregainToSend, canOfferPreamp } from '../src/renderer/src/deviceStatus'

const panel = fs.readFileSync(new URL('../src/renderer/src/DevicePanel.jsx', import.meta.url), 'utf8')

describe('device registry', () => {
  it('every peqConstraintsRef used by a vendor, device or group exists in PEQ_CONSTRAINTS', () => {
    const refs = new Set()
    const scan = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'peqConstraintsRef') refs.add(v); else scan(v) } }
    scan(HID_DEVICE_CONFIG)
    scan(SERIAL_DEVICE_CONFIG)
    const missing = [...refs].filter((r) => !PEQ_CONSTRAINTS[r])
    expect(missing).toEqual([])
  })
  it('constraints are sane for every ref', () => {
    for (const [name, c] of Object.entries(PEQ_CONSTRAINTS)) {
      expect(c.maxFilters, name).toBeGreaterThan(0)
      expect(c.minGain, name).toBeLessThan(0)
      expect(c.maxGain, name).toBeGreaterThan(0)
    }
  })
  it('matches a named FiiO device and falls back to the vendor for unknown product names', () => {
    const ja11 = matchHidDevice(0x2972, 0x1234, 'JadeAudio JA11')
    expect(ja11.handler).toBe('fiio')
    expect(resolveConstraints(ja11.modelConfig).maxFilters).toBe(5)
    expect(matchHidDevice(0x152a, 1, 'Anything').handler).toBe('fosi')
    expect(matchHidDevice(0xffff, 1, 'Nothing')).toBeNull()
  })
  it('resolveConstraints returns usable defaults when nothing is known', () => {
    expect(resolveConstraints({})).toMatchObject({ maxFilters: 10, minGain: -12, maxGain: 12 })
    expect(resolveConstraints(null)).toBeNull()
  })
})

describe('capability table matches DevicePanel.jsx', () => {
  const pushed = new Set([...panel.matchAll(/d\.handler === '([\w-]+)' \? push\w+/g)].map((m) => m[1]))
  const pulled = new Set([...panel.matchAll(/if \(d\.handler === '([\w-]+)'\) return pull\w+\(\)/g)].map((m) => m[1]))
  it('found the dispatch tables in the source', () => {
    expect(pushed.size).toBeGreaterThanOrEqual(5)
    expect(pulled.size).toBeGreaterThanOrEqual(4)
  })
  it('handlers listed as pushable are exactly those dispatched (jdslabs is dispatched through the serial branch)', () => {
    const claimed = Object.entries(HANDLER_CAPS).filter(([, c]) => c.push).map(([h]) => h).sort()
    const actual = [...pushed, 'jdslabs'].sort()
    expect(claimed).toEqual(actual)
  })
  it('handlers listed as pullable are exactly those with a real pull implementation', () => {
    const real = [...pulled].filter((h) => h !== 'fosi') // pullFosi only prints "not supported"
    const claimed = Object.entries(HANDLER_CAPS).filter(([, c]) => c.pull).map(([h]) => h).sort()
    expect(claimed).toEqual(real.sort())
    expect(panel).toMatch(/const pullFosi = async \(\) => \{\s*setStatus\('Fosi pull: use Push only/)
  })
  it('table rows cover every vendor in the config', () => {
    const rows = deviceRows()
    for (const v of [...HID_DEVICE_CONFIG, ...SERIAL_DEVICE_CONFIG]) expect(rows.some((r) => r.manufacturer === v.manufacturer), v.manufacturer).toBe(true)
    expect(rows.every((r) => Array.isArray(r.reports))).toBe(true)
  })
})

describe('which pushes include the pre-amp', () => {
  it('matches what DevicePanel actually writes', () => {
    expect(sendsPreamp('fiio', {})).toBe(true)
    expect(sendsPreamp('jdslabs', {})).toBe(true)
    expect(sendsPreamp('fosi', { deviceHandlesPregain: false })).toBe(false)
    for (const h of ['walkplay', 'ktmicro', 'moondrop']) {
      expect(sendsPreamp(h, {})).toBe(false)
      expect(sendsPreamp(h, { deviceHandlesPregain: true })).toBe(false)
      expect(sendsPreamp(h, { deviceHandlesPregain: false })).toBe(true)
    }
  })
})

describe('optional pre-amp for dongles that are not known to manage it', () => {
  it('is sent only when the user turns it on, never raises volume, and rounds down on whole-dB registers', () => {
    expect(pregainToSend('walkplay', {}, -5.4, false)).toBeNull()
    expect(pregainToSend('walkplay', {}, -5.4, true)).toBe(-6)
    expect(pregainToSend('ktmicro', {}, -5.4, true)).toBe(-6)
    expect(pregainToSend('moondrop', {}, -5.4, true)).toBe(-5.4)
    expect(pregainToSend('walkplay', {}, 3, true)).toBe(0)
  })
  it('is never offered for a dongle that manages its own, or for other protocols', () => {
    expect(canOfferPreamp('walkplay', { deviceHandlesPregain: true })).toBe(false)
    expect(canOfferPreamp('fosi', {})).toBe(false)
    expect(canOfferPreamp('fiio', {})).toBe(false)
    expect(canOfferPreamp('moondrop', {})).toBe(true)
    expect(pregainToSend('walkplay', { deviceHandlesPregain: true }, -5, true)).toBeNull()
    expect(sendsPreamp('walkplay', {}, true)).toBe(true)
  })
})
