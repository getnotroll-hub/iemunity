import { describe, it, expect } from 'vitest'
import { harmanPprInEar, harmanPprOverEar, inEarPpr } from '../src/renderer/src/dsp'

// Nilai rujukan dikira oleh pelaksanaan berasingan (Python) bagi formula AutoEq frequency_response.py
const curve = [[20, 8], [100, 4], [500, 1], [1000, 0], [3000, 9], [10000, -4], [20000, -10]]
const target = [[20, 6], [100, 3], [500, 0], [1000, 1], [3000, 8], [10000, 0], [20000, -6]]
const flat = [[20, 0], [20000, 0]]
const NAME = 'Harman in-ear 2019'

describe('Harman preference scores match AutoEq', () => {
  it('in-ear', () => {
    const r = harmanPprInEar(curve, target)
    expect(r.score).toBeCloseTo(81.32452284423783, 6)
    expect(r.sd).toBeCloseTo(1.3374863701658029, 6)
    expect(r.slope).toBeCloseTo(-0.6067075681069323, 6)
    expect(r.me).toBeCloseTo(0.939038381726078, 6)
  })
  it('over-ear', () => {
    expect(harmanPprOverEar(curve, target).score).toBeCloseTo(87.80233132753568, 6)
  })
  it('in-ear ignores a constant level offset', () => {
    const shifted = curve.map(([f, v]) => [f, v + 90])
    expect(harmanPprInEar(shifted, target).score).toBeCloseTo(81.32452284423783, 6)
  })
})

describe('when an IEM score is shown', () => {
  it('is a rounded number for a 711 curve against Harman in-ear 2019', () => {
    expect(inEarPpr(curve, '711', NAME, target)).toBe(81)
  })
  it('is also shown against Harman in-ear 2017-2', () => {
    expect(inEarPpr(curve, '711', 'Harman in-ear 2017-2', target)).toBe(81)
  })
  it('is hidden for other rigs and for unknown rigs', () => {
    for (const rig of ['5128', 'Bruel & Kjaer 4620', 'GRAS 43AG-7', 'custom', 'sim', '', undefined]) {
      expect(inEarPpr(curve, rig, NAME, target)).toBeNull()
    }
  })
  it('is hidden for other targets, including a custom target with the same name', () => {
    for (const name of ['Harman in-ear 2019 without bass', 'AutoEq in-ear', 'oratory1990 in-ear', `custom:${NAME}`, '']) {
      expect(inEarPpr(curve, '711', name, target)).toBeNull()
    }
  })
  it('is hidden when the curve or target does not cover 20 Hz–10 kHz', () => {
    expect(inEarPpr([[100, 0], [20000, 0]], '711', NAME, target)).toBeNull()
    expect(inEarPpr([[20, 0], [8000, 0]], '711', NAME, target)).toBeNull()
    expect(inEarPpr(curve, '711', NAME, [[200, 0], [20000, 0]])).toBeNull()
    expect(inEarPpr(curve, '711', NAME, undefined)).toBeNull()
  })
  it('stays within 0..100', () => {
    const awful = [[20, 40], [100, -40], [1000, 40], [3000, -40], [20000, 40]]
    expect(inEarPpr(awful, '711', NAME, flat)).toBe(0)
    expect(inEarPpr(flat, '711', NAME, flat)).toBe(100)
  })
})
