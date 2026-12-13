import { describe, it, expect } from 'vitest'
import { guideSteps } from '../src/renderer/src/components/GettingStarted'

describe('getting started guide', () => {
  it('ticks off a step once it has happened', () => {
    expect(guideSteps([], []).map((s) => s.done)).toEqual([false, false, false])
    expect(guideSteps([{ name: 'a' }], []).map((s) => s.done)).toEqual([true, false, false])
    expect(guideSteps([{ name: 'a' }], [{ enabled: true }]).map((s) => s.done)).toEqual([true, true, false])
    expect(guideSteps([{ name: 'a' }], [{ enabled: false }]).map((s) => s.done)).toEqual([true, false, false])
  })
})
