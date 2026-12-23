import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CameraDevice, CameraDriver } from '@shared/types'
import { CameraError, RAW_EXT, isJpeg, isRaw, runCommand, type Runner } from './exec'
import { log } from '../logger'
import { sleep } from '../util'

// digiCamControl (free, Windows) can be driven two ways:
//  1. its own web server, while the program is open: photos AND a live picture. Needs settings > webserver > enable + allow interaction.
//  2. CameraControlCmd.exe, only while the program is closed: photos, no live picture.
// The web server is used whenever it answers. Behaviour below follows the program's public source (WebServerModule, CommandLineProcessor).

const DEFAULT_PATHS = [
  'C:\\Program Files (x86)\\digiCamControl\\CameraControlCmd.exe',
  'C:\\Program Files\\digiCamControl\\CameraControlCmd.exe'
]
export const DIGICAM_URL = 'http://127.0.0.1:5513'
const AUTO: CameraDevice = { id: 'digicam:auto', label: 'DSLR through digiCamControl', kind: 'dslr' }

/** Locate CameraControlCmd.exe: explicit path > env DIGICAMCONTROL_PATH > default install dirs. */
export function resolveDigiCamPath(explicit?: string, exists: (p: string) => boolean = existsSync): string {
  if (explicit) return explicit
  if (process.env.DIGICAMCONTROL_PATH) return process.env.DIGICAMCONTROL_PATH
  return DEFAULT_PATHS.find(p => exists(p)) ?? DEFAULT_PATHS[0]
}

/** `/capture /filename <file>` (digiCamControl command line). */
export function captureArgs(file: string): string[] { return ['/filename', file, '/capture'] }

/** Reply of `slc=list&param1=cameras`: one serial number per line; an empty list comes back as nothing or 'OK'. */
export function parseSerials(body: string): string[] | null {
  const t = body.trim()
  if (/^unknow/i.test(t)) return null // a version without this command
  return t.split(/\r?\n/).map(l => l.trim()).filter(l => l && l !== 'OK')
}
/** The model name out of `slc=list&param1=camera` ('camera.<property>=<value>' lines), if it is there. */
export function parseCameraName(body: string): string | undefined {
  return /^camera\.(?:displayname|devicename|cameraname|name)\s*=\s*(\S.*)$/im.exec(body)?.[1].trim()
}
/** digiCamControl reports problems as plain sentences. */
export function classifyReply(text: string): CameraError['code'] {
  const s = text.toLowerCase()
  if (/no camera|no device|not connected|unknow camera|no connected/.test(s)) return 'no-device'
  if (/busy|in use/.test(s)) return 'busy'
  if (/time ?out/.test(s)) return 'timeout'
  return 'failed'
}

export type HttpGet = (url: string, timeoutMs: number) => Promise<Buffer>
const httpGet: HttpGet = async (url, timeoutMs) => Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })).arrayBuffer())

export interface DigiCamOptions {
  exe?: string; url?: string; get?: HttpGet; exists?: (p: string) => boolean
  run?: Runner; retries?: number; retryDelayMs?: number; timeoutMs?: number; tmpRoot?: string; sleep?: (ms: number) => Promise<void>; now?: () => number
}

export class DigiCamControlCamera implements CameraDriver {
  readonly kind = 'dslr' as const
  readonly prefix = 'digicam:'
  /** a photo taken with the camera's own button */
  onPhoto?: (jpeg: Buffer, name: string) => void
  /** digiCamControl's own windows came to the front for a moment: bring the booth back */
  onWindows?: () => void
  /** why there is no live picture, in plain words */
  hint?: string
  private mode: 'web' | 'cli' = 'cli'
  private serial = ''
  private several = false
  private readonly exe: string
  private readonly url: string
  private readonly get: HttpGet
  private readonly exists: (p: string) => boolean
  private readonly run: Runner
  private readonly retries: number
  private readonly retryDelayMs: number
  private readonly timeoutMs: number
  private readonly tmpRoot: string
  private readonly sleepFn: (ms: number) => Promise<void>
  private readonly now: () => number
  private live?: { paused: boolean; stopped: boolean }
  private hideForCapture = false // set once a camera has shown it cannot shoot while its live picture is on
  private capturing = false
  private lastSeen?: string
  private watching = 0
  constructor(o: DigiCamOptions = {}) {
    this.exe = resolveDigiCamPath(o.exe)
    this.url = (o.url ?? process.env.DIGICAMCONTROL_URL ?? DIGICAM_URL).replace(/\/+$/, '')
    this.get = o.get ?? httpGet
    this.exists = o.exists ?? existsSync
    this.run = o.run ?? runCommand
    this.retries = o.retries ?? 3
    this.retryDelayMs = o.retryDelayMs ?? 1500
    this.timeoutMs = o.timeoutMs ?? 40000
    this.tmpRoot = o.tmpRoot ?? tmpdir()
    this.sleepFn = o.sleep ?? sleep
    this.now = o.now ?? Date.now
  }

