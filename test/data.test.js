import { describe, it, expect } from 'vitest'
import { parseCSV, parseData } from '../src/renderer/src/data.js'
import { bandLevels, deviationByBand, suggestTags, ampPower, calcPreferenceScore } from '../src/renderer/src/Stats.jsx'

describe('measurement parsers', () => {
  it('parses simple freq,db CSV with a header', () => {
    const c = parseCSV('frequency,raw\n20,1.5\n100,2.5\n1000,0')
    expect(c).toHaveLength(1)
    expect(c[0].points).toEqual([[20, 1.5], [100, 2.5], [1000, 0]])
  })
  it('parses REW text export (comments, whitespace columns, phase dropped)', () => {
    const txt = '* Measurement data measured by REW\n* Freq(Hz), SPL(dB), Phase(degrees)\nFreq(Hz)\tSPL(dB)\tPhase(degrees)\n20.0\t70.1\t10.5\n100.0\t75.2\t20.1\n1000.0\t80\t-5\n'
    const c = parseCSV(txt)
    expect(c).toHaveLength(1)
    expect(c[0].name).toBe('Imported')
    expect(c[0].points).toEqual([[20, 70.1], [100, 75.2], [1000, 80]])
  })
  it('parses space separated data and decimal commas with semicolons', () => {
    expect(parseCSV('20 1.0\n1000 2.0\n').at(0).points).toHaveLength(2)
    const c = parseCSV('20;1,5\n1000;2,5\n')
    expect(c[0].points).toEqual([[20, 1.5], [1000, 2.5]])
  })
  it('multi-column CSV yields one curve per named column', () => {
    const c = parseCSV('freq,A,B\n20,1,2\n100,3,4\n')
    expect(c.map((x) => x.name)).toEqual(['A', 'B'])
    expect(c[1].points[1]).toEqual([100, 4])
  })
  it('JSON variants', () => {
    expect(parseData({ ext: 'json', content: JSON.stringify({ name: 'X', points: [[20, 1], [100, 2]] }) })[0].name).toBe('X')
    expect(parseData({ ext: 'json', content: JSON.stringify({ frequency: [20, 100], spl: [1, 2] }) })[0].points).toEqual([[20, 1], [100, 2]])
    expect(() => parseData({ ext: 'json', content: '{"nope":1}' })).toThrow()
  })
})

const grid = Array.from({ length: 200 }, (_, i) => 20 * Math.pow(1000, i / 199))
const mk = (fn) => grid.map((f) => [f, fn(f)])

describe('stats helpers', () => {
  it('deviation heatmap is zero for identical curves and offset-invariant', () => {
    const flat = mk(() => 0)
    expect(deviationByBand(flat, flat).every((d) => d === null || Math.abs(d) < 1e-9)).toBe(true)
    expect(deviationByBand(mk(() => 7), flat).every((d) => d === null || Math.abs(d) < 1e-9)).toBe(true)
  })
  it('deviation shows an excess in the right band', () => {
    const bump = mk((f) => (f > 2500 && f < 4000 ? 6 : 0))
    const dev = deviationByBand(bump, mk(() => 0))
    expect(Math.max(...dev.filter((d) => d !== null))).toBeGreaterThan(4)
  })
  it('band levels are relative to 1 kHz', () => {
    const b = bandLevels(mk((f) => (f < 250 ? 6 : 0)))
    expect(b.bass).toBeCloseTo(6, 0)
    expect(b.mids).toBeCloseTo(0, 0)
  })
  it('suggests sensible tags', () => {
    expect(suggestTags(mk((f) => (f < 250 ? 8 : 0)))).toContain('Bassy')
    expect(suggestTags(mk((f) => (f > 6000 ? 7 : 0)))).toContain('Bright')
    expect(suggestTags(mk((f) => (f < 250 ? 5 : f > 6000 ? 5 : -1)))).toContain('V-shape')
  })
  it('amp power: 110 dB SPL from 105 dB/mW needs ~3.16 mW', () => {
    expect(ampPower({ impedance: 32, sensitivity: 105, targetSpl: 110 }).mw).toBeCloseTo(3.16, 1)
  })
  it('RMS preference score is 100 for a perfect match and falls with error', () => {
    const flat = mk(() => 0)
    expect(calcPreferenceScore(flat, flat).score).toBe(100)
    expect(calcPreferenceScore(mk((f) => (f > 2000 ? 5 : 0)), flat).score).toBeLessThan(100)
  })
})
