import { describe, it, expect } from 'vitest'
import { emailNote, flowReducer, initialFlow, photoPromise, printProgress, type FlowAction, type FlowState } from '../../src/renderer/kiosk/flow'

const run = (s: FlowState, ...a: FlowAction[]) => a.reduce(flowReducer, s)

describe('kiosk flow', () => {
  it('walks the happy path for a 1-up sheet', () => {
    const s = run(initialFlow(1, 2),
      { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'continue' },
      { type: 'pickScene', id: 'dino' }, { type: 'toPreview' }, { type: 'setCopies', copies: 2 },
      { type: 'print' }, { type: 'printOk' })
    expect(s.screen).toBe('thanks')
    expect(s.copies).toBe(2)
    expect(s.sceneId).toBe('dino')
  })
  it('collects several shots for multi-up layouts', () => {
    let s = run(initialFlow(3), { type: 'touch' }, { type: 'consent' }, { type: 'captured' })
    expect(s.screen).toBe('review')
    s = run(s, { type: 'continue' })
    expect(s.screen).toBe('pose')
    s = run(s, { type: 'captured' }, { type: 'continue' }, { type: 'captured' }, { type: 'continue' })
    expect(s.screen).toBe('scenes')
    expect(s.shots).toBe(3)
  })
  it('retake drops the latest shot', () => {
    const s = run(initialFlow(2), { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'retake' })
    expect(s.screen).toBe('pose')
    expect(s.shots).toBe(0)
  })
  it('cannot preview without a scene, and copies are limited', () => {
    let s = run(initialFlow(1, 2), { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'continue' })
    expect(run(s, { type: 'toPreview' }).screen).toBe('scenes')
    s = run(s, { type: 'pickScene', id: 'a' }, { type: 'toPreview' }, { type: 'setCopies', copies: 9 })
    expect(s.copies).toBe(2)
    expect(run(s, { type: 'setCopies', copies: 0 }).copies).toBe(1)
  })
  it('print failure keeps the session and can retry or recover', () => {
    let s = run(initialFlow(1), { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'continue' },
      { type: 'pickScene', id: 'a' }, { type: 'toPreview' }, { type: 'print' }, { type: 'printFail', error: 'offline' })
    expect(s.screen).toBe('printing')
    expect(s.printError).toBe('offline')
    expect(s.sceneId).toBe('a')
    s = run(s, { type: 'print' })
    expect(s.printError).toBeUndefined()
    expect(s.screen).toBe('printing')
  })
  it('idle timeout resets, but not during an active print', () => {
    let s = run(initialFlow(1), { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'timeout' })
    expect(s.screen).toBe('idle')
    expect(s.shots).toBe(0)
    expect(s.epoch).toBe(1)
    s = run(initialFlow(1), { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'continue' },
      { type: 'pickScene', id: 'a' }, { type: 'toPreview' }, { type: 'print' }, { type: 'timeout' })
    expect(s.screen).toBe('printing')
  })
  it('back navigation', () => {
    let s = run(initialFlow(1), { type: 'touch' }, { type: 'back' })
    expect(s.screen).toBe('idle')
    s = run(initialFlow(1), { type: 'touch' }, { type: 'consent' }, { type: 'back' })
    expect(s.screen).toBe('welcome')
  })
  it('ignores out-of-order actions', () => {
    expect(run(initialFlow(1), { type: 'captured' }).screen).toBe('idle')
    expect(run(initialFlow(1), { type: 'print' }).screen).toBe('idle')
  })
  it('configure clamps copies', () => {
    const s = run(initialFlow(1, 3), { type: 'touch' }, { type: 'configure', maxCopies: 1 })
    expect(s.maxCopies).toBe(1)
  })
  describe('share step', () => {
    const toPrinting = (shareEnabled: boolean) => run(initialFlow(1, 2), { type: 'configure', shareEnabled },
      { type: 'touch' }, { type: 'consent' }, { type: 'captured' }, { type: 'continue' },
      { type: 'pickScene', id: 'a' }, { type: 'toPreview' }, { type: 'print' })
    it('printOk goes to share when enabled, thanks otherwise', () => {
      expect(run(toPrinting(true), { type: 'printOk' }).screen).toBe('share')
      expect(run(toPrinting(false), { type: 'printOk' }).screen).toBe('thanks')
    })
    it('share -> thanks on done or skip, ignored elsewhere', () => {
      const s = run(toPrinting(true), { type: 'printOk' })
      expect(run(s, { type: 'done' }).screen).toBe('thanks')
      expect(run(s, { type: 'skip' }).screen).toBe('thanks')
      expect(run(toPrinting(true), { type: 'done' }).screen).toBe('printing')
    })
    it('timeout on share wipes to idle and keeps shareEnabled', () => {
      const s = run(toPrinting(true), { type: 'printOk' }, { type: 'timeout' })
      expect(s.screen).toBe('idle')
      expect(s.shareEnabled).toBe(true)
      expect(s.sceneId).toBeUndefined()
      expect(s.epoch).toBe(1)
    })
    it('print failure never reaches share', () => {
      expect(run(toPrinting(true), { type: 'printFail', error: 'x' }).screen).toBe('printing')
    })
  })
})

