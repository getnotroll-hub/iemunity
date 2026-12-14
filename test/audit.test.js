import { describe, it, expect } from 'vitest'
import { parseCSV, parseData, mergeChannels, sameCurve, uniqueCurveName, cleanCurves } from '../src/renderer/src/data'
import { parseEqText, autoEQ, filterChainDb } from '../src/renderer/src/dsp'
import { parseAnyEq } from '../src/renderer/src/eqImport'
import { buildCsv } from '../src/renderer/src/shareExport'
import { serializeSession } from '../src/renderer/src/hooks/useSession'
import { mayUseCrinacle, fixAutoeqRig, findAutoeqEntry } from '../src/main/parsers'

describe('audit: measurement import', () => {
  it('does not import the phase column of a REW export as a curve', () => {
    const rew = '* Measurement data measured by REW V5.20\n* Freq(Hz) SPL(dB) Phase(degrees)\n20.0 70.1 -12.5\n100.0 72.0 -3.0\n1000.0 75.0 8.0'
    const out = parseCSV(rew)
    expect(out).toHaveLength(1)
    expect(out[0].points).toEqual([[20, 70.1], [100, 72], [1000, 75]])
  })
  it('reads back every curve of its own CSV export, even on different frequency grids', () => {
    const curves = [{ name: 'A', points: [[20, 1], [100, 2], [1000, 3]] }, { name: 'B, rev 2', points: [[25, 4], [100, 5], [2000, 6]] }]
    const out = parseCSV(buildCsv(curves))
    expect(out.map((c) => c.name)).toEqual(['A', 'B, rev 2'])
    expect(out[0].points).toEqual(curves[0].points)
    expect(out[1].points).toEqual(curves[1].points)
  })
  it('accepts a JSON file saved with a byte-order mark', () => {
    const out = parseData({ content: '﻿{"name":"x","points":[[20,1],[1000,2]]}', ext: 'json' })
    expect(out[0].points).toHaveLength(2)
    expect(parseAnyEq('﻿{"filters":[{"type":"PK","freq":100,"gain":-2,"q":1}]}').filters).toHaveLength(1)
  })
})

describe('audit: EQ import', () => {
  it('keeps filters and pre-amp written with a plus sign', () => {
    const r = parseEqText('Preamp: +1.5 dB\nFilter 1: ON PK Fc 100 Hz Gain +3.0 dB Q 1.00')
    expect(r.preamp).toBe(1.5)
    expect(r.filters).toHaveLength(1)
    expect(r.filters[0].gain).toBe(3)
  })
})

describe('audit: AutoEQ and pre-amp', () => {
  const grid = Array.from({ length: 200 }, (_, i) => 20 * Math.pow(1000, i / 199))
  it('still corrects a difference larger than the gain limit allows in one filter', () => {
    const flat = grid.map((f) => [f, 0])
    const hole = grid.map((f) => [f, -14 * Math.exp(-Math.pow(Math.log(f / 150) / 0.7, 2))])
    const filters = autoEQ(hole, flat, { gainMax: 6 })
    expect(filters.length).toBeGreaterThan(0)
    for (const f of filters) expect(Math.abs(f.gain)).toBeLessThanOrEqual(6)
    expect(filterChainDb(filters, 150)).toBeGreaterThan(5)
  })
})

describe('audit: left and right channels', () => {
  it('averages by frequency, not by row number', () => {
    const L = [[20, 0], [100, 2], [1000, 4]]
    const R = [[20, 0], [50, 8], [100, 2], [1000, 4]]
    const m = mergeChannels({ L, R })
    expect(m.channelMode).toBe('avg')
    expect(m.points).toEqual(L)
  })
  it('keeps a single channel and names it', () => {
    expect(mergeChannels({ R: [[20, 1], [100, 2]] })).toEqual({ points: [[20, 1], [100, 2]], channelMode: 'R' })
    expect(mergeChannels({ AVG: [[20, 1]] }).channelMode).toBe('avg')
  })
})

describe('audit: the same IEM from two sources or rigs', () => {
  const onGraph = [{ name: 'Hexa', rig: '711', source: 'crinacle' }]
  it('is rejected only when rig and source are both the same', () => {
    expect(sameCurve(onGraph, { name: 'Hexa', rig: '711' })).toBe(true)
    expect(sameCurve(onGraph, { name: 'Hexa', rig: '711', source: 'kr0mka' })).toBe(false)
    expect(sameCurve(onGraph, { name: 'Hexa', rig: '5128' })).toBe(false)
    expect(sameCurve([{ name: 'Hexa (kr0mka)', dbName: 'Hexa', rig: '711', source: 'kr0mka' }], { name: 'Hexa', rig: '711', source: 'kr0mka' })).toBe(true)
  })
  it('gets its own name, because EQ is attached by name', () => {
    expect(uniqueCurveName(onGraph, { name: 'Other', rig: '711' })).toBe('Other')
    expect(uniqueCurveName(onGraph, { name: 'Hexa', rig: '711', source: 'kr0mka' })).toBe('Hexa (kr0mka)')
    expect(uniqueCurveName(onGraph, { name: 'Hexa', rig: '5128' })).toBe('Hexa (5128)')
    expect(uniqueCurveName([...onGraph, { name: 'Hexa (5128)' }], { name: 'Hexa', rig: '5128' })).toBe('Hexa (5128) 2')
  })
  it('separates same-named curves restored from an older session', () => {
    const pts = [[20, 0], [100, 0]]
    const out = cleanCurves([{ name: 'Hexa', rig: '711', points: pts }, { name: 'Hexa', rig: '5128', points: pts }])
    expect(out.map((c) => c.name)).toEqual(['Hexa', 'Hexa (5128)'])
    expect(out[1].dbName).toBe('Hexa')
  })
})

describe('audit: session', () => {
  it('remembers Normalize, the target adjustment and the database name', () => {
    const s = JSON.parse(serializeSession({ curves: [{ name: 'A (5128)', dbName: 'A', points: [[20, 0]] }], normalize: false, targetAdj: { bass: 3 }, eqFilters: [] }, false))
    expect(s.normalize).toBe(false)
    expect(s.targetAdj).toEqual({ bass: 3 })
    expect(s.curves[0].dbName).toBe('A')
  })
})

describe('audit: measurement sources', () => {
  it('only falls back to Crinacle for Crinacle entries', () => {
    expect(mayUseCrinacle(undefined)).toBe(true)
    expect(mayUseCrinacle('crinacle')).toBe(true)
    expect(mayUseCrinacle('aftersound')).toBe(false)
  })
})

describe('oratory1990 in-ear measurements', () => {
  const iem = { name: 'X', source: 'oratory1990', form: 'in-ear', rig: 'HMS II.3' }
  const overEar = { name: 'Y', source: 'oratory1990', form: 'over-ear', rig: 'HMS II.3' }
  it('are 711-class, while its over-ear ones stay as they are', () => {
    expect(fixAutoeqRig(iem).rig).toBe('711')
    expect(fixAutoeqRig(overEar)).toBe(overEar)
    expect(fixAutoeqRig({ ...iem, source: 'Innerfidelity' }).rig).toBe('HMS II.3')
  })
  it('can still be loaded by entries saved with the old rig label', () => {
    const list = [fixAutoeqRig(iem), overEar]
    expect(findAutoeqEntry(list, 'X', 'HMS II.3', 'oratory1990')).toBe(list[0])
    expect(findAutoeqEntry(list, 'X', '711', 'oratory1990')).toBe(list[0])
    expect(findAutoeqEntry(list, 'X', '5128', undefined)).toBeUndefined()
  })
})
