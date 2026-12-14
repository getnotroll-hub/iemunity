import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { rigClassOfTarget } from '../src/renderer/src/dsp'

const dir = 'data/targets'
const names = fs.readdirSync(dir).filter((f) => f.endsWith('.csv')).map((f) => f.slice(0, -4))

// Kelas rig setiap target terbina — nama ialah satu-satunya petunjuk yang app ada
const EXPECTED = {
  'AutoEq in-ear': '711',
  'Diffuse field 5128': '5128',
  'Diffuse field 5128 -1dB per octave': '5128',
  'Diffuse field GRAS KEMAR': 'over-ear',
  'Diffuse field ISO 11904-1': '711',
  'Harman in-ear 2017-2': '711',
  'Harman in-ear 2019': '711',
  'Harman in-ear 2019 without bass': '711',
  'Harman over-ear 2013': 'over-ear',
  'Harman over-ear 2015': 'over-ear',
  'Harman over-ear 2018': 'over-ear',
  'JM-1 with Harman filters': '5128',
  'JM-1 with Harman treble filter': '5128',
  'LMG 5128 0.6': '5128',
  'oratory1990 in-ear': '711'
}

describe('bundled targets', () => {
  it('each one has a known rig class', () => {
    expect(Object.fromEntries(names.map((n) => [n, rigClassOfTarget(n)]))).toEqual(EXPECTED)
  })
  it('each one is usable data from 20 Hz to at least 19 kHz', () => {
    for (const n of names) {
      const pts = fs.readFileSync(`${dir}/${n}.csv`, 'utf-8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(',').map(Number))
      expect(pts.every(([f, v]) => Number.isFinite(f) && Number.isFinite(v)), n).toBe(true)
      expect(pts[0][0], n).toBeLessThanOrEqual(20)
      expect(pts[pts.length - 1][0], n).toBeGreaterThanOrEqual(19000)
    }
  })
})