describe('what a guest reads while their photo prints', () => {
  it('follows what the print queue really reports, step by step', () => {
    expect(printProgress('sending', 1)).toMatchObject({ step: 1, title: 'sending your photo to the printer' })
    expect(printProgress('queued', 1)).toMatchObject({ step: 1, title: 'your photo is next in line' })
    expect(printProgress('printing', 1)).toMatchObject({ step: 2, title: 'printing your photo' })
    expect(printProgress('retrying', 1)).toMatchObject({ step: 2, title: 'printing your photo' })
    expect(printProgress('retrying', 1).text).toMatch(/second try/)
  })
  it('names the number of copies', () => {
    expect(printProgress('printing', 3).title).toBe('printing 3 copies')
    expect(printProgress('queued', 2).title).toBe('2 copies are next in line')
  })
  it('never claims the print is in the tray before the printer has taken it', () => {
    for (const st of ['sending', 'queued', 'printing', 'retrying'] as const) expect(printProgress(st, 1).step).toBeLessThan(3)
  })
})

describe('what a guest is promised about the photo', () => {
  it('offline: who sees it and when it is deleted, with the days from the settings', () => {
    expect(photoPromise({}, false)).toBe('your photo is only used to make your print. it does not go online. our team can see it on this computer for 30 days, then it is deleted.')
    expect(photoPromise({ retentionDays: 7 }, false)).toMatch(/for 7 days, then it is deleted\.$/)
    expect(photoPromise({ retentionDays: 1 }, false)).toMatch(/for 1 day, then it is deleted\.$/)
  })
  it('online: the days online and the days on this computer are two different numbers', () => {
    const p = photoPromise({ retentionDays: 30, share: { retentionDays: 14 } }, true)
    expect(p).toMatch(/private link/); expect(p).toMatch(/stays online for 14 days, and you can delete it there/); expect(p).toMatch(/on this computer for 30 days, then it is deleted/)
    expect(p).not.toMatch(/does not go online/)
    expect(photoPromise({ retentionDays: 30, share: { retentionDays: 14 } }, false)).not.toMatch(/14|link/)
  })
  it('promises no end where the booth deletes nothing: kept for good, or a camera program with a folder of its own', () => {
    for (const s of [{ retentionDays: 0 }, { retentionDays: 30, cameraId: 'folder:/photos' }, { cameraId: 'digicam:0' }]) for (const online of [true, false]) {
      expect(photoPromise(s, online)).toMatch(/our team keeps a copy on this computer\.$/); expect(photoPromise(s, online)).not.toMatch(/then it is deleted/)
    }
    expect(photoPromise({ cameraId: 'gphoto2:usb1' }, false)).toMatch(/then it is deleted/)
  })
  it('the email address is only kept for the news a guest asked for', () => {
    expect(emailNote(false)).toBe('your link is on its way. we forget your address as soon as it is sent.')
    expect(emailNote(true)).toBe('your link is on its way. we keep your address only for the news you asked for.')
  })
})
