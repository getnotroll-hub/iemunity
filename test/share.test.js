import { describe, it, expect } from 'vitest'
import { buildCsv, encodeShare, decodeShare, utf8ToBase64, base64ToUtf8 } from '../src/renderer/src/shareExport'
import { serializeSession } from '../src/renderer/src/hooks/useSession'
import { usePersisted } from '../src/renderer/src/hooks/usePersisted'

describe('buildCsv', () => {
  it('merges frequencies across curves, leaves gaps empty and escapes names', () => {
    const csv = buildCsv([
      { name: 'A, "x"', points: [[20, 1], [100, 2.345]] },
      { name: 'B', points: [[100, 3], [1000, -1]] }
    ])
    expect(csv.split('\n')).toEqual(['frequency,"A, ""x""",B', '20,1.00,', '100,2.35,3.00', '1000,,-1.00'])
  })
  it('handles no curves', () => {
    expect(buildCsv([])).toBe('frequency')
  })
})

describe('share links', () => {
  const state = { v: 2, curves: [{ name: 'Moondrop Dawn Pro — 魔力 ☺', points: [[20, 1.5], [1000, 0]] }], eq: [], eqPreamp: -3 }
  it('round-trips unicode state', () => {
    const { link, kb } = encodeShare(state)
    expect(link.startsWith('iemunity://share#')).toBe(true)
    expect(kb).toBeGreaterThan(0)
    expect(decodeShare(link)).toEqual(state)
    expect(decodeShare(link.split('#')[1])).toEqual(state) // bare base64 also accepted
    expect(decodeShare(`  ${link}\n`)).toEqual(state)
  })
  it('is byte-compatible with links produced by older versions (UTF-8 → base64)', () => {
    const json = JSON.stringify(state)
    expect(utf8ToBase64(json)).toBe(Buffer.from(json, 'utf8').toString('base64'))
    const legacy = `iemunity://share#${btoa(unescape(encodeURIComponent(json)))}`
    expect(decodeShare(legacy)).toEqual(state)
    expect(base64ToUtf8(utf8ToBase64('plain'))).toBe('plain')
  })
  it('handles large payloads without blowing the call stack', () => {
    const big = { pts: Array.from({ length: 60000 }, (_, i) => [i, i / 7]) }
    expect(decodeShare(encodeShare(big).link)).toEqual(big)
  })
  it('rejects garbage with a friendly error', () => {
    expect(() => decodeShare('')).toThrow(/empty/)
    expect(() => decodeShare('iemunity://share#%%%')).toThrow(/not a valid IEMunity share link/)
    expect(() => decodeShare(`x#${btoa('not json')}`)).toThrow(/not a valid/)
    expect(() => decodeShare(`x#${btoa('123')}`)).toThrow(/not a valid/)
  })
})

describe('session serialisation', () => {
  const big = Array.from({ length: 1000 }, (_, i) => [20 + i, Math.sin(i)])
  const s = { curves: [{ id: 'c1', name: 'A', rig: '711', points: big, channels: { L: big, R: big }, color: '#fff' }], eqFilters: [], eqPreamp: 0, eqForCurve: '', selectedTarget: '', smoothing: 0.15, normFreq: 1000, normDb: 0 }
  it('downsamples large curves and drops channels in the fallback form', () => {
    const full = JSON.parse(serializeSession(s, true))
    expect(full.curves[0].points.length).toBeLessThanOrEqual(500)
    expect(full.curves[0].channels.L.length).toBeLessThanOrEqual(334)
    const lite = JSON.parse(serializeSession(s, false))
    expect(lite.curves[0].channels).toEqual({})
    expect(serializeSession(s, false).length).toBeLessThan(serializeSession(s, true).length)
  })
  it('exposes the persisted-state hook', () => { expect(typeof usePersisted).toBe('function') })
})
