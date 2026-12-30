// A small way to drive the web app in a real browser from a script, for checking screens: no extra packages.
// It starts Chrome without a window, opens a page, runs your steps and saves pictures.
//
//   node scripts/browse.mjs steps.mjs
//
// steps.mjs exports a default async function that gets a page:
//   export default async page => {
//     await page.size(390, 844, { mobile: true })
//     await page.goto('http://localhost:5173/')
//     await page.waitFor('.store-card')            // a CSS selector, or a function body as text that returns true when ready
//     await page.click('text=book tickets')        // a CSS selector, or text=… for the first thing showing those words
//     await page.type('input[name=email]', 'guest@example.com')
//     console.log(await page.eval(`document.title`))
//     await page.shot('/path/to/picture.png', { full: true })
//   }
// Errors the page logs are printed, so a broken screen is noticed.
// CHROME_ARGS adds browser options, e.g. CHROME_ARGS="--use-file-for-fake-video-capture=/path/to/qr.y4m" to put a picture in front of the pretend camera.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = ms => new Promise(r => setTimeout(r, ms))

export async function launch() {
  const profile = mkdtempSync(join(tmpdir(), 'browse-'))
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const wsUrl = await new Promise((ok, fail) => {
    let buf = ''
    chrome.stderr.on('data', d => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) ok(m[1]) })
    chrome.on('exit', () => fail(new Error('the browser stopped before it was ready')))
    setTimeout(() => fail(new Error('the browser did not start in 15 seconds')), 15000)
  })
  const port = new URL(wsUrl).port
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
  const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise(r => { ws.onopen = r })
  let seq = 0
  const waiting = new Map()
  const problems = []
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data)
    if (msg.id && waiting.has(msg.id)) { const { ok, fail } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? fail(new Error(msg.error.message)) : ok(msg.result) }
    else if (msg.method === 'Runtime.exceptionThrown') problems.push('page error: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text))
    else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') problems.push('console error: ' + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '))
  }
  const send = (method, params = {}) => new Promise((ok, fail) => { const id = ++seq; waiting.set(id, { ok, fail }); ws.send(JSON.stringify({ id, method, params })) })
  await send('Page.enable'); await send('Runtime.enable')

  const page = {
    problems,
    async size(width, height, { mobile = false, scale = 2 } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile })
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile })
    },
    async goto(url) { await send('Page.navigate', { url }); await sleep(400); await page.waitFor('return document.readyState === "complete"') },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression: `(async () => { ${/\breturn\b/.test(expression) ? expression : 'return ' + expression} })()`, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result.value
    },
    /** waits until a selector is on the page, or until a function body returns true */
    async waitFor(what, ms = 10000) {
      const test = /^(return|\(|document|window)/.test(what.trim()) ? what : `return !!(${find(what)})`
      const until = Date.now() + ms
      while (Date.now() < until) { if (await page.eval(test).catch(() => false)) return; await sleep(120) }
      throw new Error(`still waiting after ${ms} ms for: ${what}\n${problems.join('\n')}`)
    },
    async click(what) {
      await page.waitFor(what)
      const box = await page.eval(`const el = ${find(what)}; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }`)
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
      await sleep(150)
    },
    /** clears a field and types into it the way a person would */
    async type(selector, text) {
      await page.click(selector)
      await page.eval(`const el = ${find(selector)}; el.select?.(); return true`)
      await send('Input.insertText', { text })
      await sleep(80)
    },
    async key(key) {
      const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39 }
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0), text: type === 'keyDown' && key === 'Enter' ? '\r' : key.length === 1 && type === 'keyDown' ? key : undefined })
      await sleep(100)
    },
    /** 'print' shows the page the way it prints; 'screen' goes back */
    async media(type) { await send('Emulation.setEmulatedMedia', { media: type }) },
    /** runs before every page's own scripts, e.g. to move the clock: await page.before(`const d = Date.now; Date.now = () => d() + 660000`) */
    async before(source) { await send('Page.addScriptToEvaluateOnNewDocument', { source }) },
    async text(selector = 'body') { return page.eval(`return (${find(selector)})?.innerText ?? ''`) },
    async shot(file, { full = false } = {}) {
      let clip
      if (full) { const m = await send('Page.getLayoutMetrics'); clip = { x: 0, y: 0, width: m.cssContentSize.width, height: Math.min(m.cssContentSize.height, 12000), scale: 1 } }
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, clip })
      writeFileSync(resolve(file), Buffer.from(data, 'base64'))
      console.log('saved', resolve(file))
    },
    sleep,
    async close() { try { ws.close() } catch {} ; chrome.kill('SIGTERM'); await sleep(300); try { rmSync(profile, { recursive: true, force: true }) } catch {} },
  }
  return page
}

/** text=… finds the first visible element showing those words (ignoring capitals); anything else is a CSS selector */
function find(what) {
  if (!what.startsWith('text=')) return `document.querySelector(${JSON.stringify(what)})`
  const words = JSON.stringify(what.slice(5).toLowerCase())
  return `[...document.querySelectorAll('button, a, [role=button], label, summary, input[type=submit], h1, h2, h3, td, li, span, p, div')].filter(e => e.offsetParent !== null && (e.innerText || e.value || '').trim().toLowerCase().includes(${words})).sort((a, b) => ((a.innerText || '').length - (b.innerText || '').length) || (a.contains(b) ? 1 : b.contains(a) ? -1 : 0))[0]`
}

if (process.argv[2]) {
  const steps = (await import(pathToFileURL(resolve(process.argv[2])).href)).default
  const page = await launch()
  let failed = false
  try { await steps(page) } catch (e) { failed = true; console.error('FAILED:', e.message) }
  if (page.problems.length) console.log('the page reported:\n  ' + [...new Set(page.problems)].join('\n  '))
  await page.close()
  process.exit(failed ? 1 : 0)
}
