import { EventEmitter } from 'node:events'
import type { CameraDevice, CameraDriver, CameraStatus } from '@shared/types'
import { cameraMessage } from '@shared/friendly'
import { log } from '../logger'
import { Mutex } from '../util'
import { CameraError } from './exec'

export const WEBCAM_MARKER: CameraDevice = { id: 'webcam:default', label: 'Webcam (browser)', kind: 'webcam' }

/** Optional extras a driver can offer on top of CameraDriver. */
type Driver = CameraDriver & {
  onPhoto?: (jpeg: Buffer, name: string) => void
  onLost?: (e: Error) => void
  onWindows?: () => void
  canLive?(): boolean
  hint?: string
}
export interface CameraManagerOptions {
  reconnectAttempts?: number
  /** how often to look for a camera that is missing, and to check that a connected one is still there */
  retryMs?: number; checkMs?: number
  platform?: string
  /** most live frames per second passed on */
  liveFps?: number
}
export interface CameraEvents {
  status: [CameraStatus]
  frame: [Buffer]
  photo: [{ jpeg: Buffer; name: string }]
  /** another program's window may have covered the booth */
  refocus: []
}

/**
 * Owns the camera that takes the pictures. Device ids carry a driver prefix: simulated:, gphoto2:, digicam:, folder:, webcam:.
 * `use(id)` keeps that camera connected for the whole day: it connects at start, notices when the camera is switched off or
 * unplugged, and picks it up again by itself. Webcams are opened by the window, so here they are only a marker.
 */
export class CameraManager extends EventEmitter<CameraEvents> {
  private current?: { device: CameraDevice; driver: Driver }
  private cache: { device: CameraDevice; driver: Driver }[] = []
  private wanted?: string
  private last: CameraStatus = { id: WEBCAM_MARKER.id, label: WEBCAM_MARKER.label, kind: 'webcam', state: 'ready', live: false }
  private timer?: ReturnType<typeof setTimeout>
  private readonly busy = new Mutex() // one camera command at a time
  private live?: () => Promise<void>
  private wantLive = false
  private liveFails = 0
  private lastFrame = 0
  constructor(private readonly drivers: { simulated: CameraDriver; dslr: CameraDriver[]; folder?: CameraDriver }, private readonly opts: CameraManagerOptions = {}) {
    super()
    for (const d of this.all()) {
      d.onPhoto = (jpeg, name) => { if (this.current?.driver === d) this.emit('photo', { jpeg, name }) }
      d.onLost = e => { if (this.current?.driver === d) this.lost(e) }
      d.onWindows = () => this.emit('refocus')
    }
  }
  private all(): Driver[] { return [this.drivers.simulated, ...this.drivers.dslr, ...(this.drivers.folder ? [this.drivers.folder] : [])] }

  async list(): Promise<CameraDevice[]> {
    const all = this.all()
    const results = await Promise.all(all.map(async d => { try { return await d.list() } catch (e) { log.warn('camera list failed', e); return [] as CameraDevice[] } }))
    this.cache = results.flatMap((devs, i) => devs.map(device => ({ device, driver: all[i] })))
    return [{ ...WEBCAM_MARKER }, ...this.cache.map(e => e.device)]
  }

  get currentId(): string | undefined { return this.current?.device.id }
  status(): CameraStatus { return { ...this.last } }

  /** Connect now; throws when it does not work (the "connect" button in admin). */
  async connect(id: string): Promise<void> {
    if (id.startsWith('webcam:')) { await this.use(undefined); return }
    await this.busy.run(() => this.open(id))
    this.wanted = id
    this.ready()
    this.schedule()
  }

  /** The camera the booth should have all day. Never throws: watch the status. */
  async use(id: string | undefined): Promise<void> {
    clearTimeout(this.timer)
    if (!id || id.startsWith('webcam:')) {
      this.wanted = undefined
      await this.busy.run(() => this.release())
      this.set({ id: WEBCAM_MARKER.id, label: WEBCAM_MARKER.label, kind: 'webcam', state: 'ready', live: false })
      return
    }
    if (this.wanted !== id) { this.wanted = id; await this.busy.run(() => this.release()) }
    this.set({ id, kind: this.driverFor(id)?.kind, state: 'connecting', live: false })
    await this.attempt()
    this.schedule()
  }
  /** Look again right now (the "try again" button). */
  async retry(): Promise<CameraStatus> { if (this.wanted && this.last.state !== 'ready') { await this.attempt(); this.schedule() } return this.status() }

  async stop(): Promise<void> { clearTimeout(this.timer); this.wanted = undefined; this.wantLive = false; await this.busy.run(() => this.release()) }

  private driverFor(id: string): Driver | undefined {
    return this.cache.find(e => e.device.id === id)?.driver ?? this.all().find(d => d.prefix && id.startsWith(d.prefix))
  }
  private async open(id: string): Promise<void> {
    if (!this.driverFor(id)) await this.list()
    const driver = this.driverFor(id)
    if (!driver) throw new CameraError('no-device', `Unknown camera ${id}`)
    await this.stopStream()
    if (this.current && this.current.driver !== driver) await this.current.driver.disconnect().catch(() => undefined)
    const used = await driver.connect(id)
    const device = used || this.cache.find(e => e.device.id === id)?.device || { id, label: id, kind: driver.kind }
    if (used && used.id !== id) log.info(`camera ${id} is now ${used.id} (${used.label})`)
    this.current = { device, driver }
  }
  private async release(): Promise<void> {
    await this.stopStream()
    await this.current?.driver.disconnect().catch(() => undefined)
    this.current = undefined
  }

