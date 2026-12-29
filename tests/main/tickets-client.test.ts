import { describe, expect, it } from 'vitest'
import { TICKETS_TIMEOUT_MS, TicketsClient, TicketsError, type TicketsFetch } from '../../src/main/tickets/client'

const URL_ = 'https://tickets.example.com', KEY = 'bk_test_0123456789abcd'
const order = { number: '7K4Q-9XWD', buyerName: 'Sam Example', buyerEmail: 'sam@example.com', locale: 'en', exhibition: 'titanic', venue: 'museum of light', visit: { date: '2026-12-27', time: '14:30' }, tickets: { total: 3, used: 1 }, status: 'paid' }
const pack = { id: 'ent_1', label: 'family photo pack', prints: 2, digital: true, qty: 3, used: 1, remaining: 2 }
const ping = { ok: true, org: 'imagine exhibitions', device: { id: 'dev_1', name: 'booth 1' }, time: '2026-12-27T14:30:00Z' }

type Call = { url: string; method: string; headers: Record<string, string>; body?: string; redirect: string }
/** a ticketing server that answers each request with the next thing in the list */
function fake(...answers: ({ status: number; body?: unknown; raw?: string; location?: string } | Error)[]) {
  const calls: Call[] = []
  const fetchImpl: TicketsFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body, redirect: init.redirect })
    const a = answers.length > 1 ? answers.shift()! : answers[0]
    if (a instanceof Error) throw a
    return {
      ok: a.status >= 200 && a.status < 300, status: a.status,
      headers: { get: n => (n.toLowerCase() === 'location' ? a.location ?? null : null) },
      text: async () => a.raw ?? (a.body === undefined ? '' : JSON.stringify(a.body))
    }
  }
  return { calls, fetchImpl }
}
type Cfg = { url?: string; deviceToken?: string } | undefined
/** a booth with these tickets settings (undefined: a settings file from before tickets existed) */
const clientOf = (f: TicketsFetch, cfg: Cfg, ms?: number) => new TicketsClient(() => cfg as never, f, ms)
/** a booth that is set up */
const client = (f: TicketsFetch) => clientOf(f, { url: URL_, deviceToken: KEY })
const kindOf = async (p: Promise<unknown>) => { try { await p } catch (e) { expect(e).toBeInstanceOf(TicketsError); return (e as TicketsError).kind } throw new Error('it should have failed') }
const err = (code: string, message = 'no') => ({ error: { code, message } })

