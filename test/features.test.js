import { describe, it, expect } from 'vitest'
import { parseEqText, filterChainDb, graphicEqToText, eqToEqualizerApo, rigOffsetDb, buildRigCompensation, calcPreamp } from '../src/renderer/src/dsp'
import { detectEqFormat, parseGraphicEq, fitGraphicToFilters, parseAnyEq } from '../src/renderer/src/eqImport'
import { compareEq, describeSync, logGrid } from '../src/renderer/src/eqCompare'
import { normalizeProfile, normalizeProfiles, matchProfile, cleanOutputLabel, cycleProfile } from '../src/renderer/src/profiles'
import { describeDeviation } from '../src/renderer/src/Stats.jsx'
import { sameEntry } from '../src/renderer/src/FeaturePanels.jsx'

const PK = (freq, gain, q = 1.41) => ({ type: 'PK', freq, gain, q, enabled: true })

describe('parseEqText — Equalizer APO config.txt', () => {
  it('reads "Filter: ON PK …" lines that have no number', () => {
    const txt = 'Preamp: -3.5 dB\nFilter: ON PK Fc 100 Hz Gain 3 dB Q 1.41\nFilter: ON HSC Fc 8000 Hz Gain -2 dB Q 0.7\n'
    const { filters, preamp } = parseEqText(txt)
    expect(preamp).toBe(-3.5)
    expect(filters).toHaveLength(2)
    expect(filters[1]).toMatchObject({ type: 'HSQ', freq: 8000, gain: -2, q: 0.7 })
  })
  it('still reads numbered AutoEq lines and keeps OFF filters disabled', () => {
    const { filters } = parseEqText('Filter 1: ON PK Fc 60 Hz Gain 2.5 dB Q 1\nFilter 2: OFF PK Fc 1000 Hz Gain 1 dB Q 2')
    expect(filters.map((f) => f.enabled)).toEqual([true, false])
  })
  it('converts bandwidth in octaves to Q and gives shelves a 0.707 default', () => {
    const { filters } = parseEqText('Filter: ON PK Fc 1000 Hz Gain 3 dB BW Oct 1\nFilter: ON LSC Fc 100 Hz Gain 3 dB')
    expect(filters[0].q).toBeCloseTo(1.414, 2) // sqrt(2)/(2-1)
    expect(filters[1].q).toBeCloseTo(0.707, 3)
  })
  it('does not mistake the Q inside LPQ for a Q value', () => {
    const { filters } = parseEqText('Filter: ON LPQ Fc 15000 Hz Q 0.9')
    expect(filters[0]).toMatchObject({ type: 'LP', freq: 15000, q: 0.9 })
  })
})

describe('eqImport', () => {
  it('detects formats', () => {
    expect(detectEqFormat('GraphicEQ: 20 0; 40 1')).toBe('graphiceq')
    expect(detectEqFormat('Filter: ON PK Fc 1 Hz')).toBe('parametric')
    expect(detectEqFormat('{"filters":[]}')).toBe('json')
    expect(detectEqFormat('hello')).toBe('unknown')
  })
  it('parses a GraphicEQ line and ignores junk', () => {
    expect(parseGraphicEq('GraphicEQ: 20 -1.5; 25 0; bad; 1000 3')).toEqual([[20, -1.5], [25, 0], [1000, 3]])
  })
  it('fits its own GraphicEQ export back to parametric filters with a small error', () => {
    const src = [PK(80, 4, 0.9), PK(3000, -3, 2), { type: 'HSQ', freq: 9000, gain: 3, q: 0.7, enabled: true }]
    const text = graphicEqToText(src, 0)
    const out = parseAnyEq(text)
    expect(out.format).toBe('graphiceq')
    expect(out.filters.length).toBeGreaterThan(0)
    // compare shapes normalised at 1 kHz
    const ref = filterChainDb(src, 1000)
    let worst = 0
    for (const f of [60, 100, 250, 800, 2000, 3000, 5000, 9000, 14000]) {
      worst = Math.max(worst, Math.abs(filterChainDb(out.filters, f) - (filterChainDb(src, f) - ref)))
    }
    expect(worst).toBeLessThan(2.5)
  })
  it('returns an empty fit for a flat GraphicEQ instead of inventing filters', () => {
    const flat = `GraphicEQ: ${Array.from({ length: 30 }, (_, i) => `${20 * (i + 1)} 0`).join('; ')}`
    expect(parseAnyEq(flat).filters).toHaveLength(0)
  })
  it('reads IEMunity JSON and rejects unusable input with a clear message', () => {
    const r = parseAnyEq('{"preamp":-2,"filters":[{"type":"PK","freq":1000,"gain":2,"q":1}]}')
    expect(r.preamp).toBe(-2)
    expect(r.filters[0].type).toBe('PK')
    expect(() => parseAnyEq('{"filters":[{"type":"???","freq":0}]}')).toThrow(/no usable filters/i)
    expect(() => parseAnyEq('nothing here')).toThrow(/Unrecognised/)
    expect(() => parseAnyEq('Filter: ON PK')).toThrow()
  })
  it('fitGraphicToFilters tolerates short input', () => {
    expect(fitGraphicToFilters([[20, 0]]).filters).toEqual([])
  })
})

