import { describe, it, expect } from 'vitest'
import { DEFAULT_KEY, DEFAULT_SETTINGS, type KeyParams, type KeyProfile } from '../../src/shared/types'
import { lightingInUse, lightingPatch, orderKey, sameKey } from '../../src/shared/lighting'
import { mergeSettings, type StoredSettings } from '../../src/main/store/settings'

const day: KeyProfile = { id: 'day', name: 'daylight', key: { ...DEFAULT_KEY, similarity: 0.46, stage: { left: 0.1, right: 0.05, top: 0, bottom: 0 } } }
const evening: KeyProfile = { id: 'evening', name: 'evening event', key: { ...DEFAULT_KEY, similarity: 0.34, spill: 0.4 } }
const booth = (key: KeyParams): StoredSettings => ({ ...DEFAULT_SETTINGS, key, keyProfiles: [day, evening] })
/** what the booth has after staff pick a lighting setup in the booth check, written to disk and read back */
const pick = (now: StoredSettings, setup: KeyProfile): StoredSettings => JSON.parse(JSON.stringify(mergeSettings(now, lightingPatch(setup))))

describe('lighting setups in the booth check', () => {
  it('two setups with the same values are the same, whatever order they were written in', () => {
    const a: KeyParams = { ...DEFAULT_KEY, stage: { left: 0.1, right: 0, top: 0, bottom: 0.2 } }
    const b = { stage: { bottom: 0.2, top: 0, right: 0, left: 0.1 }, mode: a.mode, edgeShrink: a.edgeShrink, spill: a.spill, smoothness: a.smoothness, similarity: a.similarity, keyColor: [...a.keyColor] } as KeyParams
    expect(sameKey(a, b)).toBe(true)
    expect(sameKey(a, DEFAULT_KEY)).toBe(false)
    expect(sameKey(undefined, a)).toBe(false)
  })
  it('a part of the picture that trims nothing counts as none', () => {
    expect('stage' in orderKey({ ...DEFAULT_KEY, stage: { left: 0, right: 0, top: 0, bottom: 0 } })).toBe(false)
    expect(sameKey({ ...DEFAULT_KEY, stage: { left: 0, right: 0, top: 0, bottom: 0 } }, DEFAULT_KEY)).toBe(true)
  })
  it('the picker shows the setup in use, and “as it is now” when the values match none', () => {
    expect(lightingInUse(day.key, [day, evening])).toBe('day')
    expect(lightingInUse({ ...evening.key }, [day, evening])).toBe('evening')
    expect(lightingInUse({ ...evening.key, spill: 0.41 }, [day, evening])).toBe('')
    expect(lightingInUse(DEFAULT_KEY, undefined)).toBe('')
    expect(lightingInUse(undefined, [day])).toBe('')
  })
  it('switching to a setup without a fixed part of the picture takes the old one away', () => {
    const after = pick(booth(day.key), evening)
    expect(after.key.stage).toBeUndefined()
    expect(after.key.similarity).toBe(0.34)
    expect(lightingInUse(after.key, after.keyProfiles)).toBe('evening')
  })
  it('switching back brings the fixed part of the picture back', () => {
    const after = pick(pick(booth(day.key), evening), day)
    expect(after.key.stage).toEqual({ left: 0.1, right: 0.05, top: 0, bottom: 0 })
    expect(lightingInUse(after.key, after.keyProfiles)).toBe('day')
  })
  it('saving only the values, as the picker used to, would have kept the old part of the picture', () => {
    // the reason lightingPatch exists: `key` is merged field by field
    const old = JSON.parse(JSON.stringify(mergeSettings(booth(day.key), { key: evening.key }))) as StoredSettings
    expect(old.key.stage).toEqual(day.key.stage)
    expect(lightingInUse(old.key, old.keyProfiles)).toBe('')
  })
  it('nothing else on the booth changes when the lighting is switched', () => {
    const before = booth(day.key), after = pick(before, evening)
    const { key: _a, ...restBefore } = JSON.parse(JSON.stringify(before)); const { key: _b, ...restAfter } = after
    expect(restAfter).toEqual(restBefore)
  })
})
