import { describe, it, expect } from 'vitest'
import { buildDeviceReport, ISSUES_URL } from '../src/renderer/src/deviceReport'

const info = {
  appVersion: '1.7.0', model: 'JadeAudio JA11', handler: 'fiio', productName: 'FIIO JA11', vendorId: 0x2972, productId: 0x10,
  constraints: { maxFilters: 5, minGain: -12, maxGain: 12 }, slot: 3, messages: ['Connected: x', 'Push failed: boom'],
  log: ['10:00:00 [device push] boom', '10:00:01 [clipboard write] denied']
}

describe('dongle report', () => {
  it('has what is needed to reproduce a problem', () => {
    const r = buildDeviceReport(info)
    for (const s of ['IEMunity 1.7.0', 'JadeAudio JA11', 'fiio', '2972:0010', '5 bands', '-12 to +12 dB', 'Slot: 3', 'Push failed: boom', '[device push] boom']) expect(r).toContain(s)
    expect(r).toContain('Did the EQ sound')
  })
  it('leaves out log lines that are not about the dongle', () => {
    expect(buildDeviceReport(info)).not.toContain('clipboard')
  })
  it('copes with a serial device that has no ids, and points at the issue tracker', () => {
    const r = buildDeviceReport({ model: 'Element IV', handler: 'jdslabs', messages: [], log: [] })
    expect(r).toContain('USB ID: unknown')
    expect(ISSUES_URL).toMatch(/^https:\/\/github\.com\/getnotroll-hub\/iemunity\/issues/)
  })
})