describe('compareEq', () => {
  it('reports identical EQs as in sync', () => {
    const a = { filters: [PK(100, 3)], preamp: -3 }
    const c = compareEq(a, { filters: [PK(100, 3)], preamp: -3 })
    expect(c.inSync).toBe(true)
    expect(c.maxDiff).toBe(0)
    expect(describeSync(c)).toMatch(/In sync/)
  })
  it('tolerates device rounding but flags real differences', () => {
    const a = { filters: [PK(100, 3.04, 1.414)], preamp: -3 }
    expect(compareEq(a, { filters: [PK(100, 3, 1.41)], preamp: -3 }).inSync).toBe(true)
    const diff = compareEq(a, { filters: [PK(100, 6)], preamp: -3 })
    expect(diff.inSync).toBe(false)
    expect(diff.maxDiff).toBeGreaterThan(2.5)
    expect(describeSync(diff, 5)).toMatch(/Differs/)
  })
  it('detects same sound with a different filter order', () => {
    const a = { filters: [PK(100, 3), PK(1000, -2)], preamp: 0 }
    const b = { filters: [PK(1000, -2), PK(100, 3)], preamp: 0 }
    const c = compareEq(a, b)
    expect(c.sameResponse).toBe(true)
    expect(c.inSync).toBe(false)
  })
  it('ignores disabled filters and has a log grid within 20 Hz–20 kHz', () => {
    const c = compareEq({ filters: [PK(100, 3)], preamp: 0 }, { filters: [PK(100, 3), { ...PK(500, 9), enabled: false }], preamp: 0 })
    expect(c.inSync).toBe(true)
    const g = logGrid(10)
    expect(g[0]).toBeCloseTo(20)
    expect(g[9]).toBeCloseTo(20000)
  })
})

describe('profiles', () => {
  const mk = (name, match) => normalizeProfile({ name, match, filters: [PK(100, 2)], preamp: -2 })
  it('normalises, trims and rejects nameless or duplicate profiles', () => {
    expect(normalizeProfile({ name: '  ' })).toBeNull()
    expect(normalizeProfile(null)).toBeNull()
    const p = normalizeProfile({ name: ' Work ', filters: [{ freq: 'x' }, PK(50, 1)], preamp: 'nan' })
    expect(p.name).toBe('Work')
    expect(p.filters).toHaveLength(1)
    expect(p.preamp).toBe(0)
    const a = mk('A', 'dawn')
    expect(normalizeProfiles([a, a, 5, null])).toHaveLength(1)
  })
  it('strips Chromium default-device prefixes', () => {
    expect(cleanOutputLabel('Default - Speakers (Realtek)')).toBe('Speakers (Realtek)')
    expect(cleanOutputLabel('Communications - Headset')).toBe('Headset')
  })
  it('matches case-insensitively and prefers the longest pattern', () => {
    const profiles = [mk('A', 'dawn'), mk('B', 'dawn pro'), mk('C', '')]
    expect(matchProfile(profiles, { output: 'Default - Speakers (Moondrop DAWN PRO)', devices: [] }).name).toBe('B')
    expect(matchProfile(profiles, { output: '', devices: ['Moondrop Dawn'] }).name).toBe('A')
    expect(matchProfile(profiles, { output: 'Realtek', devices: [] })).toBeNull()
    expect(matchProfile([mk('C', '')], { output: 'anything', devices: [] })).toBeNull()
  })
  it('cycles forwards and backwards with wrap-around', () => {
    const ps = [mk('A', 'a'), mk('B', 'b'), mk('C', 'c')]
    expect(cycleProfile(ps, ps[2].id, 1).name).toBe('A')
    expect(cycleProfile(ps, ps[0].id, -1).name).toBe('C')
    expect(cycleProfile(ps, null, 1).name).toBe('A')
    expect(cycleProfile(ps, null, -1).name).toBe('C')
    expect(cycleProfile([], null, 1)).toBeNull()
  })
})

