import { describe, it, expect } from 'vitest'
import { cardModel, cardFileName } from '../src/renderer/src/eqCard'

const flat = [[20, 0], [100, 0], [1000, 0], [10000, 0], [20000, 0]]
const bassy = [[20, 8], [100, 6], [1000, 0], [10000, 0], [20000, 0]]
const base = {
  curveName: 'Tangzu Wan\'er',
  filters: [
    { type: 'PK', freq: 1999.6, gain: -3, q: 1.41, enabled: true },
    { type: 'PK', freq: 500, gain: 2, q: 1, enabled: false },
    { type: 'HP', freq: 20, gain: 0, q: 0.707 }
  ],
  preamp: -2.5,
  targetName: 'Harman in-ear 2019',
  curvePoints: bassy,
  targetPoints: flat
}

describe('EQ card model', () => {
  it('lists only enabled filters, rounded, with no gain for pass/notch types', () => {
    const m = cardModel(base)
    expect(m.rows).toEqual([
      { type: 'PK', freq: '2000 Hz', gain: '-3.0 dB', q: '1.41' },
      { type: 'HP', freq: '20 Hz', gain: '—', q: '0.71' }
    ])
    expect(m.title).toBe('Tangzu Wan\'er')
    expect(m.subtitle).toBe('EQ toward Harman in-ear 2019')
    expect(m.preamp).toBe('-2.5 dB')
  })
  it('scores the fit before and after the EQ', () => {
    const m = cardModel({ ...base, filters: [{ type: 'LSQ', freq: 150, gain: -7, q: 0.7 }] })
    expect(m.fit.after).toBeGreaterThan(m.fit.before)
  })
  it('has no fit score without a target', () => {
    const m = cardModel({ ...base, targetName: '', targetPoints: null })
    expect(m.fit).toBe(null)
    expect(m.subtitle).toBe('Parametric EQ')
  })
  it('refuses to build a card without any enabled filter', () => {
    expect(cardModel({ ...base, filters: [] })).toBe(null)
    expect(cardModel({ ...base, filters: [{ type: 'PK', freq: 100, gain: 1, q: 1, enabled: false }] })).toBe(null)
  })
  it('falls back to a generic title and makes a safe file name', () => {
    expect(cardModel({ ...base, curveName: '' }).title).toBe('Custom EQ')
    expect(cardFileName('Moondrop: Aria/2 ')).toBe('iemunity-eq-Moondrop-Aria-2.png')
    expect(cardFileName('  ///  ')).toBe('iemunity-eq.png')
  })
})

describe('EQ card IEM preference rating', () => {
  const card = { ...base, rig: '711', targetKey: 'Harman in-ear 2019', baseTargetPoints: flat }
  it('gives the rating before and after the EQ for a 711 curve', () => {
    const m = cardModel({ ...card, filters: [{ type: 'PK', freq: 60, gain: -6, q: 0.5, enabled: true }] })
    expect(m.ppr.after).toBeGreaterThan(m.ppr.before)
  })
  it('has no rating for another rig or another target', () => {
    expect(cardModel({ ...card, rig: '5128' }).ppr).toBeNull()
    expect(cardModel({ ...card, targetKey: 'AutoEq in-ear' }).ppr).toBeNull()
    expect(cardModel(base).ppr).toBeNull()
  })
  it('ignores Target adj: the rating uses the unadjusted target', () => {
    const adjusted = [[20, 6], [100, 4], [1000, 0], [10000, 0], [20000, 0]]
    expect(cardModel({ ...card, targetPoints: adjusted }).ppr).toEqual(cardModel(card).ppr)
  })
})