  // ─── web server helpers ───
  private async slc(cmd: string, p1 = '', timeoutMs = 4000): Promise<string> {
    const cam = this.several && this.serial ? `&camera=${encodeURIComponent(this.serial)}` : ''
    return (await this.get(`${this.url}/?slc=${cmd}&param1=${encodeURIComponent(p1)}&param2=${cam}`, timeoutMs)).toString('utf8').trim()
  }
  private async cmd(name: string): Promise<void> { await this.get(`${this.url}/?CMD=${name}`, 4000).catch(() => undefined) }
  private last(): Promise<string> { return this.slc('get', 'lastcaptured') }

  /** 'web' = open and obeying; 'blocked' = open, but "allow interaction" is off; 'none' = not running */
  async probe(): Promise<'web' | 'blocked' | 'none'> {
    try {
      const r = await this.slc('get', 'lastcaptured', 2500)
      return r && !r.includes('<') ? 'web' : 'blocked' // with interaction off the server answers with a page, or nothing
    } catch { return 'none' }
  }

  async list(): Promise<CameraDevice[]> {
    if ((await this.probe()) === 'web') {
      const serials = parseSerials(await this.slc('list', 'cameras').catch(() => 'Unknow'))
      if (!serials) return [{ ...AUTO }]
      if (!serials.length) return []
      const name = parseCameraName(await this.slc('list', 'camera').catch(() => ''))
      return serials.map((s, i) => ({ id: `${this.prefix}${s}`, label: serials.length === 1 ? name ?? AUTO.label : `Camera ${i + 1} (${s})`, kind: 'dslr' as const }))
    }
    return this.exists(this.exe) ? [{ ...AUTO }] : []
  }

  async connect(id: string): Promise<CameraDevice> {
    const p = await this.probe()
    this.hint = undefined
    if (p === 'web') {
      const devs = await this.list()
      if (!devs.length) throw new CameraError('no-device', 'digiCamControl is open but sees no camera')
      const dev = devs.find(d => d.id === id) ?? devs[0]
      this.mode = 'web'; this.several = devs.length > 1
      this.serial = dev.id === AUTO.id ? '' : dev.id.slice(this.prefix.length)
      this.lastSeen = await this.last().catch(() => undefined)
      void this.watchShutter(++this.watching)
      return dev
    }
    if (!this.exists(this.exe)) throw new CameraError('not-installed', `CameraControlCmd.exe not found at ${this.exe}`)
    this.mode = 'cli'
    this.hint = p === 'blocked'
      ? 'photos work, but there is no live picture yet. in digiCamControl open settings, webserver, tick “allow interaction”, then restart it.'
      : 'photos work, but there is no live picture yet. open digiCamControl with its web server switched on (settings, webserver), and leave it open.'
    return { ...AUTO }
  }
  canLive(): boolean { return this.mode === 'web' }

  // ─── taking a picture ───
  capture(): Promise<Buffer> { return this.mode === 'web' ? this.captureWeb() : this.captureCli() }

  private async captureWeb(): Promise<Buffer> {
    this.capturing = true
    const live = this.live
    if (live) live.paused = true
    try {
      if (live && this.hideForCapture) await this.hideLive()
      try { return await this.shootWeb() } catch (e) {
        if (!live || this.hideForCapture || !(e instanceof CameraError) || e.code === 'no-device' || e.code === 'raw-only') throw e
        // some cameras cannot shoot while their live picture is on: switch it off, try once more, and do it that way from now on
        log.info('capture with live view on failed, trying with it off', e)
        await this.hideLive()
        const shot = await this.shootWeb()
        this.hideForCapture = true
        return shot
      }
    } finally {
      this.capturing = false
      if (live && !live.stopped) { if (this.hideForCapture) await this.showLive(); live.paused = false }
    }
  }
  private async shootWeb(): Promise<Buffer> {
    const before = await this.last()
    const reply = await this.slc('capture', '', this.timeoutMs) // answers once the camera is free again
      .catch(e => { throw new CameraError(e?.name === 'TimeoutError' ? 'timeout' : 'no-device', `digiCamControl did not answer: ${e?.message ?? e}`) })
    if (reply !== 'OK' && reply !== '') throw new CameraError(classifyReply(reply), reply.slice(0, 200))
    const t0 = this.now()
    let name = ''
    while (this.now() - t0 < 15_000) {
      const n = await this.last().catch(() => '-')
      if (n && n !== '-' && n !== before) { name = n; break }
      await this.sleepFn(150)
    }
    if (!name) throw new CameraError('no-photo', 'digiCamControl reported no new photo')
    this.lastSeen = name
    return this.fetchPhoto(name)
  }
  /** the original file. A camera set to raw + jpeg reports either one, so look for the jpeg beside a raw file. */
  private async fetchPhoto(name: string): Promise<Buffer> {
    const base = name.replace(/\.[^.]+$/, '')
    const names = RAW_EXT.test(name) ? [`${base}.jpg`, `${base}.JPG`] : [name]
    let raw = RAW_EXT.test(name)
    const t0 = this.now()
    do {
      for (const n of names) {
        const b = await this.get(`${this.url}/image/${encodeURIComponent(n)}`, 20_000).catch(() => Buffer.alloc(0))
        if (isJpeg(b)) return b
        if (isRaw(b)) raw = true
      }
      await this.sleepFn(250)
    } while (this.now() - t0 < 5000)
    throw raw ? new CameraError('raw-only', `${name} is a raw file`) : new CameraError('failed', `could not read ${name} from digiCamControl`)
  }

