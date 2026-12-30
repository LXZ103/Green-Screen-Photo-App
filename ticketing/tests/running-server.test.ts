// The server as a process of its own: the bundle "npm start" runs is built, started, asked, stopped and killed for real, each time with
// its own port and data folder. Also the lock on the embedded database, "npm run db:setup" and what is laid out for Vercel.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app'
import { EXAMPLE_OWNER_PASSWORD, loadConfig } from '../server/config'
import { openDb, sql } from '../server/db/index'
import { queueEmail } from '../server/domain/emails'
import { handOut } from '../server/node'
import { startProgram, startServer, stopPrograms, type Server } from './server-process'

const root = fileURLToPath(new URL('..', import.meta.url))
/** a folder that looks like this one after "npm run build", with a very small web app in it */
let dir = ''

const BUILT = ['dist-server/node.mjs']
const run = (args: string[], env: Record<string, string>, cwd = dir) => startProgram(args, env, cwd)
/** the built server on a port of its own */
const serve = (env: Parameters<typeof startServer>[1], args = BUILT, cwd = dir) => startServer(args, env, cwd)
const EXAMPLE = { OWNER_EMAIL: 'owner@example.test', OWNER_PASSWORD: EXAMPLE_OWNER_PASSWORD, SEED_EXAMPLES: 'false' }
const OWN = { OWNER_EMAIL: 'owner@example.test', OWNER_PASSWORD: 'a-long-test-password', SEED_EXAMPLES: 'false' }

/** one request with exactly this address and these headers, nothing tidied on the way */
const ask = (port: number, path: string, opts: { method?: string; headers?: Record<string, string>; body?: unknown; host?: string } = {}): Promise<{ status: number; headers: Record<string, any>; text: string }> => new Promise((done, fail) => {
  const req = request({ host: opts.host ?? '127.0.0.1', port, path, method: opts.method ?? 'GET', agent: false, headers: { host: `localhost:${port}`, ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }), ...opts.headers } }, res => {
    let text = ''
    res.on('data', c => { text += c }).on('end', () => done({ status: res.statusCode!, headers: res.headers, text })).on('error', fail)
  })
  req.on('error', fail).end(opts.body === undefined ? undefined : JSON.stringify(opts.body))
})
const signIn = (port: number, password: string, headers: Record<string, string> = {}) => ask(port, '/api/auth/login', { method: 'POST', headers, body: { email: 'owner@example.test', password } })

