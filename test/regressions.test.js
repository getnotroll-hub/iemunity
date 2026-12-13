import { describe, it, expect } from 'vitest'
import { squigBookToModels, bookToModels, isMeasurementCacheFile } from '../src/main/parsers'
import { sanitizeFilters } from '../src/renderer/src/eqImport'
import { cleanCurves } from '../src/renderer/src/data'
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
