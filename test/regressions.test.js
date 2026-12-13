import { describe, it, expect } from 'vitest'
import { squigBookToModels, bookToModels, isMeasurementCacheFile } from '../src/main/parsers'
import { sanitizeFilters } from '../src/renderer/src/eqImport'
import { cleanCurves, cleanView } from '../src/renderer/src/data'
import { canVerifyPush, balanceLabel } from '../src/renderer/src/deviceStatus'
import { curveOffset } from '../src/renderer/src/Graph'
import { bandDifferences } from '../src/renderer/src/FeaturePanels'

describe('a malformed phone book does not take the database down', () => {
  it('skips broken squig.link entries and keeps the good ones', () => {
    const book = [null, { name: 'A', phones: [null, {}, 5, 'Good', { name: 'Two', file: [null, 'x'] }] }]
    expect(squigBookToModels(book).map((m) => m.name)).toEqual(['A Good', 'A Two'])
  })
  it('skips broken Crinacle entries and keeps the good ones', () => {
    const book = [{ name: 'A', phones: [null, {}, 'Good', { name: 'N', file: [null, 'f'] }] }]
    expect(bookToModels(book, '711').map((m) => m.name)).toEqual(['A Good', 'A N'])
  })
})

describe('clearing the measurement cache', () => {
  it('keeps phone books and the refreshed AutoEq index', () => {
    expect(isMeasurementCacheFile('book_squig_pw.json')).toBe(false)
    expect(isMeasurementCacheFile('autoeq_index.json')).toBe(false)
    expect(isMeasurementCacheFile('autoeq_Kazi_in-ear_x_csv.json')).toBe(true)
  })
})

describe('untrusted share links and saved state', () => {
  it('drops filters that would crash the app', () => {
    expect(sanitizeFilters('nope')).toEqual([])
    expect(sanitizeFilters([null, 5, {}, { type: 'PK', freq: '100', gain: '2', q: 'x' }])).toEqual([
      { type: 'PK', freq: 100, gain: 2, q: 1.41, enabled: true }
    ])
  })
  it('cleans curve points and filters, and drops unusable curves', () => {
    const out = cleanCurves([
      null,
      { name: 'bad', points: [['a', 'b'], [100, 1]] },
      { name: 'ok', points: [[1000, 1], null, [100, '2'], [-5, 0]], eqFilters: [null] }
    ])
    expect(out).toHaveLength(1)
    expect(out[0].points).toEqual([[100, 2], [1000, 1]])
    expect(out[0].eqFilters).toEqual([])
  })
})

describe('normalise off', () => {
  it('does not shift curves by the "to" level', () => {
    const pts = [[100, 3], [1000, 5]]
    expect(curveOffset(pts, { normalize: false, normFreq: 1000, normDb: 60 })).toBe(0)
    expect(curveOffset(pts, { normalize: true, normFreq: 1000, normDb: 60 })).toBe(55)
  })
})

describe('unit variance table', () => {
  it('reports A minus B, as its header says', () => {
    const a = [[20, 3], [40, 3], [1000, 0], [20000, 0]]
    const b = [[20, 0], [40, 0], [1000, 0], [20000, 0]]
    expect(bandDifferences(a, b)[0]).toEqual({ name: 'Sub-bass', diff: 3 })
  })
})

describe('dongle push verification', () => {
  it('is skipped when the dongle disconnects itself after saving, or there is nothing to read back', () => {
    expect(canVerifyPush('fiio', { disconnectOnSave: true }, 3)).toBe(false)
    expect(canVerifyPush('fiio', { disconnectOnSave: false }, 3)).toBe(true)
    expect(canVerifyPush('fiio', { disconnectOnSave: false }, 0)).toBe(false)
    expect(canVerifyPush('walkplay', { disconnectOnSave: false }, 0)).toBe(true)
    expect(canVerifyPush('ktmicro', { disconnectOnSave: true }, 3)).toBe(true)
    expect(canVerifyPush('fosi', {}, 3)).toBe(false)
  })
})

describe('balance label', () => {
  it('reads Center before anything was set, not R+0', () => {
    expect(balanceLabel(null)).toBe('Center')
    expect(balanceLabel(0)).toBe('Center')
    expect(balanceLabel(3)).toBe('L+3')
    expect(balanceLabel(-3)).toBe('R+3')
  })
})

describe('view settings from a state, workspace or session file', () => {
  it('keeps only usable values, so a bad file cannot crash the app', () => {
    expect(cleanView({ smoothing: 'x', normFreq: null, normDb: 3, xDomain: ['a', 1], yDomain: [-10, 10], targetAdj: { bass: 'x', tilt: 0.2 }, selectedTarget: 5 }))
      .toEqual({ normDb: 3, yDomain: [-10, 10], targetAdj: { tilt: 0.2, earGain: 0, bass: 0, treble: 0 } })
    expect(cleanView(null)).toEqual({})
    expect(cleanView({ xDomain: [500, 100] })).toEqual({})
  })
})
