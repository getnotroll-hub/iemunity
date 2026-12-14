import { describe, it, expect } from 'vitest'
import { curveScores } from '../src/renderer/src/Stats'

const flat = [[20, 0], [100, 0], [1000, 0], [10000, 0], [20000, 0]]
const bassy = [[20, 8], [100, 6], [1000, 0], [10000, 0], [20000, 0]]
const cut = { type: 'PK', freq: 60, gain: -6, q: 0.5, enabled: true }
const NAME = 'Harman in-ear 2019'
const curve = { name: 'x', rig: '711', points: bassy, eqFilters: [cut] }

describe('score panel values', () => {
  it('gives fit score and rating before and after the EQ', () => {
    const r = curveScores(curve, NAME, flat)
    expect(r.after.score).toBeGreaterThan(r.before.score)
    expect(r.ppr.after).toBeGreaterThan(r.ppr.before)
  })
  it('has no "after" without an enabled filter', () => {
    for (const eqFilters of [undefined, [], [{ ...cut, enabled: false }]]) {
      const r = curveScores({ ...curve, eqFilters }, NAME, flat)
      expect(r.after).toBeNull()
      expect(r.ppr.after).toBeNull()
    }
  })
  it('follows the ear the curve shows for left/right filters', () => {
    const left = { ...curve, eqFilters: [{ ...cut, ch: 'L' }] }
    const onRight = curveScores({ ...left, channelMode: 'R' }, NAME, flat)
    const onLeft = curveScores({ ...left, channelMode: 'L' }, NAME, flat)
    expect(onRight.after.score).toBe(onRight.before.score)
    expect(onLeft.after.score).toBeGreaterThan(onLeft.before.score)
  })
  it('has no rating where none applies, and nothing without a target', () => {
    expect(curveScores({ ...curve, rig: '5128' }, NAME, flat).ppr).toBeNull()
    expect(curveScores(curve, NAME, undefined)).toBeNull()
  })
})