describe('rig compensation', () => {
  it('builds a table from two measurements and uses it instead of the rough estimate', () => {
    const grid = Array.from({ length: 200 }, (_, i) => 20 * Math.pow(1000, i / 199))
    const p711 = grid.map((f) => [f, 0])
    const p5128 = grid.map((f) => [f, f > 6000 && f < 12000 ? 5 : 0])
    const table = buildRigCompensation(p5128, p711)
    expect(table.length).toBe(28)
    // aligned at 500 Hz and shows the 8 kHz hump
    const at = (f) => table.reduce((b, p) => (Math.abs(p[0] - f) < Math.abs(b[0] - f) ? p : b))[1]
    expect(Math.abs(at(500))).toBeLessThan(0.3)
    expect(at(8000)).toBeGreaterThan(3.5)
    const custom = { points: table }
    expect(rigOffsetDb('5128', '711', 8000, custom)).toBeLessThan(-3.5) // 5128→711 subtracts
    expect(rigOffsetDb('711', '5128', 8000, custom)).toBeGreaterThan(3.5)
    expect(rigOffsetDb('5128', '5128', 8000, custom)).toBe(0)
    // built-in estimate untouched when no custom table
    expect(rigOffsetDb('5128', '711', 8000)).toBe(-4)
  })
  it('refuses to build from unusable input', () => {
    expect(buildRigCompensation(null, [[1, 1], [2, 2]])).toBeNull()
    expect(buildRigCompensation([[100, 0], [150, 0]], [[100, 0], [150, 0]])).toBeNull()
  })
})

describe('describeDeviation', () => {
  it('summarises where a curve departs from target in plain words', () => {
    const dev = [4, 4, 4, 4, 0, 0, 0, 0, 0, 0, -3, -3]
    const s = describeDeviation(dev)
    expect(s.label).toBe('Noticeably different')
    expect(s.notes[0]).toMatch(/^Bass \+4\.0 dB \(extra bass\)/)
    expect(s.notes.join(' ')).toMatch(/Treble −3\.0 dB \(dark/)
  })
  it('labels a near-perfect curve and handles missing bands', () => {
    expect(describeDeviation([0.2, null, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, null]).label).toBe('Very close to target')
    expect(describeDeviation([null, null, null])).toBeNull()
    expect(describeDeviation(null)).toBeNull()
  })
})

describe('collection / favorites matching used by "Rank vs target"', () => {
  it('treats a Crinacle curve added from the graph (source "crinacle") as the same model as the database entry (no source)', () => {
    expect(sameEntry({ name: 'Dawn', rig: '711', source: 'crinacle' }, { name: 'Dawn', rig: '711' })).toBe(true)
    expect(sameEntry({ name: 'Dawn', rig: '711', source: 'Super Review' }, { name: 'Dawn', rig: '711' })).toBe(false)
    expect(sameEntry({ name: 'Dawn', rig: '711', source: 'oratory1990' }, { name: 'Dawn', rig: '711', source: 'oratory1990' })).toBe(true)
    expect(sameEntry({ name: 'Dawn', rig: '5128' }, { name: 'Dawn', rig: '711' })).toBe(false)
  })
})

describe('round trips through the exporters', () => {
  it('APO export is read back by the importer', () => {
    const f = [PK(120, 3.5, 0.9), { type: 'LSQ', freq: 90, gain: 2, q: 0.7, enabled: true }]
    const r = parseAnyEq(eqToEqualizerApo(f, -4))
    expect(r.preamp).toBe(-4)
    expect(r.filters.map((x) => x.type)).toEqual(['PK', 'LSQ'])
    expect(calcPreamp(r.filters)).toBeLessThanOrEqual(0)
  })
})
