// The headers of the pages: that nothing about them changes while no ad company is let in, where one may run its script once it is,
// and that the hosted site says the same as our own server. Both are built and asked for real.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EXAMPLE_OWNER_PASSWORD } from '../server/config'
import { CLOSED_PAGES, isOpenPage, OPEN_PAGES, pageHeaders, SECURITY_HEADERS, TRACKER_COMPANIES, trackerCompanies, type TrackerCompany } from '../server/lib/headers'
import { startServer, stopPrograms } from './server-process'

const OPEN = ['/', '/e/test-show-testville', '/e/test-show-testville/', '/e/caf%C3%A9', '/thanks', '/thanks/']
/** an order's and a ticket's own address above all: nobody outside may ever see one */
const CLOSED = [
  '/o/Ab3_-token', '/o/Ab3_-token/', '/t/K7QM2XABCDEF', '/t/K7QM2XABCDEF/', '/n/Ab3_-token', '/e/test-show-testville/book', '/e/test-show-testville/book/', '/e/test-show-testville/gift', '/e/test-show-testville/groups',
  '/gift', '/find', '/privacy', '/e', '/e/', '/e//', '/e/a//', '//', '//e/a', '//thanks', '/thanks/x', '/thanksgiving', '/index.html', '/nothing-here',
  '/admin', '/admin/marketing/links', '/staff', '/door', '/kiosk',
]
/** what every page said before there were marketing links, word for word */
const BEFORE = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
}
const NOW = { ...BEFORE, 'referrer-policy': 'no-referrer' }
/** a policy by its parts: { "img-src": ["'self'", "data:", …] } */
const parts = (headers: Record<string, string>) => Object.fromEntries(headers['content-security-policy'].split('; ').map(p => { const [name, ...allowed] = p.split(' '); return [name, allowed] }))

describe('which pages may let a company in', () => {
  it('are the front page, an exhibition\'s own and the one after paying; no address is both, and none is neither', () => {
    for (const path of OPEN) expect(isOpenPage(path), path).toBe(true)
    for (const path of CLOSED) expect(isOpenPage(path), path).toBe(false)
    // the hosted rules read the same two patterns, and do not look at capital letters
    for (const flags of ['', 'i']) for (const path of [...OPEN, ...CLOSED, '/E/Show', '/Thanks', '/O/x', '/api/config', '/api/orders/Ab3_-token', '/assets/app.js', '/go/K7QM2X']) {
      expect([OPEN_PAGES, CLOSED_PAGES].filter(p => new RegExp(p, flags).test(path)), `${path} ${flags}`).toHaveLength(1)
    }
  })

  it('all say what they always said while none is let in, and one thing more: no site learns which address somebody came from', () => {
    expect(SECURITY_HEADERS).toEqual(NOW)
    for (const path of [...OPEN, ...CLOSED]) expect(pageHeaders(path, []), path).toEqual(NOW)
  })

  it('and a company gets its own addresses there and nothing else', () => {
    const usual = parts(BEFORE), all: Record<string, string[]>[] = []
    for (const company of TRACKER_COMPANIES) {
      const headers = pageHeaders('/thanks', [company]), p = parts(headers)
      expect({ ...headers, 'content-security-policy': '' }).toEqual({ ...NOW, 'content-security-policy': '' })
      for (const [name, allowed] of Object.entries(p)) {
        // everything allowed before still is, in the same place
        const before = usual[name] ?? ["'self'"], more = allowed.slice(before.length)
        expect(allowed.slice(0, before.length), name).toEqual(before)
        if (['script-src', 'img-src', 'connect-src'].includes(name)) expect(more.length, `${company} ${name}`).toBeGreaterThan(0)
        else if (name !== 'frame-src') expect(more, `${company} ${name}`).toEqual([])
        // named one by one: never every site, never a script written into the page
        for (const host of more) expect(host, name).toMatch(name === 'frame-src' ? /^(https:\/\/[a-z0-9.-]+\.[a-z]+|bytedance:|sslocal:)$/ : /^https:\/\/(\*\.)?([a-z0-9-]+\.)+[a-z]+$/)
      }
      all.push(p)
    }
    const every = parts(pageHeaders('/', TRACKER_COMPANIES))
    for (const p of all) for (const [name, allowed] of Object.entries(p)) expect(every[name], name).toEqual(expect.arrayContaining(allowed))
    for (const path of CLOSED) expect(pageHeaders(path, TRACKER_COMPANIES), path).toEqual(NOW)
  })

  it('and the setting names the companies in any order, with or without spaces and capital letters', () => {
    expect([undefined, '', ' , ', 'google', ' Meta,google ', 'tiktok,tiktok', 'google,meta,tiktok'].map(trackerCompanies)).toEqual([[], [], [], ['google'], ['google', 'meta'], ['tiktok'], ['google', 'meta', 'tiktok']])
    expect(['bing', 'google meta', 'google;meta', 'true', '*'].map(trackerCompanies)).toEqual([null, null, null, null, null])
  })
})