describe('asking the ticketing server', () => {
  it('ping: a GET with the booth’s key, and the answer read', async () => {
    const f = fake({ status: 200, body: ping })
    expect(await client(f.fetchImpl).ping()).toEqual(ping)
    expect(f.calls).toEqual([{ url: `${URL_}/api/booth/ping`, method: 'GET', headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' }, body: undefined, redirect: 'manual' }])
  })
  it('lookup: the code is tidied first and sent as json', async () => {
    const f = fake({ status: 200, body: { order, packages: [pack] } })
    expect(await client(f.fetchImpl).lookup('  https://tickets.example.com/o/7K4Q-9XWD \r\n')).toEqual({ order, packages: [pack] })
    expect(f.calls[0]).toEqual({ url: `${URL_}/api/booth/lookup`, method: 'POST', redirect: 'manual', body: JSON.stringify({ code: '7K4Q-9XWD' }),
      headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' } })
  })
  it('redeem and unredeem: one package per call, the reference only when there is one', async () => {
    const f = fake({ status: 200, body: { redemptionId: 'red_1', package: { ...pack, used: 2, remaining: 1 } } }, { status: 200, body: { redemptionId: 'red_2', package: pack } }, { status: 200, body: { package: pack } })
    const c = client(f.fetchImpl)
    expect(await c.redeem(' ent_1 ', ' A012 ')).toEqual({ redemptionId: 'red_1', package: { ...pack, used: 2, remaining: 1 } })
    await c.redeem('ent_1', '   ')
    expect(await c.unredeem('red_1')).toEqual({ package: pack })
    // every press brings an id of its own, so tickets can tell a press that was sent again from a new one
    const requestId = expect.stringMatching(/^[0-9a-f-]{36}$/)
    expect(f.calls.map(x => [x.url.slice(URL_.length), x.method, JSON.parse(x.body!)])).toEqual([
      ['/api/booth/redeem', 'POST', { entitlementId: 'ent_1', reference: 'A012', requestId }],
      ['/api/booth/redeem', 'POST', { entitlementId: 'ent_1', requestId }],
      ['/api/booth/unredeem', 'POST', { redemptionId: 'red_1', requestId }]
    ])
    expect(new Set(f.calls.map(x => JSON.parse(x.body!).requestId)).size).toBe(3)
    const long = fake({ status: 200, body: { redemptionId: 'red_3', package: pack } })
    await client(long.fetchImpl).redeem('ent_1', 'x'.repeat(500))
    expect(JSON.parse(long.calls[0].body!).reference).toHaveLength(120)
  })
  it('a path in front of the address is kept, a slash at the end is not doubled', async () => {
    const f = fake({ status: 200, body: ping })
    await clientOf(f.fetchImpl, { url: 'https://example.com/tickets/', deviceToken: KEY }).ping()
    await clientOf(f.fetchImpl, { url: 'localhost:3000', deviceToken: KEY }).ping()
    expect(f.calls.map(c => c.url)).toEqual(['https://example.com/tickets/api/booth/ping', 'http://localhost:3000/api/booth/ping'])
  })

  it('not set up: nothing is sent, and the words say what is missing', async () => {
    const f = fake({ status: 200, body: ping })
    for (const [cfg, kind] of [
      [undefined, 'no-address'], [{ url: '', deviceToken: KEY }, 'no-address'], [{ url: '   ', deviceToken: KEY }, 'no-address'],
      [{ url: 'http://tickets.example.com', deviceToken: KEY }, 'bad-address'], [{ url: 'http://localhost.example.com', deviceToken: KEY }, 'bad-address'], [{ url: 'file:///etc/hosts', deviceToken: KEY }, 'bad-address'],
      [{ url: URL_, deviceToken: '' }, 'no-key'], [{ url: URL_ }, 'no-key'], [{ url: URL_, deviceToken: '  \n' }, 'no-key']
    ] as const) {
      expect(await kindOf(clientOf(f.fetchImpl, cfg).ping()), JSON.stringify(cfg)).toBe(kind)
      expect(await kindOf(clientOf(f.fetchImpl, cfg).lookup('ABCD')), JSON.stringify(cfg)).toBe(kind)
      expect(await kindOf(clientOf(f.fetchImpl, cfg).redeem('ent_1')), JSON.stringify(cfg)).toBe(kind)
      expect(await kindOf(clientOf(f.fetchImpl, cfg).unredeem('red_1')), JSON.stringify(cfg)).toBe(kind)
    }
    expect(f.calls).toEqual([])
    await expect(clientOf(f.fetchImpl, undefined).ping()).rejects.toThrow('no tickets address yet. add it in admin, settings, under imagination station.')
    await expect(clientOf(f.fetchImpl, { url: URL_, deviceToken: '' }).ping()).rejects.toThrow(/no key for tickets yet/)
  })
  it('a key that cannot travel in a header is never sent', async () => {
    const f = fake({ status: 200, body: ping })
    for (const key of ['two words', 'line\nbreak', 'smart’quote', 'tab\there']) expect(await kindOf(clientOf(f.fetchImpl, { url: URL_, deviceToken: key }).ping()), key).toBe('unauthorized')
    expect(f.calls).toEqual([])
    // spaces around a pasted key are not part of it
    await clientOf(f.fetchImpl, { url: URL_, deviceToken: `  ${KEY}\n` }).ping()
    expect(f.calls[0].headers.Authorization).toBe(`Bearer ${KEY}`)
  })
  it('nothing usable to look up, use or take back: nothing is sent', async () => {
    const f = fake({ status: 200, body: {} })
    const c = client(f.fetchImpl)
    expect(await kindOf(c.lookup('   '))).toBe('bad-code')
    expect(await kindOf(c.lookup(undefined as never))).toBe('bad-code')
    expect(await kindOf(c.redeem(''))).toBe('not-found')
    expect(await kindOf(c.redeem(undefined as never))).toBe('not-found')
    expect(await kindOf(c.unredeem('  '))).toBe('not-found')
    expect(f.calls).toEqual([])
    await expect(c.lookup('')).rejects.toThrow(/there is no code in that/)
  })

  it('every "no" of the contract becomes plain words', async () => {
    const c = (status: number, body?: unknown) => client(fake({ status, body }).fetchImpl)
    await expect(c(401, err('unauthorized')).ping()).rejects.toThrow('tickets did not accept this booth’s key. check the key in admin, settings, or ask for a new one.')
    await expect(c(404, err('not_found')).lookup('NOPE')).rejects.toThrow('no ticket, order or photo pass with that code. check the code and try again.')
    await expect(c(409, err('none_left')).redeem('ent_1')).rejects.toThrow('that package has none left. every photo in it has been used already.')
    await expect(c(404, err('not_found')).redeem('ent_1')).rejects.toThrow('tickets no longer has that package. look the ticket up again.')
    await expect(c(404, err('not_found')).unredeem('red_1')).rejects.toThrow(/can’t find that to take back/)
    await expect(c(500, err('internal', 'TypeError at line 3')).lookup('A')).rejects.toThrow('tickets is having trouble right now. wait a moment and try again.')
    await expect(c(422, err('wrong_venue', 'this pass is for another venue.')).redeem('ent_1')).rejects.toThrow('tickets said no: this pass is for another venue.')
    expect(await kindOf(c(401).lookup('A'))).toBe('unauthorized')
    expect(await kindOf(c(404).ping())).toBe('not-tickets')   // some other website's "page not found"
    expect(await kindOf(c(502).redeem('ent_1'))).toBe('server')
  })
  it('no answer at all is "can’t reach tickets", whatever the reason, and the reason is not shown', async () => {
    const f = fake(new Error('getaddrinfo ENOTFOUND tickets.example.com'))
    await expect(client(f.fetchImpl).ping()).rejects.toThrow('can’t reach tickets. check this computer’s internet connection and the tickets address, then try again.')
    expect(await kindOf(client(f.fetchImpl).redeem('ent_1'))).toBe('offline')
  })
  it('gives up after the time limit, also when the answer starts and then stalls', async () => {
    expect(TICKETS_TIMEOUT_MS).toBe(8000)
    let aborted = 0
    const never: TicketsFetch = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => { aborted++; rej(new Error('aborted')) }))
    const t0 = Date.now()
    expect(await kindOf(clientOf(never, { url: URL_, deviceToken: KEY }, 40).lookup('A'))).toBe('offline')
    expect(aborted).toBe(1)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(30)
    const stalls: TicketsFetch = async (_u, init) => ({ ok: true, status: 200, headers: { get: () => null }, text: () => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))) })
    expect(await kindOf(clientOf(stalls, { url: URL_, deviceToken: KEY }, 40).ping())).toBe('offline')
    expect(Date.now() - t0).toBeLessThan(2000)
  })
  it('an address that passes the booth on is not followed: the key stays where it was sent', async () => {
    const f = fake({ status: 307, location: 'https://www.example.com/api/booth/ping' })
    await expect(client(f.fetchImpl).ping()).rejects.toThrow('that address passes the booth on to https://www.example.com. if that is the right place, use it as the tickets address.')
    expect(f.calls).toHaveLength(1); expect(f.calls[0].redirect).toBe('manual')
    // to another page of the same place, or nowhere readable: no address is named
    await expect(client(fake({ status: 302, location: '/login' }).fetchImpl).ping()).rejects.toThrow('that address passes the booth on to another one. check the tickets address in admin, settings.')
    expect(await kindOf(client(fake({ status: 301 }).fetchImpl).lookup('A'))).toBe('moved')
  })
  it('a yes that is not what tickets says is not believed', async () => {
    expect(await kindOf(client(fake({ status: 200, raw: '<!doctype html><title>welcome</title>' }).fetchImpl).ping())).toBe('not-tickets')
    expect(await kindOf(client(fake({ status: 200, raw: '' }).fetchImpl).ping())).toBe('not-tickets')
    expect(await kindOf(client(fake({ status: 200, body: { hello: 'world' } }).fetchImpl).ping())).toBe('not-tickets')
    expect(await kindOf(client(fake({ status: 200, body: { order: { ...order, status: 'pending' }, packages: [pack] } }).fetchImpl).lookup('A'))).toBe('unreadable')
    expect(await kindOf(client(fake({ status: 200, body: { ok: true } }).fetchImpl).redeem('ent_1'))).toBe('unreadable')
    expect(await kindOf(client(fake({ status: 200, body: {} }).fetchImpl).unredeem('red_1'))).toBe('unreadable')
  })
  it('what is typed in admin but not saved yet can be tried, on top of what is saved', async () => {
    const f = fake({ status: 200, body: ping })
    const c = client(f.fetchImpl)
    await c.ping({ url: 'https://new.example.com', deviceToken: 'bk_new_0123456789' })
    await c.ping({ deviceToken: 'bk_new_0123456789' })
    await c.ping({})
    await c.ping({ url: `${URL_}/` })
    expect(f.calls.map(x => [x.url, x.headers.Authorization])).toEqual([
      ['https://new.example.com/api/booth/ping', 'Bearer bk_new_0123456789'], [`${URL_}/api/booth/ping`, 'Bearer bk_new_0123456789'], [`${URL_}/api/booth/ping`, `Bearer ${KEY}`], [`${URL_}/api/booth/ping`, `Bearer ${KEY}`]
    ])
    // an address box that was emptied means "no address", not "the saved one"
    expect(await kindOf(c.ping({ url: '' }))).toBe('no-address')
    expect(await kindOf(clientOf(f.fetchImpl, { url: URL_, deviceToken: '' }).ping({ url: URL_ }))).toBe('no-key')
    // a booth with nothing saved can still test what is typed
    expect(await clientOf(f.fetchImpl, undefined).ping({ url: URL_, deviceToken: KEY })).toEqual(ping)
  })
  it('the saved key is only ever sent to the saved address: another site is tried with a key typed for it, or not at all', async () => {
    const f = fake({ status: 200, body: ping })
    const c = client(f.fetchImpl)
    for (const url of ['https://new.example.com', 'https://tickets.example.com.evil.example', 'http://localhost:3000', 'https://tickets.example.com:8443'])
      expect(await kindOf(c.ping({ url })), url).toBe('no-key')
    expect(f.calls).toEqual([])
    // the same site at another path is still the same site
    await c.ping({ url: `${URL_}/box` })
    expect(f.calls.map(x => [x.url, x.headers.Authorization])).toEqual([[`${URL_}/box/api/booth/ping`, `Bearer ${KEY}`]])
  })
  it('the words never carry the key or the address', async () => {
    for (const a of [new Error(`fetch failed for ${URL_} with ${KEY}`), { status: 401, body: err('unauthorized', `bad token ${KEY}`) }, { status: 500, raw: `stack ${KEY}` }, { status: 302, location: `https://x.example.com/?k=${KEY}` }] as const) {
      const m = await client(fake(a as never).fetchImpl).ping().then(() => '', e => String((e as Error).message))
      expect(m).not.toBe(''); expect(m).not.toContain(KEY); expect(m).not.toContain('tickets.example.com')
    }
  })
})

