import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// What stands around every page of the store: which address shows what, on which pages the question about privacy may come up, and the way to change one's mind.
// The pages themselves are only named here; what they say is tested with each of them.

const given = vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener() {}, scrollTo() {} }, location: { pathname: '/', search: '', hash: '', host: 'test', origin: 'http://test' }, document: { referrer: '' } })
  /** a page that only says its name and what it was given */
  const named = (name: string) => (p: Record<string, string>) => `[${name}${Object.values(p).map(v => ` ${v}`).join('')}]`
  /** reload: the settings are asked for once more · effects: what waits until a page stands. Drawn as plain html, none of it runs by itself */
  // refs: when set, what a ref holds lasts from one drawing to the next, as it does in a browser · arrived: the visit is told of the settings
  return { path: '/', config: undefined as unknown, missed: null as unknown, reload: vi.fn(), arrived: vi.fn(), effects: [] as { run: () => void | (() => void); deps?: unknown[] }[], refs: null as null | { current: unknown }[], at: 0, named }
})
vi.mock('react', async original => {
  const real = await original<typeof import('react')>()
  return {
    ...real, useEffect: (run: () => void, deps?: unknown[]) => { given.effects.push({ run, deps }); real.useEffect(run, deps) },
    useRef: (first: unknown) => { const own = real.useRef(first); return given.refs ? given.refs[given.at++] ??= own : own },
  }
})
vi.mock('../web/lib/router', async original => ({ ...(await original<object>()), usePath: () => given.path, useQuery: () => new URLSearchParams() }))
vi.mock('../web/lib/hooks', async original => ({ ...(await original<object>()), useLoad: () => ({ data: given.config, error: given.missed, loading: !given.config && !given.missed, reload: given.reload, set() {} }) }))
vi.mock('../web/store/arrival', async original => ({ ...(await original<object>()), configArrived: given.arrived }))
vi.mock('../web/store/Ask', () => ({ Ask: given.named('question') }))
vi.mock('../web/store/Home', () => ({ default: given.named('home') }))
vi.mock('../web/store/Exhibition', () => ({ default: given.named('exhibition') }))
vi.mock('../web/store/Book', () => ({ default: given.named('book') }))
vi.mock('../web/store/Groups', () => ({ default: given.named('groups') }))
vi.mock('../web/store/Gift', () => ({ Gift: given.named('gifts'), GiftBuy: given.named('gift') }))
vi.mock('../web/store/Find', () => ({ default: given.named('find') }))
vi.mock('../web/store/Order', () => ({ default: given.named('order') }))
vi.mock('../web/store/Ticket', () => ({ default: given.named('ticket') }))
vi.mock('../web/store/Privacy', async () => {
  const { useContext } = await import('react'), { ConfigState } = await import('../web/store/parts')
  return { Privacy: () => (useContext(ConfigState).here ? '[privacy]' : '[privacy waits for the settings]') }
})
vi.mock('../web/store/Thanks', () => ({ Thanks: given.named('thanks') }))
vi.mock('../web/store/News', () => ({ News: given.named('news') }))

import { translate } from '../shared/i18n/index'
import Store, { screenOf } from '../web/store/index'
import { NO_CONFIG } from '../web/store/parts'

const draw = (path: string) => { given.path = path; given.effects = []; given.at = 0; return renderToStaticMarkup(h(Store)) }
beforeAll(() => {
  const log = console.error
  vi.spyOn(console, 'error').mockImplementation((...a) => { if (!String(a[0]).includes('useLayoutEffect')) log(...a) })
  vi.stubGlobal('location', { origin: 'http://test', search: '' })
})
beforeEach(() => { given.config = { ...NO_CONFIG, org: 'imagine' }; given.missed = null; given.refs = null; given.reload.mockClear(); given.arrived.mockClear() })