describe('what is really sent', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  let dir = ''
  const ports: Record<string, number> = {}
  /** none, and two companies: "" is how the setting is written when nobody is let in */
  const SETTINGS: Record<string, TrackerCompany[]> = { '': [], 'meta, google': ['google', 'meta'] }

  const ask = (port: number, path: string): Promise<{ status: number; headers: Record<string, any> }> => new Promise((done, fail) => {
    request({ host: '127.0.0.1', port, path, agent: false, headers: { host: `localhost:${port}` } }, res => { res.resume().on('end', () => done({ status: res.statusCode!, headers: res.headers })).on('error', fail) }).on('error', fail).end()
  })
  const some = (headers: Record<string, any>) => Object.fromEntries(Object.keys(NOW).map(k => [k, headers[k]]))

  beforeAll(async () => {
    mkdirSync(join(root, '.data'), { recursive: true })
    dir = mkdtempSync(join(root, '.data', 'test-headers-'))
    for (const part of ['server', 'shared', 'scripts']) symlinkSync(join(root, part), join(dir, part))
    for (const folder of ['dist/assets', 'dist/exhibits']) mkdirSync(join(dir, folder), { recursive: true })
    writeFileSync(join(dir, 'dist/index.html'), '<!doctype html><title>the app</title>')
    writeFileSync(join(dir, 'dist/assets/app-1a2b3c.js'), 'export {}')
    execFileSync(process.execPath, ['scripts/build-server.mjs'], { cwd: dir })
    await Promise.all(Object.keys(SETTINGS).map(async (setting, i) => {
      const server = await startServer(['dist-server/node.mjs'], { DATA_DIR: `db-${i}`, OWNER_EMAIL: 'owner@example.test', OWNER_PASSWORD: EXAMPLE_OWNER_PASSWORD, SEED_EXAMPLES: 'false', AD_TRACKERS: setting }, dir)
      expect(await server.started, server.said()).toBe(true)
      ports[setting] = server.port
    }))
  }, 60_000)
  afterAll(async () => {
    await stopPrograms()
    rmSync(dir, { recursive: true, force: true })
  })

  it('by our own server is what each page is meant to say', async () => {
    for (const [setting, companies] of Object.entries(SETTINGS)) for (const path of [...OPEN, ...CLOSED, '/assets/app-1a2b3c.js', '/assets/gone.js', '/exhibits/gone.webp']) {
      const got = await ask(ports[setting], path)
      expect(some(got.headers), `"${setting}" ${path}`).toEqual(pageHeaders(path, companies))
    }
    // and whatever is no page keeps the address before it to itself as well
    for (const path of ['/api/config', '/api/nothing', '/api/orders/x', '/api/%E0%A4%A', '/go/K7QM2X', '/go/%E0%A4%A']) expect((await ask(ports['meta, google'], path)).headers, path).toMatchObject({ 'referrer-policy': 'no-referrer' })
  })

  it('by the hosted site is the same', () => {
    for (const [setting, companies] of Object.entries(SETTINGS)) {
      const made = spawnSync(process.execPath, ['scripts/build-vercel.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PUBLIC_URL: 'https://tickets.example.com', VERCEL_CLOSED_HOSTS: '', AD_TRACKERS: setting } })
      expect(made.status, made.stderr).toBe(0)
      const { routes } = JSON.parse(readFileSync(join(dir, '.vercel/output/config.json'), 'utf8')) as { routes: { src?: string; continue?: boolean; headers?: Record<string, string> }[] }
      for (const path of [...OPEN, ...CLOSED, '/assets/app-1a2b3c.js', '/api/config', '/go/K7QM2X']) {
        const got = Object.assign({}, ...routes.filter(r => r.src && r.headers && r.continue && new RegExp(`^${r.src}$`).test(path)).map(r => r.headers))
        expect(some(got), `"${setting}" ${path}`).toEqual(pageHeaders(path, companies))
      }
    }
  })
})