beforeAll(() => {
  mkdirSync(join(root, '.data'), { recursive: true })
  dir = mkdtempSync(join(root, '.data', 'test-running-'))
  for (const part of ['server', 'shared', 'scripts']) symlinkSync(join(root, part), join(dir, part))
  for (const folder of ['dist/assets', 'dist/exhibits', 'dist-old']) mkdirSync(join(dir, folder), { recursive: true })
  writeFileSync(join(dir, 'dist/index.html'), '<!doctype html><title>the app</title>')
  writeFileSync(join(dir, 'dist/assets/app-1a2b3c.js'), 'export {}')
  writeFileSync(join(dir, 'dist/exhibits/hero.webp'), 'picture')
  writeFileSync(join(dir, 'dist-old/notes.txt'), 'not for visitors')
  symlinkSync(join(dir, 'dist-old'), join(dir, 'dist/exhibits/old'))
  execFileSync(process.execPath, ['scripts/build-server.mjs'], { cwd: dir })
})
afterAll(async () => {
  await stopPrograms()
  rmSync(dir, { recursive: true, force: true })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('the built server on one computer, with the example owner', () => {
  let one: Server
  const lock = () => join(dir, 'db-one', 'open.lock')
  beforeAll(async () => {
    one = await serve({ ...EXAMPLE, DATA_DIR: 'db-one' })
    expect(await one.started, one.said()).toBe(true)
  })

  it('is started again on another port when somebody was faster: test files run side by side', async () => {
    const second = await startServer(BUILT, port => ({ ...EXAMPLE, DATA_DIR: 'db-second', PUBLIC_URL: `http://localhost:${port}` }), dir, one.port)
    expect(await second.started, second.said()).toBe(true)
    expect(second.port).not.toBe(one.port)
    expect([(await ask(second.port, '/api/config')).status, (await ask(one.port, '/api/config')).status]).toEqual([200, 200])
    second.kill('SIGTERM')
    expect(await second.ended).toBe(0)
  })

  it('answers this computer only, and refuses the example password when it comes through a proxy or a tunnel', async () => {
    expect((await signIn(one.port, EXAMPLE_OWNER_PASSWORD)).status).toBe(200)
    for (const headers of [{ 'x-forwarded-for': '203.0.113.50' }, { via: '1.1 tunnel' }, { host: 'tickets.example.com' }] as Record<string, string>[]) {
      expect((await signIn(one.port, EXAMPLE_OWNER_PASSWORD, headers)).status, JSON.stringify(headers)).toBe(401)
    }
    const outside = Object.values(networkInterfaces()).flat().find(a => a && !a.internal && a.family === 'IPv4')
    if (outside) await expect(ask(one.port, '/', { host: outside.address })).rejects.toThrow()
    expect(one.said()).toContain('listens on this computer only')
  })

  it('hands out the built pages and nothing from the folders beside them', async () => {
    for (const path of ['/../dist-server/node.mjs', '/..%2fdist-server%2fnode.mjs.map', '/%2e%2e/dist-old/notes.txt', '/exhibits/../../dist-old/notes.txt', '/exhibits/old/notes.txt', '/..%5cdist-old%5cnotes.txt', '/../.env']) {
      const res = await ask(one.port, path)
      expect(res.text, path).not.toMatch(/not for visitors|import|mappings/)
    }
    expect((await ask(one.port, '/exhibits/hero.webp')).text).toBe('picture')
  })

  it('says that a file is gone, and does not let anyone keep a page in its place', async () => {
    const there = await ask(one.port, '/assets/app-1a2b3c.js')
    expect([there.status, there.headers['cache-control'], there.headers['content-type']]).toEqual([200, 'public, max-age=31536000, immutable', 'text/javascript; charset=utf-8'])
    for (const path of ['/assets/orders-0ld0ld.js', '/exhibits/gone.webp', '/logo/', '/fonts/x', '/favicon.ico']) {
      const res = await ask(one.port, path)
      expect([res.status, res.headers['cache-control']], path).toEqual([404, 'no-store'])
      expect(res.text, path).not.toContain('the app')
    }
    // every other address is a page of the app, also one with a stray % or worse in it
    for (const path of ['/', '/e/some-show', '/admin/orders?q=a.b', '/e/50%', '/o/%00', '/o/%E0%A4%A']) {
      const res = await ask(one.port, path)
      expect([res.status, res.headers['cache-control'], res.text.includes('the app')], path).toEqual([200, 'no-cache', true])
    }
  })

  it('closes every file it hands out, also when the visitor is gone before the first byte or in the middle, and says when something else went wrong', async () => {
    const picture = join(dir, 'dist/exhibits/hero.webp'), gone = new PassThrough(), leaves = new PassThrough(), broken = new Writable({ write: (_part, _how, done) => done(new Error('the network cable')) })
    gone.destroy()
    leaves.once('pipe', () => leaves.destroy())
    for (const [visitor, trouble] of [[gone, null], [leaves, null], [new PassThrough().resume(), null], [broken, 'the network cable']] as const) {
      const file = await open(picture)
      expect(await handOut(file, visitor).then(() => null, e => e.message)).toBe(trouble)
      await vi.waitFor(() => expect(file.fd).toBe(-1))
    }
  })

  it('goes on after hundreds of visitors who left before their picture was there', async () => {
    // its memory is cleared up all the time here: that is when a file nobody closed would end it
    const server = await serve({ ...EXAMPLE, DATA_DIR: 'db-left' }, ['--expose-gc', '--import', 'data:text/javascript,setInterval(globalThis.gc,40).unref()', ...BUILT])
    expect(await server.started, server.said()).toBe(true)
    const leave = (ms: number) => new Promise<void>(done => {
      const visitor = connect(server.port, '127.0.0.1', () => visitor.write(`GET /exhibits/hero.webp HTTP/1.1\r\nhost: localhost:${server.port}\r\n\r\n`, () => setTimeout(() => { visitor.destroy(); done() }, ms)))
      visitor.on('error', () => done())
    })
    for (let round = 0; round < 4; round++) { await Promise.all(Array.from({ length: 100 }, (_x, i) => leave(i % 4))); await sleep(120) }
    expect((await ask(server.port, '/exhibits/hero.webp')).text).toBe('picture')
    expect(server.said()).not.toMatch(/garbage|\[server\]/)
    server.kill('SIGTERM')
    expect(await server.ended).toBe(0)
  })

  it('sends a named link on, and tells a newsletter tool that only looks whether it works the same without a body', async () => {
    const got = await ask(one.port, '/go/K7QM2X?gclid=x')
    expect([got.status, got.headers.location, got.headers['cache-control'], got.headers['referrer-policy'], got.text]).toEqual([302, '/', 'no-store', 'no-referrer', ''])
    expect((await ask(one.port, '/GO/K7QM2X')).status).toBe(302)   // typed off a poster in capitals it is a link too, and no page of the shop
    // everything the server writes, as it comes over the line
    const line = await new Promise<string>((done, fail) => {
      let all = ''
      connect(one.port, '127.0.0.1').on('data', c => { all += c }).on('end', () => done(all)).on('error', fail).write(`HEAD /go/K7QM2X HTTP/1.1\r\nhost: localhost:${one.port}\r\nconnection: close\r\n\r\n`)
    })
    expect(line).toMatch(/^HTTP\/1\.1 302 /)
    expect(line).toMatch(/\r\nlocation: \/\r\n/i)
    expect(line.indexOf('\r\n\r\n')).toBe(line.length - 4)
    expect((await ask(one.port, '/api/config', { method: 'HEAD' })).status).toBe(405)
  })

  it('goes on while the pages are being built in its folder', async () => {
    renameSync(join(dir, 'dist'), join(dir, 'dist-away'))
    try {
      for (const path of ['/', '/e/some-show', '/assets/app-1a2b3c.js']) expect((await ask(one.port, path)).headers['cache-control'], path).toBe('no-store')
      expect((await ask(one.port, '/')).status).toBe(503)
      expect((await ask(one.port, '/api/config')).status).toBe(200)
    } finally { renameSync(join(dir, 'dist-away'), join(dir, 'dist')) }
    expect((await ask(one.port, '/')).status).toBe(200)
  })

  it('answers a request nobody can read in a few words, and writes nothing about it', async () => {
    const before = one.said()
    expect((await ask(one.port, '/api/config', { headers: { host: 'not a host' } })).status).toBe(400)
    expect((await ask(one.port, '/api/orders/%E0%A4%A')).status).toBe(404)
    expect((await ask(one.port, '/api/quote', { method: 'POST', body: { run: 'x'.repeat(2_600_000) } })).status).toBe(413)
    expect(one.said()).toBe(before)
  })

  it('is alone with its port and its database: a second start and "npm run db:setup" refuse, and say why', async () => {
    const [samePort, sameFolder, setup] = await Promise.all([
      run(BUILT, { ...EXAMPLE, PORT: String(one.port), DATA_DIR: 'db-one' }),
      serve({ ...EXAMPLE, DATA_DIR: join(dir, 'db-one') }),
      run(['--import', 'tsx', 'server/setup.ts'], { ...EXAMPLE, DATA_DIR: 'db-one' }),
    ])
    expect(await Promise.all([samePort.started, sameFolder.started])).toEqual([false, false])
    expect(await Promise.all([samePort.ended, sameFolder.ended, setup.ended])).toEqual([1, 1, 1])
    expect(samePort.said()).toContain(`port ${one.port}`)
    for (const s of [sameFolder, setup]) expect(s.said()).toContain(`is open in another process (${one.pid})`)
    for (const s of [samePort, sameFolder, setup]) expect(s.said()).not.toMatch(/\n\s+at /)   // words, not a stack
    expect(readFileSync(lock(), 'utf8')).toMatch(new RegExp(`^${one.pid} `))
    expect((await ask(one.port, '/api/config')).status).toBe(200)
  })

  it('told to stop, it first answers everyone who is there, then closes the database', async () => {
    const cookie = (await signIn(one.port, EXAMPLE_OWNER_PASSWORD)).headers['set-cookie'][0].split(';')[0]
    const add = (i: number) => {
      const body = JSON.stringify({ name: `Colleague ${i}`, email: `colleague${i}@example.test`, role: 'door', password: 'a-long-test-password' })
      const req = request({ host: '127.0.0.1', port: one.port, path: '/api/admin/staff', method: 'POST', agent: false, headers: { cookie, 'content-type': 'application/json', 'content-length': body.length } })
      const status = new Promise(done => { req.on('response', res => { res.resume().on('end', () => done(res.statusCode)) }).on('error', e => done(e.message)) })
      const connected = new Promise(done => { req.on('socket', socket => socket.on('connect', done)) })
      req.write(body.slice(0, 20))
      return { status, connected, finish: () => req.end(body.slice(20)) }
    }
    // ten requests that have arrived, but not quite: the last of each is sent after the server was told to stop
    const slow = Array.from({ length: 10 }, (_, i) => add(i))
    await sleep(400)
    // and twenty that have only just been connected, more than a server takes in at a time
    const late = Array.from({ length: 20 }, (_, i) => add(100 + i))
    for (const r of late) r.finish()
    await Promise.all(late.map(r => r.connected))
    one.kill('SIGTERM'); one.kill('SIGINT')   // ctrl-C often arrives twice
    await sleep(100)
    for (const r of slow) r.finish()
    expect(await Promise.all(late.map(r => r.status))).toEqual(Array(20).fill(200))
    expect(await Promise.all(slow.map(r => r.status))).toEqual(Array(10).fill(200))
    expect(await one.ended).toBe(0)
    expect(existsSync(lock())).toBe(false)
  })

  it('starts again after it was killed, and of two starts at the same moment only one gets in', async () => {
    const killed = await serve({ ...EXAMPLE, DATA_DIR: 'db-one' })
    expect(await killed.started, killed.said()).toBe(true)
    killed.kill('SIGKILL')
    await killed.ended
    expect(existsSync(lock())).toBe(true)
    const two = await Promise.all([serve({ ...EXAMPLE, DATA_DIR: 'db-one' }), serve({ ...EXAMPLE, DATA_DIR: 'db-one' })])
    const got = await Promise.all(two.map(s => s.started))
    expect(got.filter(Boolean), two.map(s => s.said()).join('\n')).toHaveLength(1)
    const winner = two[got.indexOf(true)]
    expect((await signIn(winner.port, EXAMPLE_OWNER_PASSWORD)).status).toBe(200)
    winner.kill('SIGTERM')
    expect(await winner.ended).toBe(0)
  })
})

describe('a server other devices can reach', () => {
  it('does not start without the address links are made from, and leaves an empty database empty', async () => {
    const env = { ...OWN, SEED_EXAMPLES: 'true', DATA_DIR: 'db-open' }
    const without = await serve(env)
    expect(await without.ended).toBe(1)
    expect(without.said()).toContain('PUBLIC_URL is not set')
    const db = await openDb({ dataDir: join(dir, 'db-open') })
    expect(await db.query(sql`select table_name from information_schema.tables where table_schema = 'public'`)).toEqual([])
    await db.close()

    const open = await serve({ ...env, SEED_EXAMPLES: 'false', PUBLIC_URL: 'https://tickets.example.com' })
    expect(await open.started, open.said()).toBe(true)
    const outside = Object.values(networkInterfaces()).flat().find(a => a && !a.internal && a.family === 'IPv4')
    if (outside) expect((await ask(open.port, '/', { host: outside.address })).status).toBe(200)
    open.kill('SIGTERM')
    expect(await open.ended).toBe(0)
  })

  it('does not start with a setting that makes no sense either', async () => {
    const wrong = run(BUILT, { ...EXAMPLE, PORT: 'abc', PRACTICE_MODE: 'maybe', DATA_DIR: 'db-wrong' })
    expect(await wrong.ended).toBe(1)
    expect(wrong.said()).toContain('PORT is "abc"'); expect(wrong.said()).toContain('PRACTICE_MODE is "maybe"')
    expect(existsSync(join(dir, 'db-wrong'))).toBe(false)
  })

  it('makes no first owner with a password shorter than anybody else’s, and says why: at the start and at "npm run db:setup"', async () => {
    const env = { ...OWN, OWNER_PASSWORD: 'nine-char', DATA_DIR: 'db-short' }
    for (const s of [await serve({ ...env, PUBLIC_URL: 'https://tickets.example.com' }), run(['--import', 'tsx', 'server/setup.ts'], env)]) {
      expect(await s.ended, s.said()).toBe(1)
      expect(s.said()).toContain('OWNER_PASSWORD is too short: use at least 10 characters')
      expect(s.said()).not.toContain('nine-char')
    }
    expect(existsSync(join(dir, 'db-short'))).toBe(false)
  })
})

describe('a server with a sending service', () => {
  it('sends what was still waiting without being asked, and told to stop it first hears the service out', async () => {
    const dataDir = join(dir, 'db-mail')
    const before = await openDb({ dataDir })
    const org = await createApp(before, loadConfig(OWN)).ready()
    await queueEmail(before, org, { to: 'guest@example.test', subject: 'your tickets', html: '<p>x</p>', text: 'x', kind: 'confirmation' })
    await before.close()
    // the service, inside the server's own process: it takes its time, and nothing leaves this computer
    writeFileSync(join(dir, 'service.mjs'), `
      import { appendFileSync } from 'node:fs'
      globalThis.fetch = async (_url, init) => {
        appendFileSync('handed.txt', JSON.parse(init.body).to[0])
        await new Promise(done => setTimeout(done, 700))
        return new Response('{}')
      }`)
    const server = await serve(port => ({ ...OWN, DATA_DIR: 'db-mail', PUBLIC_URL: `http://localhost:${port}`, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 'not-a-real-key', EMAIL_FROM: 'tickets@example.test' }), ['--import', './service.mjs', ...BUILT])
    expect(await server.started, server.said()).toBe(true)
    await vi.waitFor(() => expect(readFileSync(join(dir, 'handed.txt'), 'utf8')).toBe('guest@example.test'), 10_000)
    server.kill('SIGTERM')
    expect(await server.ended, server.said()).toBe(0)
    const after = await openDb({ dataDir })
    expect(await after.query(sql`select status, error from emails`)).toEqual([{ status: 'sent', error: null }])
    await after.close()
  })
})

describe('started from the source code', () => {
  const inFolder = (name: string, files: Record<string, string>) => {
    mkdirSync(join(dir, name))
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, name, file), text)
    return join(dir, name)
  }

  it('"npm run dev" works with nothing set, for this computer only', async () => {
    const cwd = inFolder('dev', { '.env.example': readFileSync(join(root, '.env.example'), 'utf8').replace('SEED_EXAMPLES=true', 'SEED_EXAMPLES=false') })
    const dev = await serve({}, ['--import', 'tsx', join(root, 'server/node.ts')], cwd)
    expect(await dev.started, dev.said()).toBe(true)
    expect((await signIn(dev.port, EXAMPLE_OWNER_PASSWORD)).status).toBe(200)
    dev.kill('SIGTERM')
    expect(await dev.ended).toBe(0)
  })

  it('"npm run db:setup" reads .env as the server does, and says what it is about to do', async () => {
    const cwd = inFolder('setup', {
      '.env': 'SEED_EXAMPLES=false\nOWNER_EMAIL=me@example.test\nOWNER_PASSWORD="a-long-test-password"\nDATA_DIR=my-db\n',
      'other.env': 'SEED_EXAMPLES=false\nDATA_DIR=other-db\n',
    })
    const setup = run(['--import', 'tsx', join(root, 'server/setup.ts')], {}, cwd)
    expect(await setup.ended, setup.said()).toBe(0)
    expect(setup.said()).toMatch(/^setting up: own database in my-db\n.*examples: no.*me@example\.test/)
    expect(setup.said()).toContain('exhibitions 0 · runs 0 · staff 1 · orders 0')
    expect(setup.said()).not.toContain('a-long-test-password')
    // a file named on the command line is meant instead of .env: nothing from this computer's own settings gets mixed in
    const other = run(['--env-file=other.env', '--import', 'tsx', join(root, 'server/setup.ts')], {}, cwd)
    expect(await other.ended, other.said()).toBe(0)
    expect(other.said()).toContain('own database in other-db')
    expect(other.said()).toContain('staff 0')
  })
})

