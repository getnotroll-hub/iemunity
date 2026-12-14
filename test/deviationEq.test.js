import { describe, it, expect } from 'vitest'
import { pointsWithEq, deviationByBand } from '../src/renderer/src/Stats'

const flat = [[20, 0], [100, 0], [200, 0], [500, 0], [1000, 0], [10000, 0], [20000, 0]]
const bassy = [[20, 8], [100, 6], [200, 3], [500, 0], [1000, 0], [10000, 0], [20000, 0]]
const cut = { type: 'PK', freq: 100, gain: -6, q: 0.7, enabled: true }

describe('deviation by band follows the EQ', () => {
  it('uses the equalised curve when a filter is enabled', () => {
    const before = deviationByBand(bassy, flat)
    const after = deviationByBand(pointsWithEq({ points: bassy, eqFilters: [cut] }), flat)
    expect(Math.abs(after[2])).toBeLessThan(Math.abs(before[2])) // 100–160 Hz
  })
  it('keeps the measurement when there is no enabled filter', () => {
    for (const eqFilters of [undefined, [], [{ ...cut, enabled: false }]]) {
      expect(pointsWithEq({ points: bassy, eqFilters })).toBe(bassy)
    }
  })
  it('ignores a filter for the ear the curve is not showing', () => {
    const c = { points: bassy, eqFilters: [{ ...cut, ch: 'L' }], channelMode: 'R' }
    expect(deviationByBand(pointsWithEq(c), flat)).toEqual(deviationByBand(bassy, flat))
  })
})