describe('a press of "use" or "undo" counts once, also when its answer gets lost', () => {
  type Fate = 'answer' | 'lost' | 'trouble' | 'garbled' | 'login page' | 'never arrives' | 'another key'
  /** tickets with one package of `qty` photos. it counts a press once, by the id that comes with it. `fate`: what becomes of the next requests */
  function server(qty: number) {
    const uses: { id: string; photo?: string; press?: string; undone?: string }[] = [], fate: Fate[] = [], ids: (string | undefined)[] = []
    const now = () => { const used = uses.filter(u => !u.undone).length; return { ...pack, qty, used, remaining: qty - used } }
    const work = (path: string, b: Record<string, string | undefined>): { status: number; body: unknown } => {
      if (path.endsWith('/unredeem')) {
        const u = uses.find(x => x.id === b.redemptionId)
        if (!u || (u.undone && (!b.requestId || u.undone !== b.requestId))) return { status: 404, body: err('not_found') }
        u.undone ??= b.requestId ?? 'no id'
        return { status: 200, body: { package: now() } }
      }
      const before = b.requestId ? uses.find(x => x.press === b.requestId) : undefined
      if (before) return { status: 200, body: { redemptionId: before.id, package: now() } }
      if (now().remaining < 1) return { status: 409, body: err('none_left') }
      uses.push({ id: `red_${uses.length + 1}`, photo: b.reference, press: b.requestId })
      return { status: 200, body: { redemptionId: `red_${uses.length}`, package: now() } }
    }
    const fetchImpl: TicketsFetch = async (url, init) => {
      const b = JSON.parse(init.body!), what = fate.shift() ?? 'answer'
      ids.push(b.requestId)
      const say = (status: number, raw: string) => ({ ok: status < 300, status, headers: { get: () => null }, text: async () => raw })
      if (what === 'never arrives') throw new Error('no route')
      if (what === 'login page') return say(200, '<title>welcome to the museum wifi</title>')
      if (what === 'another key') return say(401, JSON.stringify(err('unauthorized')))
      const a = work(url, b)
      if (what === 'lost') throw new Error('socket hang up')
      if (what === 'trouble') return say(502, 'bad gateway')
      if (what === 'garbled') return say(200, '{}')
      return say(a.status, JSON.stringify(a.body))
    }
    return { fetchImpl, fate, ids, left: () => now().remaining, photos: () => uses.filter(u => !u.undone).map(u => u.photo) }
  }

  it('use: pressed again after no answer, it is the same press, and the photo gets the use that is already there', async () => {
    const t = server(2), c = client(t.fetchImpl)
    t.fate.push('lost')
    expect(await kindOf(c.redeem('ent_1', 'A014'))).toBe('offline')
    expect(t.left()).toBe(1)
    expect(await c.redeem('ent_1', 'A014')).toMatchObject({ redemptionId: 'red_1', package: { used: 1, remaining: 1 } })
    expect(t.photos()).toEqual(['A014'])
    // that press is over: the next one is new, for another photo and for the same one
    await c.redeem('ent_1', 'A015')
    expect(t.photos()).toEqual(['A014', 'A015'])
    expect(await kindOf(c.redeem('ent_1', 'A014'))).toBe('none-left')
    expect(new Set(t.ids).size).toBe(3)
  })
  it('use: the last photo of a package is not lost with the answer', async () => {
    const t = server(1), c = client(t.fetchImpl)
    t.fate.push('lost')
    expect(await kindOf(c.redeem('ent_1', 'A014'))).toBe('offline')
    expect(await c.redeem('ent_1', 'A014')).toMatchObject({ redemptionId: 'red_1', package: { remaining: 0 } })
  })
  it('the id is kept until tickets itself answers: trouble, a garbled answer, a login page or a wrong key say nothing about the first press', async () => {
    const t = server(3), c = client(t.fetchImpl)
    t.fate.push('lost', 'trouble', 'garbled', 'login page', 'another key', 'never arrives')
    const said: string[] = []
    for (let i = 0; i < 6; i++) said.push(await kindOf(c.redeem('ent_1', 'A014')))
    expect(said).toEqual(['offline', 'server', 'unreadable', 'not-tickets', 'unauthorized', 'offline'])
    expect(await c.redeem('ent_1', 'A014')).toMatchObject({ redemptionId: 'red_1' })
    expect(t.photos()).toEqual(['A014'])
    expect(new Set(t.ids).size).toBe(1)
  })
  it('two photos at once each have a press of their own', async () => {
    const t = server(3), c = client(t.fetchImpl)
    t.fate.push('lost', 'lost')
    await Promise.allSettled([c.redeem('ent_1', 'A014'), c.redeem('ent_1', 'A015')])
    await Promise.all([c.redeem('ent_1', 'A015'), c.redeem('ent_1', 'A014')])
    expect(t.photos()).toEqual(['A014', 'A015'])
  })
  it('undo: pressed again after no answer, it is simply done, and the photo can be used for again', async () => {
    const t = server(2), c = client(t.fetchImpl)
    const { redemptionId } = await c.redeem('ent_1', 'A014')
    t.fate.push('lost')
    expect(await kindOf(c.unredeem(redemptionId))).toBe('offline')
    expect(await c.unredeem(redemptionId)).toMatchObject({ package: { used: 0, remaining: 2 } })
    expect(t.photos()).toEqual([])
    expect(await c.redeem('ent_1', 'A014')).toMatchObject({ redemptionId: 'red_2' })
    expect(t.photos()).toEqual(['A014'])
  })
})
