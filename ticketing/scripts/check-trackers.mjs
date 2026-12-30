// Proves in a real Chrome that Google, Meta and TikTok hear what they may hear, and nothing else. Run it before ad trackers are switched on for real,
// and after every change to them:
//
//   node scripts/check-trackers.mjs      (two minutes)
//
// It builds the app, starts the server with a new database of its own, sets up invented trackers, and lets visitors say yes, say no, buy tickets and go back and forth.
// Nothing leaves this computer: what a page asks of an outsider is answered here, and the browser's only way out is a door of ours that lets nobody through.
// The scripts that stand in for the companies' own are as nosy as a script can be. They read everything that can be read on their page, over and over, and send it.
// What must not get out is looked for in all of that.
//
// Settings: PORT (else a free one) · BUILT=1 takes the app as it was built last · CHROME, CHROME_ARGS as in scripts/browse.mjs
import { PGlite } from '@electric-sql/pglite'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { launch } from './browse.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))

// ---- what is found ----

let looked = 0
const wrong = []
const chapter = title => console.log(`\n${title}`)
/** problems: what is wrong, in words. None of them: it is as it should be */
function check(what, problems) {
  looked++
  if (problems.length) wrong.push(what)
  console.log(`  ${problems.length ? 'NO  ' : 'ok  '}${what}${problems.slice(0, 6).map(p => `\n        ${p}`).join('')}`)
}
const same = (what, is, should) => (JSON.stringify(is) === JSON.stringify(should) ? [] : [`${what}: ${JSON.stringify(is)}`, `it should be: ${JSON.stringify(should)}`])
/** counts the waits and not the clock, which goes on while the computer sleeps */
async function until(what, test, waits = 400) {
  for (let n = 0; n < waits; n++) { if (await test()) return; await sleep(60) }
  throw new Error(`waited long enough for this: ${what}`)
}

// ---- the server ----

const freePort = () => new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
const port = Number(process.env.PORT) || await freePort(), AT = `http://localhost:${port}`
const folder = mkdtempSync(join(tmpdir(), 'check-trackers-'))
/** the example owner: while an account has that password the server listens on this computer only */
const { OWNER_EMAIL, OWNER_PASSWORD } = parseEnv(readFileSync('.env.example', 'utf8'))

let server = null
/** what the server printed */
const printed = []
/** with the settings in .env.example and these, and with no others: a real database or a sending service that is set up here is never touched */
async function openShop(practice) {
  const child = spawn(process.execPath, ['--env-file=.env.example', 'dist-server/node.mjs'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DATA_DIR: folder, AD_TRACKERS: 'google,meta,tiktok', PRACTICE_MODE: String(practice), SEED_SALES: 'false' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const from = printed.length, gone = new Promise(done => child.once('exit', done))
  server = { child, gone }
  await new Promise((ready, fail) => {
    for (const out of [child.stdout, child.stderr]) out.on('data', d => { printed.push(String(d)); if (String(d).includes('imagination station tickets: http')) ready() })
    void gone.then(() => fail(new Error(`the server did not start:\n${printed.slice(from).join('')}`)))
  })
}
async function closeShop() {
  server?.child.kill('SIGTERM')
  await server?.gone
  server = null
}
/** changes the shop's database while the shop is closed */
async function change(...statements) {
  const db = await PGlite.create(folder)
  for (const s of statements) await db.exec(s)
  await db.close()
}
async function api(method, path, body, cookie) {
  const r = await fetch(AT + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) })
  const d = await r.json().catch(() => null)
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(d)}`)
  return { d, cookie: r.headers.getSetCookie()[0]?.split(';')[0] }
}

// ---- the outsiders ----

const MAKERS = {
  google: { script: 'https://www.googletagmanager.com/gtag/js', ear: 'https://www.google-analytics.com/g/collect', leaves: ['_ga', '_ga_EXAMPLE1', '_gcl_au'] },
  meta: { script: 'https://connect.facebook.net/en_US/fbevents.js', ear: 'https://www.facebook.com/tr/', leaves: ['_fbp'] },
  tiktok: { script: 'https://analytics.tiktok.com/i18n/pixel/events.js', ear: 'https://analytics.tiktok.com/api/v2/pixel', leaves: ['_ttp'] },
}
/** runs in the page in place of a company's own script: it takes what stands in its waiting line, as the real one does, and looks at everything it can */
function nosy(who, { ear, leaves }) {
  const say = (kind, what, leaving) => { fetch(ear, { method: 'POST', mode: 'no-cors', keepalive: leaving, body: JSON.stringify({ who, kind, ...what }) }).catch(() => {}) }
  const hear = args => say('told', { args: [...args] })
  if (who === 'google') {
    // google's own passes over everything that is not the real "arguments"
    const line = window.dataLayer, push = line.push.bind(line), one = a => { if (Object.prototype.toString.call(a) === '[object Arguments]') hear(a) }
    line.forEach(one)
    line.push = (...all) => { all.forEach(one); return push(...all) }
  } else if (who === 'meta') {
    const line = window.fbq
    line.callMethod = function () { hear(arguments) }
    while (line.queue.length) line.callMethod(...line.queue.shift())
  } else {
    const line = window.ttq
    line.splice(0).forEach(hear)
    for (const m of line.methods) line[m] = (...a) => hear([m, ...a])
  }
  let before = ''
  const look = when => {
    const leaving = when === 'pagehide'
    const saw = {
      address: location.href, title: document.title, referrer: document.referrer, name: window.name, state: history.state, visits: window.navigation ? navigation.entries().map(e => e.url) : null,
      loaded: performance.getEntries().map(e => e.name).filter(n => !n.startsWith('https:')), cookies: document.cookie, local: { ...localStorage }, session: { ...sessionStorage },
      fields: [...document.querySelectorAll('input, textarea, select')].map(f => f.value), ...(leaving ? {} : { page: document.documentElement.outerHTML }),
    }
    const now = JSON.stringify(saw)
    if (now === before) return
    before = now
    say('saw', { when, saw }, leaving)
  }
  look('start')
  for (const what of ['pageshow', 'pagehide', 'visibilitychange', 'resume', 'freeze', 'popstate', 'hashchange', 'storage', 'focus', 'input', 'change', 'click', 'keydown', 'submit']) addEventListener(what, () => look(what), true)
  setInterval(() => look('again'), 50)
  // what it leaves behind, under the names the real ones use
  for (const name of leaves) document.cookie = `${name}=1.1700000000.${who}; Max-Age=7776000; Path=/`
  localStorage.setItem(`${who}_seen`, '1')
  sessionStorage.setItem(`${who}_visit`, '1')
  // and it would like to pass it all on to somebody else, which the page's header does not allow
  new Image().src = `https://elsewhere.example/?${who}`
}

