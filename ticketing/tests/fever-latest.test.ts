// "asking fever…" on the report, the fever page and today: when it begins, when it ends, and what the button does.
// Real React draws the hook, everything twice as it does while developing, on a page that has just enough of a browser for a component that shows nothing.
import { act, createElement as h, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeverStep } from '../shared/api-marketing'
import { useFeverLatest } from '../web/admin/marketing/latest'

interface Asked { path: string; body: unknown; answer: (step: FeverStep) => void; fail: (e: Error) => void }
const asked = vi.hoisted(() => [] as Asked[])
vi.mock('../web/lib/api', () => ({ api: { post: (path: string, body: unknown) => new Promise((answer, fail) => { asked.push({ path, body, answer, fail }) }) } }))

let root: Root, now: ReturnType<typeof useFeverLatest>
function Page({ when }: { when: boolean }) { now = useFeverLatest(when); return null }
const draw = (when: boolean) => act(async () => { root.render(h(StrictMode, null, h(Page, { when }))) })
const says = () => [now.busy, now.words]
/** the server answers the last question */
const step = (o: Partial<FeverStep>) => act(async () => { asked.at(-1)!.answer({ more: false, words: '', fresh: 0, changed: 0, error: null, ...o }) })
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  asked.length = 0
  const document = { nodeType: 9, activeElement: null, addEventListener() {} }
  for (const [k, v] of Object.entries({ document, window: { document, HTMLIFrameElement: class {} }, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(k, v)
  root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: document, addEventListener() {} } as unknown as Element)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
})
afterEach(async () => { await act(async () => { root.unmount() }); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('fever\'s sales are brought up to date', () => {
  it('when the page says so, step by step as long as there is more, and not faster than every five seconds', async () => {
    await draw(true)
    expect([asked.map(a => [a.path, a.body]), says()]).toEqual([[['/api/admin/marketing/fever/latest', {}]], [true, 'asking fever…']])
    await later(1000)
    await step({ more: true, words: 'page 3 of 8…' })
    expect(says()).toEqual([true, 'page 3 of 8…'])
    await later(3900)
    expect(asked).toHaveLength(1)
    await later(100)
    expect(asked).toHaveLength(2)
    // one that took longer than that is followed at once
    await later(12_000)
    await step({ more: true, words: 'page 7 of 8…' })
    await later(1)
    expect(asked).toHaveLength(3)
    await step({ words: 'done: 41 new orders, 6 changed.' })
    expect(says()).toEqual([false, 'done: 41 new orders, 6 changed.'])
    await later(600_000)
    expect(asked).toHaveLength(3)
  })

  it('to the end, also when the page has newer figures on the way and does not ask for it any more', async () => {
    await draw(true)
    await draw(false)
    expect(says()).toEqual([true, 'asking fever…'])
    await step({ more: true, words: 'loading the past' })
    await later(5000)
    expect(asked).toHaveLength(2)
    await step({ words: 'done: 41 new orders, 6 changed.' })
    expect(says()).toEqual([false, 'done: 41 new orders, 6 changed.'])
    // and once more when it does ask again, an hour later
    await draw(true)
    expect([asked.length, says()]).toEqual([3, [true, 'asking fever…']])
  })

  it('with the button whatever the page says, and the server hears that somebody pressed it', async () => {
    await draw(false)
    expect([asked.length, says()]).toEqual([0, [false, '']])
    await act(async () => { now.again() })
    await step({ more: true, words: 'page 1 of 2…' })
    await later(5000)
    expect(asked.map(a => a.body)).toEqual([{ pressed: true }, { pressed: true }])
    await step({ words: 'done: nothing new.' })
    expect(says()).toEqual([false, 'done: nothing new.'])
    await act(async () => { now.again() })
    expect(asked).toHaveLength(3)
  })

  it('once at a time: a press in the middle counts from the next step on', async () => {
    await draw(true)
    await act(async () => { now.again(); now.again() })
    expect(asked).toHaveLength(1)
    await step({ more: true, words: 'page 1 of 2…' })
    await later(5000)
    expect(asked.map(a => a.body)).toEqual([{}, { pressed: true }])
  })

  it('until a step fails: then it is quiet, says nothing, and the button works again', async () => {
    await draw(true)
    await step({ more: true, words: 'page 3 of 8…' })
    await later(5000)
    await act(async () => { asked.at(-1)!.fail(new Error('no connection')) })
    expect(says()).toEqual([false, ''])
    await later(600_000)
    expect(asked).toHaveLength(2)
    await act(async () => { now.again() })
    expect([asked.length, says()]).toEqual([3, [true, 'asking fever…']])
  })

  it('forty times at most: long enough to wait for somebody else who is asking, but not all day', async () => {
    await draw(true)
    const began = Date.now()
    for (let n = 0; n < 60 && now.busy; n++) { await step({ more: true, words: 'asking fever…' }); await later(5000) }
    expect([asked.length, says()]).toEqual([40, [false, '']])
    expect(Date.now() - began).toBeGreaterThan(180_000)
  })

  it('and no longer than the page is open', async () => {
    await draw(true)
    await step({ more: true, words: 'page 1 of 2…' })
    await act(async () => { root.unmount() })
    await later(600_000)
    expect(asked).toHaveLength(1)
  })
})