  private async captureCli(): Promise<Buffer> {
    const dir = await mkdtemp(join(this.tmpRoot, 'booth-dcc-'))
    const file = join(dir, 'capture.jpg')
    try {
      let last: CameraError | undefined
      for (let attempt = 1; attempt <= this.retries; attempt++) {
        try {
          const r = await this.run(this.exe, captureArgs(file), { timeoutMs: this.timeoutMs })
          if (r.timedOut) throw new CameraError('timeout', 'digiCamControl capture timed out')
          let buf: Buffer | undefined
          try { buf = await readFile(file) } catch { /* not written */ }
          if (buf && isJpeg(buf)) return buf
          if (buf && isRaw(buf)) throw new CameraError('raw-only', 'digiCamControl saved a raw file')
          const text = `${r.stdout.toString()} ${r.stderr}`
          throw new CameraError(classifyReply(text), `digiCamControl produced no image (exit ${r.code}). ${text.trim().slice(0, 200)}`)
        } catch (e) {
          if (e instanceof CameraError) last = e
          else if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new CameraError('not-installed', `CameraControlCmd.exe not found at ${this.exe}`)
          else throw e
          if (last.code === 'no-device' || last.code === 'raw-only') throw last
          if (attempt < this.retries) await this.sleepFn(this.retryDelayMs * attempt)
        }
      }
      throw last ?? new CameraError('failed', 'capture failed')
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** pictures taken with the camera's own shutter button show up as a new "last captured" name */
  private async watchShutter(run: number): Promise<void> {
    while (run === this.watching) {
      await this.sleepFn(1000)
      if (run !== this.watching || this.capturing) continue
      const n = await this.last().catch(() => undefined)
      if (run !== this.watching || this.capturing || !n || n === '-' || n.includes('<') || n === this.lastSeen) continue
      this.lastSeen = n
      try { const b = await this.fetchPhoto(n); this.onPhoto?.(b, n) } catch (e) { log.warn('could not fetch a photo taken on the camera', e) }
    }
  }

  // ─── live picture ───
  private async showLive(): Promise<void> {
    // same steps digiCamControl uses for its own web page: open live view, tuck its windows away, skip its overlays
    await this.cmd('LiveViewWnd_Show'); await this.sleepFn(700)
    await this.cmd('All_Minimize'); await this.cmd('LiveView_NoProcess')
    this.onWindows?.()
  }
  private async hideLive(): Promise<void> { await this.cmd('LiveViewWnd_Hide'); await this.sleepFn(600) }

  async startLive(onFrame: (jpeg: Buffer) => void, onError?: (e: Error) => void): Promise<() => Promise<void>> {
    if (this.live) this.live.stopped = true
    const live = { paused: false, stopped: false }
    this.live = live
    await this.showLive()
    void (async () => {
      let prev: Buffer | undefined, good = this.now(), nudged = false
      while (!live.stopped) {
        if (live.paused) { good = this.now(); await this.sleepFn(60); continue }
        const t = this.now()
        const b = await this.get(`${this.url}/liveview.jpg?t=${t}`, 3000).catch(() => undefined)
        if (live.stopped) return
        if (b && isJpeg(b) && !live.paused) {
          if (!prev || !b.equals(prev)) { good = this.now(); nudged = false; prev = b; onFrame(b) }
        }
        const quiet = this.now() - good
        if (quiet > 6000 && !nudged) { nudged = true; await this.showLive() }
        if (quiet > 15_000) {
          live.stopped = true; if (this.live === live) this.live = undefined
          onError?.(new CameraError((await this.probe()) === 'none' ? 'no-device' : 'failed', 'live view stopped sending pictures'))
          return
        }
        await this.sleepFn(Math.max(10, 66 - (this.now() - t)))
      }
    })()
    return async () => {
      if (live.stopped) return
      live.stopped = true
      if (this.live === live) { this.live = undefined; await this.hideLive() }
    }
  }

  async disconnect(): Promise<void> {
    this.watching++
    const live = this.live
    this.live = undefined
    if (live && !live.stopped) { live.stopped = true; if (this.mode === 'web') await this.cmd('LiveViewWnd_Hide') }
  }
}
