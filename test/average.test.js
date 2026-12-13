import { describe, it, expect } from 'vitest'
import { averageCurves } from '../src/renderer/src/average'

const curve = (name, rig, fn, from = 20, to = 20000) => {
  const points = []
  for (let f = from; f <= to * 1.0001; f *= 1.1) points.push([f, fn(f)])
  return { name, rig, points }
}
const at = (pts, f) => pts.reduce((best, p) => (Math.abs(Math.log(p[0] / f)) < Math.abs(Math.log(best[0] / f)) ? p : best))[1]

describe('average of measurements', () => {
  it('averages shapes after aligning at 1 kHz, keeping the mean level', () => {
    const a = curve('a', '711', (f) => (f < 200 ? 100 + 4 : 100))
    const b = curve('b', '711', (f) => (f < 200 ? 60 + 8 : 60))
    const r = averageCurves([a, b])
    expect(at(r.points, 1000)).toBeCloseTo(80, 5)
    expect(at(r.points, 50)).toBeCloseTo(86, 5)
    expect(r.rig).toBe('711')
  })
  it('only covers the frequencies every curve has', () => {
    const r = averageCurves([curve('a', '711', () => 0, 20, 10000), curve('b', '711', () => 0, 100, 20000)])
    expect(r.points[0][0]).toBeGreaterThanOrEqual(100)
    expect(r.points.at(-1)[0]).toBeLessThanOrEqual(10000)
  })
  it('refuses to mix rigs, but lets imported curves join either', () => {
    expect(averageCurves([curve('a', '711', () => 0), curve('b', '5128', () => 0)]).error).toMatch(/different rigs/)
    expect(averageCurves([curve('a', 'Bruel & Kjaer 4620', () => 0), curve('b', 'custom', () => 0)]).rig).toBe('Bruel & Kjaer 4620')
  })
  it('needs two curves that overlap', () => {
    expect(averageCurves([curve('a', '711', () => 0)]).error).toMatch(/at least two/)
    expect(averageCurves([curve('a', '711', () => 0, 20, 100), curve('b', '711', () => 0, 5000, 20000)]).error).toMatch(/overlap/)
  })
})