describe('an address of the store', () => {
  it('shows its page', () => {
    for (const [path, page] of [['/', '[home]'], ['/e/a-show', '[exhibition a-show]'], ['/e/a-show/book', '[book a-show]'], ['/e/a-show/groups', '[groups a-show]'], ['/e/a-show/gift', '[gift a-show]'], ['/gift', '[gifts]'], ['/find', '[find]'],
      ['/o/ord_x', '[order ord_x]'], ['/t/IS-AAAA', '[ticket IS-AAAA]'], ['/privacy', '[privacy]'], ['/privacy/', '[privacy]'], ['/thanks', '[thanks]'], ['/n/nt_x', '[news nt_x]']]) {
      expect(draw(path), path).toContain(page)
    }
    for (const path of ['/n', '/n/a/b', '/privacy/x', '/thanks/x', '/nowhere']) expect(draw(path), path).toContain(translate('en', 'missing.title'))
  })
  it('of another city of a show is the same screen, so nothing begins anew when one is chosen. Every other address is a screen of its own', () => {
    expect(new Set(['/e/mars', '/e/mars-houston', '/e/mars-denver'].map(screenOf)).size).toBe(1)
    const others = ['/', '/e/mars', '/e/mars-houston/book', '/e/mars-denver/book', '/e/mars-houston/gift', '/gift', '/o/ord_x']
    expect(new Set(others.map(screenOf)).size).toBe(others.length)
  })
})

describe('the question about privacy', () => {
  it('can come up where somebody looks around or buys, and nowhere else', () => {
    for (const path of ['/', '/e/a-show', '/e/a-show/book', '/e/a-show/groups', '/e/a-show/gift', '/gift', '/find']) expect(draw(path), path).toContain('[question]')
    // an order and a ticket are for the door. What a link in an email opens, and the page that asks it better, come without it too
    for (const path of ['/o/ord_x', '/t/IS-AAAA', '/n/nt_x', '/thanks', '/privacy']) expect(draw(path), path).not.toContain('[question]')
  })

  it('can be answered anew from every page but a ticket, by the name the law of some states gives that link', () => {
    const link = `<a href="/privacy" class="keep">${translate('en', 'footer.privacy')}</a>`
    expect(translate('en', 'footer.privacy')).toBe('Your Privacy Choices')
    for (const path of ['/', '/e/a-show', '/o/ord_x', '/find', '/privacy']) expect(draw(path), path).toContain(link)
    expect(draw('/t/IS-AAAA')).not.toContain('/privacy')
  })

  it('leaves the store as it is while its settings are not there', () => {
    given.config = undefined
    const html = draw('/')
    expect(html).toContain('[home]')
    expect(html).not.toContain('class="practice')
  })
})

describe('the store\'s settings', () => {
  /** what the shell does with its settings once it stands. Gives what it does when that is over */
  const stands = () => given.effects.filter(e => e.deps?.includes(given.reload)).map(e => e.run())

  it('are asked for again after a try that failed, a little later and as soon as the connection is back: without them nobody can join a list or answer the question', () => {
    const heard = new Map<string, () => void>()
    vi.stubGlobal('window', { addEventListener: (name: string, f: () => void) => void heard.set(name, f), removeEventListener: (name: string) => void heard.delete(name) })
    vi.useFakeTimers()
    given.config = undefined
    draw('/')
    stands()
    vi.advanceTimersByTime(60_000)
    expect([given.reload.mock.calls.length, heard.size]).toEqual([0, 0])   // the first try is still on its way
    given.missed = new Error('no connection')
    draw('/')
    const over = stands()
    vi.advanceTimersByTime(4900)
    expect(given.reload).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(200)
    expect(given.reload).toHaveBeenCalledTimes(1)
    heard.get('online')!()
    expect(given.reload).toHaveBeenCalledTimes(2)
    over.forEach(end => end?.())
    expect(heard.size).toBe(0)
    // they have come: a later try that fails takes nothing away, so there is no hurry
    given.config = { ...NO_CONFIG, org: 'imagine' }
    draw('/')
    stands()
    vi.advanceTimersByTime(60_000)
    expect([given.reload.mock.calls.length, heard.size]).toEqual([2, 0])
    vi.useRealTimers()
  })

  it('leave a page as it is while they are asked for again: what it said stays, with the focus on its button, and so do tickets', () => {
    given.refs = []
    const page = () => /\[privacy.*?\]/.exec(draw('/privacy'))![0], seen: string[] = []
    for (const [config, missed] of [[undefined, null], [undefined, new Error('no connection')], [undefined, null], [{ ...NO_CONFIG, org: 'imagine' }, null]]) { Object.assign(given, { config, missed }); seen.push(page()) }
    expect(seen).toEqual(['[privacy waits for the settings]', '[privacy]', '[privacy]', '[privacy]'])
  })

  it('are told to the visit with a way to ask for them once more, for the question changes as soon as a link is remembered', () => {
    draw('/')
    stands()
    expect(given.arrived.mock.calls).toEqual([[given.config, given.reload]])
  })
})
