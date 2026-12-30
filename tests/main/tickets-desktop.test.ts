// imagination station on the desktop side: the settings an older booth does not have yet, the link on a photo's record,
// the rules for the ticketing window, and the new calls the screens can make.
import { describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { CH } from '../../src/main/channels'
import { buildHandlers } from '../../src/main/ipc'
import { createServices, type DesktopHost } from '../../src/main/services'
import { mergeSettings, SettingsStore } from '../../src/main/store/settings'
import { SessionStore } from '../../src/main/store/sessions'
import { elsewherePage, newWindowAction, offlinePage, staysOnTickets, TICKETS_PARTITION, TICKETS_TITLE, ticketsPermission } from '../../src/main/tickets/guard'
import type { TicketsFetch } from '../../src/main/tickets/client'
import { writeJsonAtomic } from '../../src/main/util'
import { tmp, cleanupTmp } from './helpers'
cleanupTmp()

const KEY = 'bk_test_0123456789abcd'

describe('settings: the home screen and tickets', () => {
  it('a new booth starts on the home screen, with no tickets address and no key', async () => {
    expect(DEFAULT_SETTINGS.suite).toEqual({ startOn: 'home' })
    expect(DEFAULT_SETTINGS.tickets).toEqual({ url: '', deviceToken: '' })
    const s = await new SettingsStore(await tmp()).get()
    expect(s.suite).toEqual({ startOn: 'home' }); expect(s.tickets).toEqual({ url: '', deviceToken: '' })
  })
  it('a settings file written before these existed loads with the defaults, and keeps everything it had', async () => {
    const d = await tmp()
    // what the version before this one wrote: no suite, no tickets
    const { suite: _s, tickets: _t, ...old } = { ...DEFAULT_SETTINGS, venueName: 'museum of light', mode: 'kiosk' as const, adminPin: '4321', printerName: 'P', retentionDays: 14 }
    await writeJsonAtomic(join(d, 'settings.json'), old)
    const s = await new SettingsStore(d).get()
    expect(s.suite).toEqual({ startOn: 'home' }); expect(s.tickets).toEqual({ url: '', deviceToken: '' })
    expect(s).toMatchObject({ venueName: 'museum of light', mode: 'kiosk', adminPin: '4321', printerName: 'P', retentionDays: 14 })
    // reading does not rewrite the file
    expect(JSON.parse(await readFile(join(d, 'settings.json'), 'utf8'))).not.toHaveProperty('suite')
  })
  it('a file that has only part of them gets the rest', async () => {
    const d = await tmp()
    await writeJsonAtomic(join(d, 'settings.json'), { venueName: 'Old', suite: {}, tickets: { url: 'https://tickets.example.com' } })
    const s = await new SettingsStore(d).get()
    expect(s.suite).toEqual({ startOn: 'home' }); expect(s.tickets).toEqual({ url: 'https://tickets.example.com', deviceToken: '' })
  })
  it('a file edited by hand into nonsense still loads', async () => {
    for (const [suite, tickets] of [[null, null], ['home', 'https://x'], [[], []], [5, true]] as const) {
      const d = await tmp()
      await writeJsonAtomic(join(d, 'settings.json'), { suite, tickets })
      const s = await new SettingsStore(d).get()
      expect(s.suite, JSON.stringify(suite)).toEqual({ startOn: 'home' }); expect(s.tickets, JSON.stringify(tickets)).toEqual({ url: '', deviceToken: '' })
    }
  })
  it('saving one part keeps the other: a new address does not lose the key', async () => {
    const d = await tmp(), st = new SettingsStore(d)
    await st.set({ tickets: { url: 'https://tickets.example.com', deviceToken: KEY } })
    expect((await st.set({ tickets: { url: 'https://new.example.com' } as never })).tickets).toEqual({ url: 'https://new.example.com', deviceToken: KEY })
    expect((await st.set({ tickets: { deviceToken: '' } as never })).tickets).toEqual({ url: 'https://new.example.com', deviceToken: '' })
    expect((await st.set({ suite: { startOn: 'booth' } })).suite).toEqual({ startOn: 'booth' })
    // and it is all still there after a restart, next to everything else
    const again = await new SettingsStore(d).get()
    expect(again.suite).toEqual({ startOn: 'booth' }); expect(again.tickets).toEqual({ url: 'https://new.example.com', deviceToken: '' }); expect(again.venueName).toBe(DEFAULT_SETTINGS.venueName)
    // other changes leave both alone
    expect((await st.set({ venueName: 'X' })).suite).toEqual({ startOn: 'booth' })
  })
  it('mergeSettings adds nothing when neither side has them', () => {
    const { suite: _s, tickets: _t, ...bare } = DEFAULT_SETTINGS
    const out = mergeSettings(bare as never, { venueName: 'X' })
    expect(out).not.toHaveProperty('suite'); expect(out).not.toHaveProperty('tickets')
  })
})

describe('the ticket link on a photo’s record', () => {
  const link = { order: '7K4Q-9XWD', entitlementId: 'ent_1', redemptionId: 'red_1', label: 'family photo pack', prints: 2, digital: true, at: 1_800_000_000_000 }
  it('is kept, survives a restart, and comes off again when the use is undone', async () => {
    const d = await tmp(), st = new SessionStore(d)
    const s = await st.start()
    expect(s.prepaid).toBeUndefined()
    expect((await st.patch(s.id, { prepaid: link })).prepaid).toEqual(link)
    expect((await st.patch(s.id, { label: 'smith' })).prepaid).toEqual(link)   // another change leaves it
    expect((await new SessionStore(d).get(s.id))?.prepaid).toEqual(link)
    expect((await st.patch(s.id, { prepaid: null })).prepaid).toBeUndefined()
    expect(await st.get(s.id)).not.toHaveProperty('prepaid')
  })
  it('only what belongs on it is stored, and only when tickets gave both ids', async () => {
    const st = new SessionStore(await tmp())
    const s = await st.start()
    const messy = { ...link, buyerEmail: 'sam@example.com', label: 'x'.repeat(200), prints: 2.9, digital: 'yes', at: undefined } as never
    const p = (await st.patch(s.id, { prepaid: messy })).prepaid!
    expect(Object.keys(p).sort()).toEqual(['at', 'digital', 'entitlementId', 'label', 'order', 'prints', 'redemptionId'])
    expect(p.label).toHaveLength(80); expect(p.prints).toBe(2); expect(p.digital).toBe(false); expect(p.at).toBeGreaterThan(0)
    const s2 = await st.start()
    expect((await st.patch(s2.id, { prepaid: { ...link, redemptionId: '' } })).prepaid).toBeUndefined()
    expect((await st.patch(s2.id, { prepaid: { ...link, entitlementId: undefined } as never })).prepaid).toBeUndefined()
  })
  it('a second picture of the same capture does not take the link with it', async () => {
    const st = new SessionStore(await tmp())
    const { pngDataUrl } = await import('./helpers')
    const s = await st.start(); await st.saveShot(s.id, await pngDataUrl(60, 40)); await st.patch(s.id, { prepaid: link })
    expect((await st.duplicate(s.id)).prepaid).toBeUndefined()
  })
})

describe('what the ticketing window may do', () => {
  const O = 'https://tickets.example.com'
  it('lives in its own remembered session, under its own title', () => {
    expect(TICKETS_PARTITION).toBe('persist:tickets'); expect(TICKETS_TITLE).toBe('imagination station · tickets')
  })
  it('stays on the ticketing server', () => {
    for (const ok of [`${O}/staff`, `${O}/staff/scan?x=1#top`, `${O}`, 'https://TICKETS.example.com/x', `${O}:443/staff`]) expect(staysOnTickets(ok, O), ok).toBe(true)
    for (const no of ['https://tickets.example.com.evil.test/staff', 'https://evil.test/?u=https://tickets.example.com', 'http://tickets.example.com/staff', `${O}:8443/staff`, 'https://sub.tickets.example.com/',
      `https://tickets.example.com@evil.test/`, 'javascript:alert(1)', 'data:text/html,hi', 'file:///etc/hosts', 'about:blank', '', undefined, null]) expect(staysOnTickets(no, O), String(no)).toBe(false)
    expect(staysOnTickets(`${O}/staff`, '')).toBe(false)
    expect(staysOnTickets('http://localhost:3000/staff', 'http://localhost:3000')).toBe(true)
    expect(staysOnTickets('http://localhost:3001/staff', 'http://localhost:3000')).toBe(false)
  })
  it('never gets a second window: its own pages open in place, plain https links go to the browser, the rest is dropped', () => {
    expect(newWindowAction(`${O}/orders/1/print`, O)).toBe('here')
    expect(newWindowAction('https://help.example.org/refunds', O)).toBe('browser')
    for (const drop of ['http://example.org/', 'javascript:alert(1)', 'file:///C:/Windows/system32/calc.exe', 'ms-settings:privacy', 'mailto:a@example.com', 'data:text/html,<script>1</script>', 'blob:https://x/1', 'about:blank', '', undefined]) expect(newWindowAction(drop, O), String(drop)).toBe('drop')
    // on a booth that tries tickets on this computer, the local pages are its own
    expect(newWindowAction('http://localhost:3000/staff/scan', 'http://localhost:3000')).toBe('here')
    expect(newWindowAction('http://localhost:3000/staff/scan', O)).toBe('drop')
  })
  it('may use the camera on its own pages, and nothing else', () => {
    expect(ticketsPermission('media', `${O}/staff/scan`, O)).toBe(true)
    expect(ticketsPermission('media', `${O}/staff/scan`, O, ['video'])).toBe(true)
    expect(ticketsPermission('media', `${O}/staff/scan`, O, ['video', 'audio'])).toBe(false)   // not the microphone
    expect(ticketsPermission('media', `${O}/staff/scan`, O, ['audio'])).toBe(false)
    expect(ticketsPermission('media', 'https://evil.test/frame', O, ['video'])).toBe(false)     // not a page from somewhere else
    expect(ticketsPermission('media', undefined, O, ['video'])).toBe(false)
    expect(ticketsPermission('media', `${O}/staff`, '', ['video'])).toBe(false)
    for (const p of ['geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'openExternal', 'midi', 'pointerLock', 'display-capture', 'hid', 'serial', 'usb', 'unknown', ''])
      expect(ticketsPermission(p, `${O}/staff`, O), p).toBe(false)
  })
  it('shows plain words when the server cannot be reached, with nothing in it that runs', () => {
    const page = offlinePage(`${O}/staff?a="><script>alert(1)</script>&b='x'`)
    expect(page.startsWith('data:text/html;charset=utf-8,')).toBe(true)
    const html = decodeURIComponent(page.slice(page.indexOf(',') + 1))
    expect(html).toContain('can’t reach tickets'); expect(html).toContain('try again')
    expect(html).toContain(`default-src 'none'`)
    expect(html).not.toMatch(/<script/i); expect(html).not.toMatch(/\son\w+=/i)
    // the address cannot break out of its link: there is one link, and nothing in it is a quote or a bracket
    expect(html.match(/<a\b/g)).toHaveLength(1); expect(html.match(/href="([^"]*)"/)![1]).not.toMatch(/[<>'"]/)
    expect(html).toContain('href="https://tickets.example.com/staff?a=&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62;&#38;b=&#39;x&#39;"')
  })
  it('says where the address sent it, when that is another website, instead of staying empty', () => {
    const read = (page: string) => decodeURIComponent(page.slice(page.indexOf(',') + 1))
    const html = read(elsewherePage(`${O}/staff`, 'https://Login.Example.org:8443/sso?next=%2Fstaff&token=secret#x'))
    expect(html).toContain('tickets is somewhere else')
    // the site's name and nothing more of the address: no path, no query
    expect(html).toContain('sends this window on to https://login.example.org:8443, and the window only shows the address from admin, settings.')
    expect(html).not.toContain('token'); expect(html).not.toContain('sso')
    expect(html).toContain(`default-src 'none'`); expect(html).not.toMatch(/<script/i); expect(html).not.toMatch(/\son\w+=/i)
    expect(html.match(/<a\b/g)).toHaveLength(1); expect(html).toContain('href="https://tickets.example.com/staff"')
    // anything that is not a web address is not shown at all
    for (const odd of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///C:/Windows/win.ini', 'ms-settings:privacy', '<img src=x onerror=alert(1)>', '', undefined, null]) {
      const h = read(elsewherePage(`${O}/staff`, odd))
      expect(h, String(odd)).toContain('sends this window on to another website, and')
      expect(h, String(odd)).not.toMatch(/<script|<img|onerror|javascript:|file:|ms-settings/i)
    }
    // a very long name is cut, so the page stays a page
    const long = read(elsewherePage(`${O}/staff`, `https://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.example.org/`))
    expect(long).toContain(`on to https://${'a'.repeat(60)}.${'b'.repeat(51)}, and`); expect(long).not.toContain('cccc')
  })
})

describe('what the screens can ask for', () => {
  const ping = { ok: true, org: 'imagine exhibitions', device: { id: 'dev_1', name: 'booth 1' }, time: '2026-12-27T14:30:00Z' }
  const pack = { id: 'ent_1', label: 'family photo pack', prints: 2, digital: true, qty: 1, used: 0, remaining: 1 }
  const order = { number: '7K4Q-9XWD', buyerName: 'Sam Example', buyerEmail: 'sam@example.com', locale: 'en', exhibition: 'titanic', venue: 'museum of light', visit: { date: null, time: null }, tickets: { total: 2, used: 0 }, status: 'paid' }
  const host = (openTickets?: DesktopHost['openTickets']): DesktopHost =>
    ({ saveDialog: async () => null, openDialog: async () => null, openPath: async () => undefined, autoStart: () => false, info: () => ({ version: '1', screens: 1, displayOpen: false }), ...(openTickets ? { openTickets } : {}) })

  it('opening tickets: only with a usable address, and then the staff page of that address', async () => {
    const opened = vi.fn(async () => undefined)
    const sv = createServices({ dataDir: await tmp(), dslr: [], host: host(opened) })
    try {
      const h = buildHandlers(sv)
      await expect(h[CH.ticketsOpen]()).rejects.toThrow('no tickets address yet. add it in admin, settings, under imagination station.')
      for (const bad of ['http://tickets.example.com', 'file:///C:/x', 'javascript:alert(1)', 'http://localhost.evil.test']) {
        await sv.settings.set({ tickets: { url: bad, deviceToken: '' } })
        await expect(h[CH.ticketsOpen](), bad).rejects.toThrow(/that tickets address can’t be used\. it has to start with https:\/\//)
      }
      expect(opened).not.toHaveBeenCalled()
      // no key is needed to open the window: staff sign in on the page itself
      await sv.settings.set({ tickets: { url: 'https://Tickets.example.com/', deviceToken: '' } })
      await h[CH.ticketsOpen]()
      await sv.settings.set({ tickets: { url: 'localhost:3000', deviceToken: '' } })
      await h[CH.ticketsOpen]()
      expect(opened.mock.calls).toEqual([[{ url: 'https://tickets.example.com/staff', origin: 'https://tickets.example.com' }], [{ url: 'http://localhost:3000/staff', origin: 'http://localhost:3000' }]])
    } finally { sv.stopCleanup() }
  })
  it('a booth without a desktop (tests, headless) opens nothing and does not fail', async () => {
    const sv = createServices({ dataDir: await tmp(), dslr: [] })
    try {
      await sv.settings.set({ tickets: { url: 'https://tickets.example.com', deviceToken: '' } })
      await expect(buildHandlers(sv)[CH.ticketsOpen]()).resolves.toBeUndefined()
    } finally { sv.stopCleanup() }
  })
  it('ping, lookup, redeem and unredeem go to the saved address with the saved key', async () => {
    const calls: { url: string; auth: string; body?: string }[] = []
    const answers: Record<string, unknown> = { '/api/booth/ping': ping, '/api/booth/lookup': { order, packages: [pack] }, '/api/booth/redeem': { redemptionId: 'red_1', package: { ...pack, used: 1, remaining: 0 } }, '/api/booth/unredeem': { package: pack } }
    const ticketsFetch: TicketsFetch = async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization, body: init.body })
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(answers[new URL(url).pathname]) }
    }
    const sv = createServices({ dataDir: await tmp(), dslr: [], ticketsFetch })
    try {
      const h = buildHandlers(sv)
      await expect(h[CH.ticketsPing]()).rejects.toThrow(/no tickets address yet/)
      await expect(h[CH.ticketsLookup]('ABCD')).rejects.toThrow(/no tickets address yet/)
      await sv.settings.set({ tickets: { url: 'https://tickets.example.com', deviceToken: '' } })
      await expect(h[CH.ticketsLookup]('ABCD')).rejects.toThrow(/no key for tickets yet/)
      expect(calls).toEqual([])
      // "test the connection" tries what is typed before it is saved
      expect(await h[CH.ticketsPing]({ deviceToken: KEY })).toEqual(ping)
      await sv.settings.set({ tickets: { deviceToken: KEY } as never })
      expect(await h[CH.ticketsPing]()).toEqual(ping)
      expect(await h[CH.ticketsPing]('nonsense')).toEqual(ping)
      expect(await h[CH.ticketsLookup](' https://tickets.example.com/t/ABCD ')).toEqual({ order, packages: [pack] })
      expect(await h[CH.ticketsRedeem]('ent_1', 'A012')).toEqual({ redemptionId: 'red_1', package: { ...pack, used: 1, remaining: 0 } })
      expect(await h[CH.ticketsUnredeem]('red_1')).toEqual({ package: pack })
      const requestId = expect.any(String) // the booth's own id for each press (see tickets-client.test.ts)
      expect(calls.map(c => [c.url.replace('https://tickets.example.com', ''), c.auth, c.body && JSON.parse(c.body)])).toEqual([
        ['/api/booth/ping', `Bearer ${KEY}`, undefined], ['/api/booth/ping', `Bearer ${KEY}`, undefined], ['/api/booth/ping', `Bearer ${KEY}`, undefined],
        ['/api/booth/lookup', `Bearer ${KEY}`, { code: 'ABCD' }], ['/api/booth/redeem', `Bearer ${KEY}`, { entitlementId: 'ent_1', reference: 'A012', requestId }], ['/api/booth/unredeem', `Bearer ${KEY}`, { redemptionId: 'red_1', requestId }]
      ])
    } finally { sv.stopCleanup() }
  })
  it('the link reaches the photo’s record through the same call the screens use', async () => {
    const sv = createServices({ dataDir: await tmp(), dslr: [] })
    try {
      const h = buildHandlers(sv)
      const s = await h[CH.sessionStart]() as { id: string }
      const link = { order: '7K4Q-9XWD', entitlementId: 'ent_1', redemptionId: 'red_1', label: 'family photo pack', prints: 2, digital: true, at: 5 }
      expect((await h[CH.sessionUpdate](s.id, { prepaid: link }) as { prepaid?: unknown }).prepaid).toEqual(link)
      expect((await h[CH.sessionUpdate](s.id, { prepaid: null }) as { prepaid?: unknown }).prepaid).toBeUndefined()
    } finally { sv.stopCleanup() }
  })
})