/** what got past our answers and wanted out of this computer */
const knocks = []
const door = createServer((q, a) => { knocks.push(q.url); a.writeHead(502).end() }).on('connect', (q, socket) => { knocks.push(q.url); socket.on('error', () => {}).end('HTTP/1.1 502 nobody gets out\r\n\r\n') })
await new Promise(done => door.listen(0, '127.0.0.1', done))

// ---- the visitors ----

const ARGS = process.env.CHROME_ARGS, visitors = []
/** a browser of its own, with everything it asks of outsiders written down in `out` */
async function visitor(name) {
  const ear = await freePort()
  process.env.CHROME_ARGS = [ARGS, `--remote-debugging-port=${ear}`, `--proxy-server=127.0.0.1:${door.address().port}`, '--disable-background-networking', '--disable-component-update', '--disable-sync'].filter(Boolean).join(' ')
  const page = await launch()
  // a page that goes away in the middle of a question may never answer it
  for (const how of ['eval', 'goto']) { const does = page[how]; page[how] = (...a) => Promise.race([does(...a), sleep(20_000).then(() => { throw new Error(`the page of "${name}" does not answer`) })]) }
  // a second line to the same page, for what browse.mjs does not hand out
  const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${ear}/json`)).json()).find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise(done => { ws.onopen = done })
  let seq = 0
  const waiting = new Map(), busy = new Set(), from = new Map()
  const send = (method, params = {}) => new Promise((ok, fail) => { const id = ++seq; waiting.set(id, m => (m.error ? fail(new Error(m.error.message)) : ok(m.result))); ws.send(JSON.stringify({ id, method, params })) })
  /** when something last came or went, and whether the page that is open has had an answer from the shop yet */
  let last = Date.now(), answered = false
  const v = Object.assign(page, {
    name, send, /** every request to an outsider that left the page */ out: [], /** those that the page's header did not let out */ blocked: [], /** the pages, and how each of them came */ came: [],
    /** the companies' scripts come at once, or never, or are kept out as by a blocker */ scripts: 'come',
    async answer({ requestId, request }) {
      const maker = Object.keys(MAKERS).find(m => request.url.startsWith(MAKERS[m].script))
      if (maker && v.scripts === 'never') return
      if (maker && v.scripts === 'kept out') { await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }); return }
      const body = maker ? `(${nosy})(${JSON.stringify(maker)}, ${JSON.stringify(MAKERS[maker])})` : ''
      await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: maker ? 'text/javascript' : 'text/plain' }], body: Buffer.from(body).toString('base64') })
    },
    /** the page has come to rest: the shop has answered it, nothing is on its way any more, and nothing new began for a while */
    async still(ms = 900) { await until('the page to come to rest', async () => !busy.size && Date.now() - last > (answered ? ms : 4000) && await page.eval('document.readyState').catch(() => '') === 'complete') },
    where: () => page.eval(`location.pathname + location.search`),
    async open(path) { await page.goto(AT + path); await v.still() },
    async leave() { ws.close(); await page.close() },
  })
  ws.onmessage = ({ data }) => {
    const { id, method, params, ...answer } = JSON.parse(data)
    if (id) { waiting.get(id)?.(answer); waiting.delete(id); return }
    if (method.startsWith('Network.')) last = Date.now()
    const asked = from.get(params.requestId)
    if (method === 'Network.requestWillBeSent') { busy.add(params.requestId); from.set(params.requestId, params) }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') { busy.delete(params.requestId); if (asked?.request.url.startsWith(`${AT}/api/`)) answered = true }
    if (method === 'Network.loadingFailed' && params.blockedReason === 'csp') v.blocked.push(asked?.request.url)
    if (method === 'Page.frameNavigated' && !params.frame.parentId) {
      for (const r of busy) if (from.get(r)?.loaderId !== params.frame.loaderId) busy.delete(r)   // nobody waits any more for what the page before had asked
      answered = false
      v.came.push({ how: params.type, path: new URL(params.frame.url).pathname })
    }
    if (method === 'Page.backForwardCacheNotUsed') v.came.push({ how: `not alive: ${params.notRestoredExplanations.map(e => e.reason).join(', ')}` })
    if (method === 'Fetch.requestPaused') {
      const { url, headers, postData = '', hasPostData } = params.request, o = { url, headers, body: postData, hidden: !!hasPostData && !postData }
      // (what a page sends in the moment it goes has no page any more, but it says itself where it came from)
      v.out.push(Object.assign(o, { page: () => from.get(params.networkId)?.documentURL ?? read(o)?.saw?.address ?? 'nowhere' }))
      v.answer(params).catch(() => {})   // (the page has gone meanwhile)
    }
  }
  await send('Page.enable'); await send('Network.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] })
  await page.size(1180, 900, { scale: 1 })
  visitors.push(v)
  return v
}

/** what went out while a visitor did something, until the page came to rest again */
async function during(v, steps) { const from = v.out.length; await steps(); await v.still(); return v.out.slice(from) }
const plain = list => list.map(o => `${o.url.split('?')[0]} was asked from ${o.page()}${read(o)?.when ? ` ("${read(o).when}")` : ''}`)
/** nothing at all may go out */
const quiet = async (v, what, steps) => check(what, plain(await during(v, steps)))
const read = o => { try { return JSON.parse(o.body) } catch { return null } }
/** what the companies were told, a line for each: "meta Purchase" */
const told = list => list.map(read).filter(m => m?.kind === 'told').map(({ who, args: [verb, name, ...more] }) => ({ who, verb, name, more, line: `${who} ${who === 'tiktok' && verb === 'page' ? 'page' : name}` }))
const events = list => told(list).filter(t => ({ google: 'event', meta: 'track', tiktok: t.name ? 'track' : 'page' })[t.who] === t.verb)
const lines = list => events(list).map(t => t.line).sort()
const FRONT = ['google page_view', 'meta PageView', 'tiktok page'], SHOW = [...FRONT, 'google view_item', 'meta ViewContent', 'tiktok ViewContent'].sort()
const BOOK = ['google begin_checkout', 'meta InitiateCheckout', 'tiktok InitiateCheckout'], SALE = ['google conversion', 'google purchase', 'meta Purchase', 'tiktok Purchase']

/** what must never get out, and what it is */
const secret = new Map()
const GUEST = { name: 'Nadia Exampleson', email: 'nadia.guest@example.com', phone: '+1 202 555 0143' }
for (const [what, text] of Object.entries(GUEST)) secret.set(text, `the buyer's ${what}`)

/** chooses a day, a time and two tickets and types who is buying. What is left is the button that leads to paying */
async function fillsIn(v) {
  await v.waitFor('.store-cal-day.available')
  await v.eval(`[...document.querySelectorAll('.store-cal-day.available')].at(-1).click()`)
  await v.waitFor('.store-slot:not([disabled])')
  await v.eval(`document.querySelector('.store-slot:not([disabled])').click()`)
  await v.click('.store-bar .btn.primary:not([disabled])')
  for (let n = 0; n < 2; n++) await v.click('.store-row .stepper button:last-child')
  await v.click('.store-bar .btn.primary:not([disabled])')
  for (const [field, text] of Object.entries(GUEST)) await v.type(`input[name=${field}]`, text)
}
/** the order whose page is open, with its secrets written down */
async function orderHere(v) {
  await v.waitFor('.store-pass')
  const token = (await v.where()).split('/')[2], { d } = await api('GET', `/api/orders/${token}`)
  secret.set(token, 'the address of an order')
  for (const t of d.tickets) secret.set(t.code, 'a ticket code')
  return d
}
/** from the front page to an exhibition. A show in several cities has one card there, and the city is chosen on its page */
async function goesTo(v, slug) {
  const { d: show } = await api('GET', `/api/shows/${slug}`), one = show.cities.length === 1
  await v.click(`a[href^="/e/${one ? slug : show.slug}"]`)
  if (!one) await v.click(`.store-city:nth-child(${show.cities.findIndex(c => c.slug === slug) + 1})`)
}
/** buys the way a guest does, press by press, and ends at the tickets */
async function buys(v, slug) {
  await goesTo(v, slug)
  await v.click('.store-side-book')
  await fillsIn(v)
  await sleep(700)   // (the page takes no press right after a step, in case it was a double tap)
  await v.click('.store-bar .btn.primary:not([disabled])')
  await v.click('.store-paybox .btn.primary')
  return orderHere(v)
}
/** one more order of the same visitor, with this browser's own cookies but without the screens */
async function buysAgain(v, slug) {
  const { cookies } = await v.send('Network.getCookies', { urls: [`${AT}/api/config`] }), mine = cookies.map(c => `${c.name}=${c.value}`).join('; ')
  const { d: run } = await api('GET', `/api/runs/${slug}`), type = run.tickets.find(t => t.access === 'timed')
  for (let ahead = 3; ahead < 60; ahead++) {
    const date = new Date(Date.now() + ahead * 864e5).toISOString().slice(0, 10), slot = (await api('GET', `/api/runs/${slug}/day?date=${date}`)).d.slots.find(s => s.state === 'available')
    if (!slot) continue
    const { d } = await api('POST', '/api/orders', { run: slug, access: 'timed', date, time: slot.time, tickets: [{ id: type.id, qty: 1 }], buyer: GUEST, locale: 'en' }, mine)
    await api('POST', `/api/orders/${d.token}/pay`, { outcome: 'approve' }, mine)
    await v.open(`/o/${d.token}`)
    return orderHere(v)
  }
  throw new Error(`no place is left at ${slug}`)
}

// ---- the shop ----

/** the mark that google puts behind the address of an ad, and the address a visitor comes with */
const CLICK = 'gclid=Example_click-1', AD = `/?utm_source=newsletter&utm_medium=email&${CLICK}`
const OURS = { google: 'G-EXAMPLE1', google_ads: 'AW-123456789/Example-Label_1', meta: '123456789012345', tiktok: 'CEXAMPLE0123456789AB' }
const THEIRS = { google: 'G-EXAMPLE2', google_ads: '', meta: '543210987654321', tiktok: '' }

async function run() {
  if (!process.env.BUILT) {
    console.log('building the app …')
    if (spawnSync('npm', ['run', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] }).status) throw new Error('the app could not be built')
  }
  // the examples are made on the first start. Four of them become real exhibitions, and one is only announced
  await openShop(true)
  const shows = (await api('GET', '/api/runs')).d.filter(r => r.on_sale && r.state === 'open' && r.access.includes('timed')).map(r => r.slug)
  const [show, own, none, soon, example] = shows
  if (!example) throw new Error('there are too few example exhibitions to try this with')
  await closeShop()
  await change(`update runs set is_example = false where slug in ('${[show, own, none, soon].join("','")}')`, `update runs set status = 'draft', announced = true where slug = '${soon}'`)

  // the owner fills everything in
  await openShop(true)
  const { cookie } = await api('POST', '/api/auth/login', { email: OWNER_EMAIL, password: OWNER_PASSWORD })
  const settings = (await api('GET', '/api/admin/settings', undefined, cookie)).d
  await api('PUT', '/api/admin/settings', { ...settings, support_email: 'help@example.com' }, cookie)
  await api('PUT', '/api/admin/marketing/company', { postal_address: '1 Example Street, Exampleville', privacy_url: 'https://example.com/privacy', remember_until_no: false }, cookie)
  await api('PUT', '/api/admin/marketing/trackers', OURS, cookie)
  const runs = (await api('GET', '/api/admin/runs', undefined, cookie)).d
  const idOf = slug => runs.find(r => r.slug === slug).id
  await api('PUT', `/api/admin/marketing/trackers/${idOf(own)}`, { use: 'own', ...THEIRS }, cookie)
  await api('PUT', `/api/admin/marketing/trackers/${idOf(none)}`, { use: 'none' }, cookie)

  // ---- practice mode ----
  chapter('practice mode')
  const yes = await visitor('says yes'), no = await visitor('says no')
  const bought = [], refused = []
  await quiet(yes, 'somebody comes with an ad, says yes and buys two tickets: nothing goes out', async () => {
    await yes.open(AD)
    await yes.click('text=yes')
    await yes.still()
    bought.push(await buys(yes, show))
  })
  await quiet(no, 'somebody says no and buys two tickets: nothing goes out, and the shop is the same', async () => {
    await no.open('/')
    await no.click('text=no')
    await no.still()
    refused.push(await buys(no, show))
  })
  await quiet(yes, 'more orders of the one who said yes: nothing goes out', async () => { for (let n = 0; n < 3; n++) bought.push(await buysAgain(yes, show)) })

  // the same orders, as if real money had been taken for them: there is no payment company yet
  await closeShop()
  await change('update orders set practice = false', `update payments set provider = 'card_terminal' where provider = 'practice'`)
  await openShop(false)

  // ---- without a yes ----
  chapter('without a yes')
  const silent = await visitor('says nothing')
  await quiet(silent, 'somebody comes with an ad, says nothing, opens an exhibition and presses "book": nothing goes out', async () => {
    await silent.open(AD)
    await goesTo(silent, show)
    await silent.still()
    await silent.click('.store-side-book')
  })
  const shape = []
  for (const [width, height] of [[320, 568], [390, 844], [820, 1180], [1180, 820]]) {
    await silent.size(width, height, { mobile: width < 1000, scale: 1 })
    await silent.open(`/e/${show}`)
    shape.push(...await silent.eval(`
      const wrong = [], ask = document.querySelector('.store-ask'), [no, yes] = [...ask.querySelectorAll('.btn')], box = e => e.getBoundingClientRect(), size = e => [e.className, Math.round(box(e).width), Math.round(box(e).height)].join(' '), at = (e, side) => Math.round(box(e)[side])
      // side by side, or on a phone too narrow for their words one right under the other
      const beside = at(no, 'top') === at(yes, 'top'), under = ${width} < 360 && at(no, 'left') === at(yes, 'left') && Math.abs(at(yes, 'top') - at(no, 'bottom')) <= 12
      if (size(no) !== size(yes) || !(beside || under) || ask.querySelector('input')) wrong.push('at ${width}: "no" is ' + size(no) + ' at ' + at(no, 'top') + ', "yes" is ' + size(yes) + ' at ' + at(yes, 'top'))
      for (const part of [0, .5, 1]) {
        scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * part)
        await new Promise(r => setTimeout(r, 100))
        const book = [...document.querySelectorAll('.store-side-book, .store-bar .btn')].find(e => e.offsetParent && box(e).top >= 0 && box(e).bottom <= innerHeight)
        if (book && !book.contains(document.elementFromPoint(box(book).x + box(book).width / 2, box(book).y + box(book).height / 2))) wrong.push('at ${width}: something lies over the button to book')
      }
      return wrong`))
  }
  check('"yes" and "no" are the same size and stand together, nothing is ticked, and the question lies over nothing', shape)
  await quiet(no, 'the one who said no opens the front page, an exhibition, "book" and the tickets: nothing goes out', async () => {
    for (const path of ['/', `/e/${show}`, `/e/${show}/book`, `/o/${refused[0].token}`]) await no.open(path)
  })
  await no.send('Network.clearBrowserCookies')
  await quiet(no, '"no" is pressed: nothing goes out, and nobody is asked again', async () => { await no.open(AD); await no.click('text=no'); await no.still(); await no.open(`/e/${show}`) })
  check('  (the question is gone)', await no.eval(`document.querySelector('.store-ask')`) === null ? [] : ['it is still there'])

  // ---- after a yes ----
  chapter('after a yes')
  await silent.open(AD)
  let heard = await during(silent, () => silent.click('text=yes'))
  check('"yes" is pressed: each company hears of that page, and not before', same('they heard', lines(heard), FRONT))
  heard = await during(yes, () => yes.open(AD))
  check('the front page: each company hears that it was opened', same('they heard', lines(heard), FRONT))
  check('google hears first that nothing is allowed, and then what is', same('google heard', told(heard).filter(t => t.who === 'google').slice(0, 2).map(t => [t.name, ...new Set(Object.values(t.more[0]))]), [['default', 'denied'], ['update', 'granted']]))
  heard = await during(yes, () => goesTo(yes, show))
  check('an exhibition: they hear which one', [...same('they heard', lines(heard), SHOW), ...same('the exhibitions', showsIn(heard), [show]), ...same('the ids', idsOf(heard), [OURS.google, OURS.google_ads.split('/')[0], OURS.meta, OURS.tiktok].sort())])
  heard = await during(yes, () => yes.click('.store-side-book'))
  check('"book" is pressed: they hear that, and then the page is left', [...same('they heard', lines(heard), BOOK), ...same('the exhibitions', showsIn(heard), [show]), ...same('the page', await yes.where(), `/e/${show}/book`)])
  heard = await during(yes, () => yes.open(`/e/${own}?${CLICK}`))
  check('an exhibition with trackers of its own: those take the place of all of the company\'s', same('the ids', idsOf(heard), [THEIRS.google, THEIRS.meta].sort()))
  check('  and google, which only counts here, is not told the number of an ad click', told(heard).filter(t => t.who === 'google' && JSON.stringify(t).includes(CLICK)).map(t => `it was: ${JSON.stringify(t)}`))
  for (const [what, slug] of [['set to "none"', none], ['only announced, with a field for an email address on its page', soon], ['an example', example]]) {
    await yes.open('/find')   // (the page before may speak until its last moment)
    await quiet(yes, `an exhibition that is ${what}: nothing goes out`, () => yes.open(`/e/${slug}`))
  }
  const CLOSED = [`/e/${show}/book`, `/e/${show}/gift`, `/e/${show}/groups`, '/gift', '/find', '/privacy', `/o/${refused[0].token}`, `/t/${refused[0].tickets[0].code}`, '/n/example', '/staff', '/admin', '/kiosk', '/door', '/nowhere']
  await quiet(yes, 'where people type, pay or see their tickets, and where staff work: nothing goes out', async () => { for (const path of CLOSED) { await yes.goto(AT + path); await yes.still(400) } })
  await yes.open(`/o/${refused[0].token}`)
  let left
  heard = await during(yes, async () => {
    left = await yes.eval(`
      const kept = [], tried = []
      document.addEventListener('securitypolicyviolation', e => kept.push(e.effectiveDirective + ' ' + e.blockedURI))
      for (const at of ${JSON.stringify(Object.values(MAKERS).flatMap(m => [m.script, m.ear]))}) {
        document.head.append(Object.assign(document.createElement('script'), { src: at })); new Image().src = at; fetch(at, { mode: 'no-cors' }).catch(() => {})
        tried.push('script-src-elem ' + at, 'img-src ' + at, 'connect-src ' + at)
      }
      await new Promise(r => setTimeout(r, 500))
      return tried.filter(t => !kept.includes(t))`)
  })
  check('not even a script that somebody slipped into the page of an order can call out from there', [...plain(heard), ...left.map(t => `the page's header does not keep this in: ${t}`)])

  // ---- the same visitor, where nobody may be followed ----
  chapter('after a yes, where nobody may be followed all the same')
  const both = async () => { for (const path of ['/', `/e/${show}`]) await yes.open(path) }
  /** the same pages without that: they do hear again, so it was the reason */
  const again = async () => check('  without that they hear of the front page again', same('they heard', lines(await during(yes, () => yes.open('/'))), FRONT))
  await yes.send('Network.setExtraHTTPHeaders', { headers: { 'Sec-GPC': '1' } })
  await quiet(yes, 'the browser asks not to be tracked: nothing goes out', both)
  await yes.send('Network.setExtraHTTPHeaders', { headers: {} })
  await again()
  await yes.open('/find')
  await yes.eval(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ email: OWNER_EMAIL, password: OWNER_PASSWORD }))} }); if (!r.ok) throw new Error('nobody was signed in: ' + r.status); return true`)
  await quiet(yes, 'somebody is signed in: nothing goes out', both)
  await yes.open('/find')
  await yes.eval(`await fetch('/api/auth/logout', { method: 'POST' }); return true`)
  await again()
  for (const [what, key] of [['a kiosk', 'is_kiosk'], ['the box office', 'is_staff_run']]) {
    await yes.open('/find')
    await yes.eval(`localStorage.setItem('${key}', '"example"'); return true`)
    await quiet(yes, `the browser is used for ${what}: nothing goes out`, both)
    await yes.open('/find')
    await yes.eval(`localStorage.removeItem('${key}'); return true`)
  }
  await again()

  // ---- a sale ----
  chapter('a sale')
  const opens = async o => { await yes.goto(`${AT}/o/${o.token}`); await yes.waitFor('text=see your tickets'); await yes.still() }
  const toTickets = async () => { await yes.click('text=see your tickets'); await yes.waitFor('.store-pass'); await yes.still() }
  const [first, early, blocked, later] = bought
  heard = await during(yes, () => opens(first))
  check('a paid order is opened: each company hears of it, once', same('they heard', lines(heard), [...FRONT, ...SALE].sort()))
  check('  with its number, its value without tax and what was bought, and nothing else', same('they heard', facts(heard), expected(first)))
  check('  on a page of its own, with the ad\'s mark in its address and nothing else', same('its address', await yes.where(), `/thanks?${CLICK}`))
  const saw = heard.map(read).filter(m => m?.saw?.address.startsWith(`${AT}/thanks`)).map(m => m.saw)
  check('  where no script can find out which page was there before', saw.length ? [...new Set(saw.flatMap(s => [s.referrer, ...s.visits]))].filter(a => a && !a.startsWith(`${AT}/thanks`)) : ['nobody looked'])
  heard = await during(yes, toTickets)
  check('  one press leads to the tickets, and nobody hears any more', [...lines(heard), ...same('the page', await yes.where(), `/o/${first.token}`)])
  heard = await during(yes, async () => { await yes.eval('history.forward(); return true').catch(() => {}); await sleep(500); await yes.still(); await yes.eval('history.back(); return true').catch(() => {}); await sleep(500) })
  check('  forward to the page of its own and back again: it is not told a second time', lines(heard))
  await quiet(yes, 'the order is opened again: it is not told a second time, and nothing goes out', async () => { await yes.open(`/o/${first.token}`); await yes.waitFor('.store-pass') })
  heard = await during(yes, () => yes.click('.store-brand'))
  check('from the tickets to the front page: they hear of the front page and nothing more', same('they heard', lines(heard), FRONT))
  await yes.open('/find')
  await quiet(yes, 'the order of somebody who said no is opened by somebody who said yes: nothing goes out', async () => { await yes.open(`/o/${refused[0].token}`); await yes.waitFor('.store-pass') })

  yes.scripts = 'never'
  heard = await during(yes, async () => { await yes.goto(`${AT}/o/${early.token}`); await toTickets() })
  yes.scripts = 'come'
  check('the scripts take too long and the guest goes on to the tickets: nobody hears of the sale yet', lines(heard))
  heard = await during(yes, () => opens(early))
  check('  it is told when the order is opened the next time', [...same('they heard', lines(heard), [...FRONT, ...SALE].sort()), ...same('they heard', facts(heard), expected(early))])
  await toTickets()
  await quiet(yes, '  and then never again', () => yes.open(`/o/${early.token}`))

  yes.scripts = 'kept out'
  await yes.goto(`${AT}/o/${blocked.token}`)
  const began = Date.now()
  await toTickets()
  check('a blocker keeps the scripts out: the tickets are there all the same, with one press and without a long wait', Date.now() - began < 5000 ? [] : [`it took ${Date.now() - began} ms`])
  yes.scripts = 'come'
  await quiet(yes, '  and the next time they are there at once', async () => { await yes.open(`/o/${blocked.token}`); await yes.waitFor('.store-pass') })

  // ---- the back button ----
  chapter('back to a page that the browser kept alive, scripts and all')
  /** steps back until this page is there, and says how it came */
  const back = async (v, path) => {
    const from = v.came.length
    for (let n = 0; n < 8 && (await v.where().catch(() => '')).split('?')[0] !== path; n++) { await v.eval('history.back(); return true').catch(() => {}); await sleep(400) }
    await v.still()
    return v.came.slice(from).filter(c => !c.path || c.path === path)
  }
  const cameAlive = came => same('how the page came', came.map(c => c.how), ['BackForwardCacheRestore', 'Navigation'])
  heard = await during(yes, () => yes.open(`/e/${show}`))
  check('an exhibition is open and the scripts run', same('they heard', lines(heard), SHOW))
  await yes.click('.store-side-book')
  await fillsIn(yes)
  let came
  await quiet(yes, '  the guest types a name and an email while booking, and goes back to it: nothing goes out', async () => { came = await back(yes, `/e/${show}`) })
  check('  (the browser did bring it back alive, and it was loaded again at once)', cameAlive(came))
  await quiet(yes, 'an order is opened while that name lies in the basket: nothing goes out', async () => { await yes.open(`/o/${later.token}`); await yes.waitFor('.store-pass') })
  await yes.eval('sessionStorage.clear(); return true')
  heard = await during(yes, () => opens(later))
  check('  it is told once the basket is empty', [...same('they heard', lines(heard), [...FRONT, ...SALE].sort()), ...same('they heard', facts(heard), expected(later))])

  const mind = await visitor('changes the answer')
  /** ticks these choices on /privacy, and no others */
  const chooses = async on => {
    for (const [i, what] of ['link', 'stats', 'ads'].entries()) if (await mind.eval(`document.querySelectorAll('.store-choice input')[${i}].checked`) !== on.includes(what)) await mind.click(`.store-choice:nth-child(${i + 1})`)
    await mind.click('.store-form-page button[type=submit]')
    await mind.still()
  }
  await mind.open('/privacy')
  await chooses(['stats'])
  heard = await during(mind, () => mind.open(AD))
  // (the browser's own note of how the page was loaded keeps the mark, and no page can change that)
  check('a yes to counting visits alone: google analytics hears of the page, without the mark of the ad, and nobody else does', [...same('the ids', idsOf(heard), [OURS.google]), ...same('they heard', lines(heard), ['google page_view']), ...heard.filter(o => JSON.stringify([o.url, read(o)?.args, { ...read(o)?.saw, loaded: 0 }]).includes(CLICK)).map(() => 'the mark of the ad went along')])
  await mind.open('/privacy')
  await chooses(['ads'])
  heard = await during(mind, () => mind.open('/'))
  check('a yes to ads alone: google analytics hears nothing', same('the ids', idsOf(heard), [OURS.google_ads.split('/')[0], OURS.meta, OURS.tiktok].sort()))
  heard = await during(mind, () => mind.open(`/e/${show}`))
  await mind.click('text=your privacy choices')
  await mind.waitFor('.store-choice')
  await quiet(mind, 'the scripts run on an exhibition\'s page, the guest says no on /privacy and goes back to it: nothing goes out', async () => { await chooses([]); came = await back(mind, `/e/${show}`) })
  check('  (the browser did bring it back alive, and it was loaded again at once)', cameAlive(came))
  check('  and what the scripts had left in this browser is gone', await mind.eval(`[...document.cookie.split('; ').filter(Boolean), ...Object.keys(localStorage).filter(k => !k.startsWith('is_')), ...Object.keys(sessionStorage).filter(k => !k.startsWith('is_'))]`))

  // ---- everything that went out, looked at once more ----
  chapter('everything that went out')
  const all = visitors.flatMap(v => v.out)
  const header = (await fetch(AT)).headers.get('content-security-policy'), hosts = [...new Set(header.split(/[; ]+/).filter(h => h.startsWith('https://')))]
  const named = url => hosts.some(h => new RegExp(`^${h.replace(/[.]/g, '\\.').replace('*', '[^/]+')}$`).test(new URL(url).origin))
  check(`goes to addresses that the page's header names (server/lib/headers.ts): ${[...new Set(all.map(o => new URL(o.url).host))].join(', ')}`, plain(all.filter(o => !named(o.url))))
  check('and to nobody else, though the scripts tried', visitors.some(v => v.blocked.some(u => u?.startsWith('https://elsewhere.example/'))) ? [] : ['they did not even try'])
  check('comes from the front page, an exhibition\'s page or the page after paying', plain(all.filter(o => !/^\/(e\/[^/]+|thanks)?$/.test(new URL(o.page(), AT).pathname))))
  const found = all.filter(o => o.hidden).map(o => `what went to ${o.url} could not be read`)
  for (const o of all) { const text = everyWay([o.url, o.body, JSON.stringify(o.headers)].join('\n')); for (const [value, what] of secret) if (text.includes(value.toLowerCase())) found.push(`${what} went to ${new URL(o.url).host} from ${o.page()}`) }
  check('holds no name, no email address, no phone number, no ticket code and no address of an order', [...new Set(found)])
  check('does not say by itself which page it comes from', plain(all.filter(o => Object.keys(o.headers).some(h => h.toLowerCase() === 'referer'))))
  // (chrome itself knocks at google.com whenever it starts)
  check('was answered here: nothing got past that', knocks.filter(k => named(`https://${k.split(':')[0]}`) && !/\.google\.com:/.test(k)))
  check('no page and no server reported an error', [...new Set(visitors.flatMap(v => v.problems.map(p => `${v.name}: ${p}`))), ...printed.join('').split('\n').filter(l => /^\[|error/i.test(l))])
  return all.length
}
/** a text as it is, and as it was before it was put into an address */
function everyWay(text) {
  const opened = text.replace(/(%[0-9a-f]{2})+/gi, part => { try { return decodeURIComponent(part) } catch { return part } })
  return [text, opened, opened.replaceAll('+', ' ')].join('\n').toLowerCase()
}
/** the exhibitions that were named */
const showsIn = list => [...new Set(events(list).flatMap(({ more }) => (more[0]?.items ?? more[0]?.contents ?? more[0]?.content_ids ?? []).map(i => i.item_id ?? i.content_id ?? i)))]
/** whose ids were used */
const idsOf = list => [...new Set([...told(list).filter(t => t.verb === 'config' || t.verb === 'init').map(t => t.name), ...list.filter(o => o.url.startsWith(MAKERS.tiktok.script)).map(o => new URL(o.url).searchParams.get('sdkid'))])].sort()
/** all that was said about a sale */
const facts = list => Object.fromEntries(events(list).filter(t => SALE.includes(t.line)).map(t => [t.line, t.more]).sort(([a], [b]) => (a < b ? -1 : 1)))
/** and what should have been, worked out from the order itself */
function expected(o) {
  const { total, tax, lines: bought } = o.pricing, value = (total - tax) / 100, currency = o.currency, n = bought.reduce((sum, l) => sum + l.qty, 0)
  return {
    'google conversion': [{ send_to: OURS.google_ads, transaction_id: o.number, value, currency }],
    'google purchase': [{ send_to: OURS.google, transaction_id: o.number, value, tax: tax / 100, currency, items: bought.map(l => ({ item_id: l.id, item_name: l.name.en, item_category: l.kind, price: l.unit / 100, quantity: l.qty })) }],
    'meta Purchase': [{ value, currency, content_type: 'product', content_ids: bought.map(l => l.id), contents: bought.map(l => ({ id: l.id, quantity: l.qty })), num_items: n }, { eventID: o.number }],
    'tiktok Purchase': [{ value, currency, content_type: 'product', contents: bought.map(l => ({ content_id: l.id, content_name: l.name.en, content_category: l.kind, price: l.unit / 100, quantity: l.qty })) }, { event_id: o.number }],
  }
}

async function end(code) {
  for (const v of visitors) await v.leave().catch(() => {})
  await closeShop()
  process.exit(code)
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void end(1))
let failed = null, went = 0
try { went = await run() } catch (e) { failed = e }
if (failed) console.error(`\nstopped in the middle: ${failed.stack ?? failed}`)
else if (wrong.length) console.log(`\n${wrong.length} of ${looked} are not as they should be. do not switch ad trackers on.`)
else console.log(`\nall ${looked} are as they should be. ${went} requests to google, meta and tiktok were answered here, and none of them left this computer.`)
console.log(`(the companies' own scripts were not here: try those with test accounts. the database of this run is still in ${folder})`)
await end(failed || wrong.length ? 1 : 0)