  private async attempt(): Promise<void> {
    const id = this.wanted
    if (!id) return
    try {
      await this.busy.run(() => this.open(id))
      if (this.wanted === id) this.ready()
    } catch (e) { if (this.wanted === id) this.lost(e) }
  }
  private ready(): void {
    const c = this.current
    if (!c) return
    this.liveFails = 0
    this.set(this.describe())
    if (this.wantLive) void this.busy.run(() => this.play())
  }
  private describe(): CameraStatus {
    const { device, driver } = this.current!
    const live = !!driver.startLive && (driver.canLive?.() ?? true) && this.liveFails < 3
    return { id: device.id, label: device.label, kind: device.kind, state: 'ready', live, ...(driver.hint ? { hint: driver.hint } : {}) }
  }
  private lost(e: unknown): void {
    const code = e instanceof CameraError ? e.code : 'failed'
    if (this.last.state !== 'missing' || this.last.code !== code) log.warn('camera not available', e) // once, not every few seconds all night
    void this.stopStream()
    const label = this.current?.device.label ?? (this.last.id === this.wanted ? this.last.label : undefined)
    const kind = this.current?.device.kind ?? (this.wanted ? this.driverFor(this.wanted)?.kind : undefined)
    this.current = undefined
    this.set({ id: this.wanted, label, kind, state: 'missing', live: false, code, message: cameraMessage(code, { platform: this.opts.platform ?? process.platform, kind, label }) })
    this.schedule()
  }
  private set(s: CameraStatus): void {
    if (JSON.stringify(s) === JSON.stringify(this.last)) return
    this.last = s
    this.emit('status', this.status())
  }

  private schedule(): void {
    clearTimeout(this.timer)
    if (!this.wanted) return
    this.timer = setTimeout(() => void this.tick(), this.last.state === 'ready' ? this.opts.checkMs ?? 10_000 : this.opts.retryMs ?? 4000)
    this.timer.unref?.()
  }
  private async tick(): Promise<void> {
    const c = this.current
    if (this.last.state !== 'ready' || !c) await this.attempt()
    else if (!this.live) { // a running live picture is proof enough
      const devs = await this.busy.run(async () => (this.current === c ? c.driver.list() : [c.device])).catch(() => [c.device])
      if (this.current === c && !devs.some(d => d.id === c.device.id)) {
        // switched off and on again between two looks: same camera, new port
        if (devs.length) await this.attempt(); else this.lost(new CameraError('no-device', `${c.device.label} is gone`))
      }
    }
    this.schedule()
  }

  async capture(): Promise<Buffer> {
    if (!this.current) {
      if (this.wanted) throw new CameraError(this.last.code ?? 'not-connected', this.last.message ?? 'the camera is not connected')
      throw new CameraError('not-connected', 'No tethered camera connected (webcams capture in the renderer).')
    }
    return this.busy.run(async () => {
      const cur = this.current
      if (!cur) throw new CameraError('not-connected', 'the camera went away')
      try {
        return await cur.driver.capture()
      } catch (e) {
        // nothing a new connection would change
        if (e instanceof CameraError && ['no-photo', 'raw-only', 'not-installed'].includes(e.code)) throw e
        log.warn('capture failed, attempting reconnect', e)
        let last: unknown = e
        for (let i = 0; i < (this.opts.reconnectAttempts ?? 1); i++) {
          try {
            await this.stopStream()
            await cur.driver.disconnect().catch(() => undefined)
            const dev = await cur.driver.connect(cur.device.id)
            if (dev) cur.device = dev
            const shot = await cur.driver.capture()
            if (this.wantLive) void this.busy.run(() => this.play())
            return shot
          } catch (e2) { last = e2 }
        }
        if (last instanceof CameraError && last.code === 'no-device' && this.wanted) this.lost(last)
        else if (this.wantLive) void this.busy.run(() => this.play())
        throw last
      }
    })
  }

  // ─── live picture from the camera itself ───
  async startLive(): Promise<boolean> { this.wantLive = true; return this.busy.run(() => this.play()) }
  async stopLive(): Promise<void> { this.wantLive = false; await this.busy.run(() => this.stopStream()) }
  private async stopStream(): Promise<void> { const s = this.live; this.live = undefined; await s?.().catch(() => undefined) }
  private async play(): Promise<boolean> {
    const c = this.current
    if (!this.wantLive || !c?.driver.startLive || !this.describe().live) return false
    if (this.live) return true
    const gap = 1000 / (this.opts.liveFps ?? 15) - 6
    try {
      let mine = true
      const stop = await c.driver.startLive(f => {
        const now = Date.now()
        if (!mine || now - this.lastFrame < gap) return
        this.lastFrame = now; this.liveFails = 0
        this.emit('frame', f)
      }, e => { mine = false; if (this.current === c) { this.live = undefined; this.liveEnded(e) } })
      this.live = async () => { mine = false; await stop() }
      return true
    } catch (e) { this.liveEnded(e); return false }
  }
  private liveEnded(e: unknown): void {
    log.warn('live view ended', e)
    if (e instanceof CameraError && e.code === 'no-device') { this.lost(e); return }
    this.liveFails++
    if (this.liveFails >= 3) {
      this.set({ ...this.describe(), hint: 'photos work, but this camera isn’t sending a live picture. plug in a webcam for the preview.' })
      return
    }
    setTimeout(() => { if (this.wantLive && this.current) void this.busy.run(() => this.play()) }, 1500 * this.liveFails).unref?.()
  }
}