describe('the folder of the embedded database', () => {
  const folder = (name: string, lock?: string) => {
    mkdirSync(join(dir, name), { recursive: true })
    if (lock !== undefined) writeFileSync(join(dir, name, 'open.lock'), lock)
    return join(dir, name)
  }

  it('is open in one place at a time', async () => {
    const dataDir = folder('one-place')
    const first = await openDb({ dataDir })
    await expect(openDb({ dataDir })).rejects.toThrow(/is open in another process .* only one at a time/)
    await first.close()
    await (await openDb({ dataDir })).close()
    expect(existsSync(join(dataDir, 'open.lock'))).toBe(false)
  })

  it('is taken over from a process that no longer runs, also when its id belongs to another program by now or was never written', async () => {
    const gone = execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }).trim()
    const locks: Record<string, string> = { gone: `${gone} 1`, empty: '', ...(['linux', 'darwin'].includes(process.platform) ? { reused: `${process.ppid} 1`, 'same-id': `${process.pid} 1` } : {}) }
    await Promise.all(Object.entries(locks).map(async ([name, lock]) => (await openDb({ dataDir: folder(`left-${name}`, lock) })).close()))
  })
})

describe('what is laid out for Vercel', () => {
  const out = () => join(dir, '.vercel/output')
  const CLOSED = 'project.vercel.example'
  const layOut = (env: Record<string, string>) => spawnSync(process.execPath, ['scripts/build-vercel.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PUBLIC_URL: 'https://tickets.example.com', VERCEL_CLOSED_HOSTS: CLOSED, ...env } })
  beforeAll(() => { const built = layOut({}); expect(built.status, built.stderr).toBe(0) })

  /** what an address gets, reading the routes from top to bottom: headers add up (the last one wins) until a route or a file ends it */
  function visit(path: string, from: { host?: string; agent?: string } = {}): { status: number; file: string; cache?: string } {
    const { routes } = JSON.parse(readFileSync(join(out(), 'config.json'), 'utf8')) as { routes: { src?: string; has?: { type: string; key?: string; value: string }[]; handle?: string; dest?: string; status?: number; continue?: boolean; headers?: Record<string, string> }[] }
    const headers: Record<string, string> = {}
    const says = (h: { type: string; key?: string; value: string }) => new RegExp(`^${h.value}$`).test((h.type === 'host' ? from.host : h.key === 'user-agent' ? from.agent : undefined) ?? '')
    for (const r of routes) {
      if (r.handle === 'filesystem') { const file = join(out(), 'static', path); if (existsSync(file) && statSync(file).isFile()) return { status: 200, file: path, cache: headers['cache-control'] } }
      if (!r.src || !new RegExp(`^${r.src}$`).test(path) || !(r.has ?? []).every(says)) continue
      Object.assign(headers, r.headers)
      if (!r.continue) return { status: r.status ?? 200, file: r.dest!, cache: headers['cache-control'] }
    }
    throw new Error(`nothing answers ${path}`)
  }

  it('a script that is gone is a 404 nobody keeps, and every page address still shows the app', () => {
    expect(visit('/assets/app-1a2b3c.js')).toEqual({ status: 200, file: '/assets/app-1a2b3c.js', cache: 'public, max-age=31536000, immutable' })
    expect(visit('/exhibits/hero.webp')).toMatchObject({ status: 200, cache: 'public, max-age=86400' })
    for (const path of ['/assets/orders-0ld0ld.js', '/exhibits/gone.webp', '/logo/gone.svg', '/fonts/gone.woff2']) {
      const got = visit(path)
      expect(got, path).toMatchObject({ status: 404, cache: 'no-store' })
      expect(readdirSync(join(out(), 'static')), path).toContain(got.file.slice(1))
    }
    for (const path of ['/', '/e/some-show/and-more', '/admin/orders']) expect(visit(path), path).toEqual({ status: 200, file: '/index.html', cache: undefined })
    // a show's own pages come from the function: only the database knows how a shared link to one looks
    for (const path of ['/api/config', '/e/some-show', '/e/some-show/book']) expect(visit(path), path).toEqual({ status: 200, file: '/api', cache: undefined })
  })

  it('once a day Vercel asks for the emails that are still waiting, and once for fever\'s sales, and gets through at an address that is closed to everybody else', () => {
    const { crons } = JSON.parse(readFileSync(join(out(), 'config.json'), 'utf8')) as { crons: { path: string; schedule: string }[] }
    expect(crons.map(c => c.path)).toEqual(['/api/cron/emails', '/api/cron/fever'])
    for (const { path, schedule } of crons) {
      // a minute and an hour, and nothing else: the free plan refuses to publish a site that asks more than once a day
      expect(schedule, path).toMatch(/^\d+ \d+ \* \* \*$/)
      for (const host of [CLOSED, 'tickets.example.com']) expect(visit(path, { host, agent: 'vercel-cron/1.0' }).file, path).toBe('/api')
    }
    for (const path of [...crons.map(c => c.path), '/', '/e/some-show', '/api/config', '/go/K7QM2X']) expect(visit(path, { host: CLOSED, agent: 'a browser' }), path).toMatchObject({ status: 404, file: '/_closed.txt' })
    // the sales of a day can take fever a while: more than the ten seconds a function gets by itself
    expect(JSON.parse(readFileSync(join(out(), 'functions/api.func/.vc-config.json'), 'utf8')).maxDuration).toBe(60)
  })

  it('a named link reaches the function like the API does, and a page that only sounds like one does not', () => {
    for (const path of ['/go/K7QM2X', '/go/K7QM2X/fever', '/api/from']) expect(visit(path), path).toMatchObject({ status: 200, file: '/api' })
    for (const path of ['/go', '/gone/for/good']) expect(visit(path), path).toMatchObject({ status: 200, file: '/index.html' })
  })

  it('is not made at all when its links would lead nowhere, or when it would let in a company we do not know', () => {
    const before = statSync(join(out(), 'config.json')).mtimeMs
    for (const [env, why] of [[{ PUBLIC_URL: '' }, 'PUBLIC_URL is not set.'], [{ PUBLIC_URL: 'tickets.example.com' }, 'PUBLIC_URL is "tickets.example.com".'], [{ PUBLIC_URL: 'https://tickets.example.com/shop' }, 'with nothing after it'],
      [{ PUBLIC_URL: `https://${CLOSED.toUpperCase()}/` }, 'an address that VERCEL_CLOSED_HOSTS closes'], [{ AD_TRACKERS: 'google, bing' }, 'AD_TRACKERS is "google, bing"']] as [Record<string, string>, string][]) {
      const made = layOut(env)
      expect(made.status, why).toBe(1)
      expect(made.stderr, why).toContain(why)
    }
    expect(statSync(join(out(), 'config.json')).mtimeMs).toBe(before)
  })

  it('the function loads, and says in its log what it is missing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const [k, v] of Object.entries({ VERCEL: '1', PUBLIC_URL: 'https://tickets.example.com', DATABASE_URL: '', OWNER_PASSWORD: '', EMAIL_PROVIDER: '' })) vi.stubEnv(k, v)
    const handler = createRequire(import.meta.url)(join(out(), 'functions/api.func/index.js')) as (req: unknown, res: unknown) => Promise<void>
    const res = { headersSent: false, statusCode: 200, body: '', setHeader() {}, end(text: string) { this.body = text } }
    await handler({ method: 'GET', url: '/api/config', headers: { host: 'tickets.example.com' }, socket: {} }, res)
    expect(res.statusCode).toBe(500)
    expect(JSON.parse(res.body).error.code).toBe('server')
    expect(log.mock.calls.flat().join(' ')).toContain('DATABASE_URL is not set')
    // a show's page is there all the same
    await handler({ method: 'GET', url: '/e/some-show?l=K7QM2X', headers: { host: 'tickets.example.com' }, socket: {} }, res)
    expect([res.statusCode, res.body]).toEqual([200, readFileSync(join(out(), 'static/index.html'), 'utf8')])
  })
})
