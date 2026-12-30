// Staff capture pipeline + today's queue. Capture returns instantly; everything else runs async:
//   key -> session.start -> print sheet -> saveComposite -> [auto print]; the originals are saved alongside, whatever happens to the sheet.
// The UI subscribes with useSyncExternalStore and only ever sees small thumbnails.
import { planSheet, qrMatrix } from '@core/index'
import type {
  BackgroundScene, BoothAPI, Exhibit, FrameOverlay, PhotoPackage, PrintErrorCode, PrintJobEvent, PrintLayout, Sale, Session, SessionPatch, StaffSettings, TicketLink, VenueSettings
} from '../../shared/types'
import { cleanError } from '../../shared/friendly'
import { getEngine, type Engine } from './engineClient'
import { NEEDRAW, type ComposeMsg, type ComposeResult, type FileRef, type IngestResult, type RawResult } from './engine'
import { sheetFlags } from '../print/sheet'
import { brandLogo } from '../print/brand'
import { assetUrl } from '../kiosk/assets'
import { chooseKeyer } from '../keying/autoKey'
import { aiAvailable, aiTimeoutMs, assistTimeoutMs } from '../keying/aiBridge'
import { formatTicket, isToday, itemTicket, lastTicket, localDay, nextTicketNumber, nextVariant, pictureName, saleOf, todaysSessions, type Busy, type PrintState } from './staffLogic'

/** photos are cut out at this size: a whole-body group fills a 4x6 print without being enlarged. Webcams are smaller and stay as they are. */
export const KEY_MAX_DIM = 2400

export interface ShotInfo { path?: string; thumb?: string }
export interface Item {
  key: string                 // local id (a temporary one until reload, then the session id)
  /** the cut-out frames are cached in the worker under this name (a second scene of the same capture shares them) */
  src: string
  sessionId?: string
  ticket?: number
  variant?: number
  /** session this one was made from */
  variantOf?: string
  createdAt: number
  label: string
  shots: ShotInfo[]
  best: number
  sceneId: string
  frameId?: string
  copies: number
  printed: number
  pdfs: number
  busy: Busy
  print?: PrintState
  /** text on the queue chip while processing, e.g. 'cutting you out…' */
  status?: string
  /** how the background was removed, and why (plain english) */
  engine?: 'chroma' | 'ai' | 'hybrid'
  keyNote?: string
  failed: { stage: 'process' | 'print'; msg: string; code?: PrintErrorCode } | null
  thumb?: string              // print sheet preview (small jpeg data url)
  compositePath?: string
  photoPath?: string
  sharing?: boolean
  shareId?: string
  guestUrl?: string
  emailed?: boolean
  sale?: Sale
  /** imagination station: the prepaid package from a ticket order that this photo used */
  prepaid?: TicketLink
  practice?: boolean
  /** staff pressed print while it was still being made */
  printNext?: boolean
  readyMs?: number            // capture -> sheet saved
}
export interface Config {
  settings: VenueSettings; staff: StaffSettings
  /** backdrops staff can pick now (the active exhibit's) */
  scenes: BackgroundScene[]; frames: FrameOverlay[]; layout: PrintLayout; shareEnabled: boolean
  /** every backdrop in the library: earlier captures keep theirs after the exhibit is switched */
  allScenes?: BackgroundScene[]
  exhibits?: Exhibit[]
}
export interface Frame { bitmap?: ImageBitmap; url?: string; /** cut out already (a retry skips this step) */ keyed?: boolean; saved?: boolean; turned?: boolean }
export interface PerfRecord { ticket?: number; frames: number; captureToReadyMs: number; workerMs?: ComposeResult['ms']; workerMode: string }
export type PictureKind = 'photo' | 'original' | 'cutout'

const booth = (): BoothAPI => window.booth

// ─── tiny localStorage store (never throws) ───
const ls = {
  get<T>(k: string, fb: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : fb } catch { return fb } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* blocked or full */ } }
}
const META_KEY = 'imagine-staff-meta', TICKET_KEY = 'imagine-staff-ticket'
/** choices the session file has no place for */
interface Meta { copies?: number; best?: number; t: number }
/** how many list pictures are loaded right away; older ones follow when they are scrolled into view */
const THUMBS_AT_START = 40

/** how many different photos this print shows (a designer template has as many as it has windows) */
export const photosOn = (cfg: Pick<Config, 'layout' | 'shareEnabled'>): number => planSheet(cfg.layout, sheetFlags(cfg.layout, undefined, { qr: cfg.shareEnabled })).panels[0].photos.length

export class Pipeline {
  private cfg: Config | null = null
  private items: Item[] = []
  private subs = new Set<() => void>()
  private engine: Promise<unknown> | null = null
  private meta = ls.get<Record<string, Meta>>(META_KEY, {})
  private day = localDay()
  private counter = 0
  private qr = new Map<string, Promise<{ shareId: string; guestUrl: string } | null>>()
  private building = new Map<string, Promise<boolean>>()
  /** frames of captures that are not safely on disk yet */
  private live = new Map<string, Frame[]>()
  private saving = new Map<string, Promise<void>>()
  /** print jobs on their way, by session */
  private jobs = new Map<string, Map<string, PrintJobEvent>>()
  private shareTimer = 0
  private seq = 0
  private offPrint?: () => void
  /** the photo being taken again: the next capture gets its number, name and package */
  redo: Item | null = null
  /** announcements for the aria-live region */
  onAnnounce: (msg: string) => void = () => {}
  /** a new picture is finished (guest screen) */
  onReady: (item: Item, photoUrl: string) => void = () => {}

  // ─── store plumbing ───
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  getItems = () => this.items
  private emit() { this.subs.forEach(f => f()) }
  private setItems(items: Item[]) { this.items = items.sort((a, b) => b.createdAt - a.createdAt); this.emit() }
  private patch(key: string, p: Partial<Item> | ((i: Item) => Partial<Item>)) {
    let changed = false
    this.items = this.items.map(i => i.key === key ? (changed = true, { ...i, ...(typeof p === 'function' ? p(i) : p) }) : i)
    if (changed) this.emit()
  }
  get(key: string) { return this.items.find(i => i.key === key) }

  configure(cfg: Config) {
    this.cfg = cfg
    this.offPrint ??= booth().printer.onStatus?.(e => this.onPrint(e))
  }
  get config() { return this.cfg }
  /** always asks for the current engine: if the worker ever crashes, the next call gets a new one */
  private eng(): Promise<Engine> {
    this.engine ??= brandLogo(this.cfg!.settings).then(getEngine).then(e => e.call('clearArt', {})).catch(() => undefined)
    return this.engine.then(() => getEngine())
  }
  /** the worker/main engine (also used by the live health check) */
  engineReady() { return this.eng() }
  sceneOf(id: string) { return (this.cfg?.allScenes ?? this.cfg?.scenes ?? []).find(s => s.id === id) }

  // ─── tickets ───
  private today() { const s = ls.get<{ day: string; n: number }>(TICKET_KEY, { day: '', n: 0 }); return s.day === localDay() ? s.n : 0 }
  private highest() { return Math.max(this.counter, this.today()) }
  private takeTicket(): number {
    const n = nextTicketNumber(this.highest(), this.items.filter(i => isToday(i.createdAt)).map(i => i.ticket))
    this.counter = n; ls.set(TICKET_KEY, { day: localDay(), n })
    return n
  }
  private get prefix() { return this.cfg?.staff.ticketPrefix ?? 'A' }
  label(i: Pick<Item, 'ticket' | 'variant' | 'practice'>) { return itemTicket(i, this.prefix) }
  nextTicketLabel() { return this.redo ? this.label(this.redo) : formatTicket(this.prefix, nextTicketNumber(this.highest(), this.items.filter(i => isToday(i.createdAt)).map(i => i.ticket))) }
  /** a booth left running overnight starts the next day with an empty list and ticket 1 */
  private rollover() {
    const d = localDay(); if (d === this.day) return
    this.day = d; this.counter = 0; this.redo = null
    this.items = this.items.filter(i => isToday(i.createdAt) || i.busy)
  }

  /** called now and then: starts the new day's list even if nobody has taken a photo yet */
  tick() { const n = this.items.length; this.rollover(); if (this.items.length !== n) this.emit() }

  private saveMeta(i: Item) {
    this.meta[i.sessionId ?? i.key] = { copies: i.copies, best: i.best, t: i.createdAt }
    this.meta = Object.fromEntries(Object.entries(this.meta).filter(([, m]) => Date.now() - m.t < 3 * 86400_000)); ls.set(META_KEY, this.meta)
  }
  private sync(key: string, extra: SessionPatch = {}) {
    const i = this.get(key); if (!i) return
    this.saveMeta(i)
    if (!i.sessionId) return
    void booth().session.update(i.sessionId, { ticket: i.ticket, label: i.label, sceneId: i.sceneId, frameId: i.frameId ?? '', variant: i.variant, ...extra })
      .catch(() => this.onAnnounce(`could not save the details of ${this.label(i)}. is this computer out of space?`))
  }

  // ─── load today's items ───
  async load() {
    if (!this.cfg) return
    const list = await booth().session.list(1000).catch(() => [] as Session[])
    const loaded = todaysSessions(list).map(s => this.fromSession(s))
    const pending = this.items.filter(i => !i.sessionId || !loaded.some(l => l.sessionId === i.sessionId))
    this.counter = Math.max(this.highest(), lastTicket(list))
    this.setItems([...pending, ...loaded.filter(l => !pending.some(p => p.key === l.key))])
    void this.loadThumbs(this.items.slice(0, THUMBS_AT_START))
  }
  private fromSession(s: Session): Item {
    const m = this.meta[s.id], cfg = this.cfg!
    return {
      key: s.id, src: s.id, sessionId: s.id, createdAt: s.createdAt,
      ticket: s.ticket, variant: s.variant, variantOf: s.variantOf, label: s.label ?? '',
      shots: s.shots.map(x => ({ path: x.raw })), best: Math.min(m?.best ?? 0, Math.max(0, s.shots.length - 1)),
      sceneId: s.sceneId ?? cfg.scenes[0]?.id ?? '', frameId: s.frameId || undefined,
      copies: m?.copies ?? cfg.staff.copies, printed: s.printed, pdfs: s.pdfs ?? 0, busy: null,
      // the booth was closed (or lost power) before this one was finished; the original is there, so it can still be made
      failed: s.composite ? null : { stage: 'process', msg: 'the booth closed before this picture was finished. the original is safe.' },
      compositePath: s.composite, photoPath: s.photo, sale: s.sale, prepaid: s.prepaid, shareId: s.shareId, guestUrl: s.guestUrl, emailed: !!s.emailed
    }
  }
  private asked = new Set<string>()
  private async loadThumbs(items: Item[]) {
    const todo = items.filter(i => i.compositePath && !i.thumb && !this.asked.has(i.key))
    todo.forEach(i => this.asked.add(i.key))
    let next = 0
    const worker = async () => {
      while (next < todo.length) {
        const it = todo[next++]
        try {
          const url = await booth().library.imageUrl(it.compositePath!)
          if (!url) continue
          const thumb = await (await this.eng()).call<string>('thumb', { url, max: 640 })
          this.patch(it.key, i => i.thumb ? {} : { thumb })
        } catch { /* leave blank */ }
      }
    }
    await Promise.all([worker(), worker()])
  }
  /** an older list entry came into view */
  wantThumb(key: string) { const i = this.get(key); if (i) void this.loadThumbs([i]) }
  /** burst filmstrip thumbs for a reloaded item */
  async loadShotThumbs(key: string) {
    const it = this.get(key); if (!it) return
    for (let n = 0; n < it.shots.length; n++) {
      const cur = this.get(key); if (!cur || cur.shots[n]?.thumb || !cur.shots[n]?.path) continue
      try {
        const url = await booth().library.imageUrl(cur.shots[n].path!)
        const thumb = await (await this.eng()).call<string>('thumb', { url, max: 360 })
        this.patch(key, i => ({ shots: i.shots.map((s, j) => j === n ? { ...s, thumb } : s) }))
      } catch { /* ignore */ }
    }
  }
  /** the full-size print sheet for the detail view */
  async fullSheet(key: string): Promise<string | undefined> {
    const it = this.get(key); if (!it?.compositePath) return undefined
    try { return (await booth().library.imageUrl(it.compositePath)) || undefined } catch { return undefined }
  }

  // ─── capture ───
  /** Returns right away. Frames: transferred ImageBitmaps (webcam) or data urls (tethered camera). */
  capture(frames: Frame[], sceneId: string, frameId?: string, opts: { practice?: boolean } = {}): string {
    this.rollover()
    const cfg = this.cfg!, t0 = performance.now(), again = opts.practice ? null : this.redo
    const key = `t${Date.now().toString(36)}${(++this.seq).toString(36)}`
    const item: Item = {
      key, src: key, createdAt: Date.now(), label: again?.label ?? '', shots: frames.map(() => ({})), best: 0,
      ...(opts.practice ? { practice: true } : { ticket: again?.ticket ?? this.takeTicket(), variant: again?.variant, variantOf: again?.variantOf }),
      sceneId, frameId, copies: again?.copies ?? cfg.staff.copies, sale: again?.sale, prepaid: again?.prepaid, printed: 0, pdfs: 0, busy: 'processing', failed: null
    }
    if (again) this.redo = null
    this.live.set(key, frames)
    this.setItems([item, ...this.items]); this.saveMeta(item)
    this.onAnnounce(opts.practice ? 'practice photo taken' : `${this.label(item)} captured`)
    void this.process(key, frames, t0)
    return key
  }

  private async process(key: string, frames: Frame[], t0: number) {
    const cfg = this.cfg!
    let started: string | undefined
    try {
      const eng = await this.eng()
      const multi = photosOn(cfg) > 1
      // frame n is keyed in the worker (green key, instant). If the picture has no green screen / a poor one, the ai cutout runs
      // here on the main side (window.booth.ai) and its matte is handed back to the worker. The queue chip says so meanwhile.
      const ingest = async (n: number, silent = false) => { if (frames[n].keyed) return; await this.keyOne(key, n, frames[n], eng, silent); frames[n].keyed = true }
      // key frame 0 while the session is being created (worker handles requests in order)
      const ing: Promise<void>[] = [ingest(0)]
      ing[0].catch(() => {})
      if (multi) for (let n = 1; n < frames.length; n++) { ing.push(ingest(n)); ing[n].catch(() => {}) }
      let sid = this.get(key)?.sessionId
      if (!sid) {
        sid = started = (await booth().session.start()).id
        this.patch(key, { sessionId: sid })
        if (this.redo?.key === key) { // "take it again" was pressed before the first one even had a place on disk
          this.redo = { ...this.redo, sessionId: sid }
          void booth().session.update(sid, { removed: true, ticket: this.redo.ticket }).catch(() => undefined)
        }
        const it = this.get(key)
        this.sync(key, { ...(it?.practice ? { test: true } : {}), ...(it?.sale ? { sale: it.sale } : {}), ...(it?.prepaid ? { prepaid: it.prepaid } : {}) })
      }
      await Promise.all(ing)   // keyed (and ai-cut if needed) before the sheet is built
      this.patch(key, { status: undefined })
      let sent!: () => void
      const composeSent = new Promise<void>(r => { sent = r })
      const built = this.build(key, sent)
      // the other burst frames and the originals queue up behind the sheet (the worker runs requests in order), so they never delay it
      await Promise.race([composeSent, built])
      if (!multi) for (let n = 1; n < frames.length; n++) ing.push(ingest(n, true))
      this.saving.set(key, this.saveRaws(key, sid, frames, eng, ing))
      if (!await built) return
      const it = this.get(key); if (!it) return
      const readyMs = performance.now() - t0
      this.patch(key, { readyMs })
      this.record({ ticket: it.ticket, frames: frames.length, captureToReadyMs: readyMs, workerMs: this.lastMs, workerMode: eng.mode })
      this.onAnnounce(it.practice ? 'practice photo ready' : `${this.label(it)} ready`)
      if (cfg.staff.autoPrint || this.get(key)?.printNext) { this.patch(key, { printNext: false }); await this.print(key) }
    } catch (e) {
      this.patch(key, { busy: null, status: undefined, failed: { stage: 'process', msg: cleanError(e, 'this picture could not be finished.') } })
      const it = this.get(key); if (it) this.onAnnounce(`${this.label(it)} needs a retry`)
    } finally {
      // deleted while it was being made: leave nothing behind
      if (started && !this.get(key) && this.redo?.key !== key) void booth().session.remove(started).catch(() => undefined)
    }
  }
  private lastMs?: ComposeResult['ms']

  /** The originals go to disk even if the sheet fails: with them everything else can be made again. */
  private async saveRaws(key: string, sid: string, frames: Frame[], eng: Engine, ing: Promise<void>[]) {
    for (let n = 0; n < frames.length; n++) {
      const f = frames[n]
      if (f.saved) continue
      try {
        await ing[n]
        // a tethered camera's file is kept exactly as it came, unless it had to be turned upright
        const own = f.url?.startsWith('data:') && !f.turned ? f.url : undefined
        const r = await eng.call<RawResult>('encodeRaw', { cacheKey: `${key}#${n}`, thumbOnly: !!own })
        this.patch(key, i => ({ shots: i.shots.map((x, j) => j === n ? { ...x, thumb: r.thumbUrl } : x) }))
        const sess = await booth().session.saveShot(sid, own ?? r.rawUrl)
        f.saved = true
        this.patch(key, i => ({ shots: i.shots.map((x, j) => j === n ? { ...x, path: sess.shots[n]?.raw ?? x.path } : x) }))
      } catch {
        const it = this.get(key)
        if (it) this.onAnnounce(`the original photo of ${this.label(it)} could not be saved. check the free space on this computer.`)
        return // later shots would end up under the wrong number
      }
    }
    this.live.delete(key)
  }

  private aiChain: Promise<unknown> = Promise.resolve()
  /** chroma-key one frame in the worker, then (if the decision rule says so) run the ai cutout and merge it. Only chroma errors throw. */
  private async keyOne(src: string, n: number, f: Frame, eng: Engine, silent: boolean): Promise<void> {
    const cfg = this.cfg!, ck = `${src}#${n}`
    const tell = (p: Partial<Item>) => { for (const i of this.items) if (i.src === src) this.patch(i.key, p) }
    const r = await eng.call<IngestResult>('ingest', { cacheKey: ck, bitmap: f.bitmap, url: f.url, key: cfg.settings.key, maxDim: KEY_MAX_DIM, hold: true, turn: f.url?.startsWith('data:') && !f.saved ? cfg.settings.turn : 0 }, f.bitmap ? [f.bitmap] : [])
    f.turned = r.turned
    const d = chooseKeyer(cfg.settings.key.mode, r.report ?? undefined)
    if (n === 0 || !silent) tell({ engine: 'chroma', keyNote: d.reason })
    // auto mode with a good green key: the ai still checks the photo, but only to bring back what the key wrongly removed
    // (clothing the screen's colour, a head reaching past the screen). It never changes a good edge.
    const assist = d.engine === 'chroma' && cfg.settings.key.mode === 'auto'
    if (d.engine === 'chroma' && !assist) return
    if (!aiAvailable()) { if (!assist) tell({ keyNote: `${d.reason}, but ai cutout is not available here` }); return }
    if (!silent && !assist) tell({ status: 'cutting you out…' })
    const mode = assist ? 'assist' : d.engine === 'hybrid' ? 'hybrid' : 'ai'
    // one ai cutout at a time: it is the heavy step, and the next guest's capture must not queue behind several at once
    const run = this.aiChain.then(async () => {
      const raw = await eng.call<{ url: string }>('rawForAi', { cacheKey: ck, maxDim: 1280 })
      const png = await Promise.race([
        booth().ai.cutout(raw.url),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('took too long')), assist ? assistTimeoutMs() : aiTimeoutMs()))
      ])
      return eng.call<{ filled: number; restored: number }>('applyMatte', { cacheKey: ck, matteUrl: png, mode })
    })
    this.aiChain = run.catch(() => undefined)
    try {
      const t = performance.now()
      const res = await run
      if (assist) {
        const note = assistNote(res)
        if (note && (n === 0 || !silent)) tell({ keyNote: note })
      } else tell({ engine: d.engine, keyNote: d.reason })
      const w = window as unknown as { __staffAi?: { ms: number; engine: string }[] }
      ;(w.__staffAi ??= []).push({ ms: performance.now() - t, engine: mode })
    } catch (e) {
      // the safety net is optional: the green key result stands
      if (!assist) tell({ engine: 'chroma', keyNote: `${d.reason}, but ai cutout failed (${cleanError(e, 'unknown')}), so the green screen key was used` })
    }
  }

  private record(r: PerfRecord) {
    const w = window as unknown as { __staffPerf?: PerfRecord[] }
    ;(w.__staffPerf ??= []).push(r)
  }

  // ─── the print sheet ───
  private sig = (i: Item) => JSON.stringify([i.sceneId, i.frameId ?? '', i.best, i.ticket, i.variant])
  /** Builds (or rebuilds) an item's sheet and saves it. Choices made meanwhile are picked up before it finishes. Never throws. */
  private build(key: string, onSent?: () => void): Promise<boolean> {
    const running = this.building.get(key)
    if (running) return running
    const run = (async () => {
      try {
        for (;;) {
          const it = this.get(key); if (!it?.sessionId) return false
          const want = this.sig(it)
          this.patch(key, { busy: 'processing', failed: it.failed?.stage === 'process' ? null : it.failed })
          const res = await this.composeFor(it, onSent); onSent = undefined
          const cur = this.get(key); if (!cur) return false
          if (this.sig(cur) !== want) continue // changed while it was being made
          const sess = await booth().session.saveComposite(it.sessionId, res.sheetUrl, res.photoUrl)
          this.lastMs = res.ms
          const now = this.get(key); if (!now) return false
          const same = this.sig(now) === want
          this.patch(key, { thumb: res.thumbUrl, compositePath: sess.composite ?? 'saved', photoPath: sess.photo, failed: null, ...(same ? { busy: null, status: undefined } : {}) })
          if (!same) continue
          this.watchShare()
          this.onReady(this.get(key)!, res.photoUrl ?? res.sheetUrl)
          return true
        }
      } catch (e) {
        this.patch(key, { busy: null, status: undefined, failed: { stage: 'process', msg: cleanError(e, 'the picture could not be made.') } })
        return false
      } finally { onSent?.(); this.building.delete(key) }
    })()
    this.building.set(key, run)
    return run
  }

  private async file(file?: string): Promise<FileRef | undefined> {
    if (!file) return undefined
    const url = await assetUrl(file).catch(() => '')
    return url ? { file, url } : undefined
  }

  private async composeFor(it: Item, onSent?: () => void): Promise<ComposeResult> {
    const cfg = this.cfg!, eng = await this.eng(), { layout, settings } = cfg
    const scene = this.sceneOf(it.sceneId) ?? cfg.scenes[0]
    if (!scene) throw new Error('there are no backdrops yet. add one in admin, scenes.')
    const [bg, foreground, frame, template, link] = await Promise.all([
      this.file(scene.file), this.file(scene.foreground), this.file(cfg.frames.find(f => f.id === it.frameId)?.file), this.file(layout.template), it.practice ? null : this.reserve(it.sessionId!)
    ])
    if (!bg) throw new Error(`the picture for “${scene.name}” is missing. pick another scene.`)
    const n = photosOn(cfg), all = it.shots.map((_, k) => k)
    const order = n > 1 ? [it.best, ...all.filter(k => k !== it.best)] : [it.best]
    const msg: ComposeMsg = {
      shots: order.map(k => ({ cacheKey: `${it.src}#${k}` })), key: settings.key, keyMaxDim: KEY_MAX_DIM,
      scene: { ...bg, foreground, anchor: scene.anchor, crop: scene.crop, focus: scene.focus, look: scene.look, orientation: scene.orientation },
      frame, layout, template, footerText: layout.footerText ?? settings.venueName,
      ticket: layout.showTicket === false || it.ticket === undefined && !it.practice ? undefined : this.label(it),
      qr: link && layout.qrCode ? qrMatrix(link.guestUrl) : undefined, autoSize: settings.autoSize !== false
    }
    try { const p = eng.call<ComposeResult>('compose', msg); onSent?.(); return await p }
    catch (e) {
      if (!(e instanceof Error) || !e.message.startsWith(NEEDRAW)) throw e
      await this.rekey(it, order, eng)
      return eng.call<ComposeResult>('compose', msg)
    } finally { onSent?.() }
  }
  /** the worker no longer has these frames (reload, or many captures later): cut them out again from the originals */
  private async rekey(it: Item, order: number[], eng: Engine) {
    for (const n of order) {
      const path = this.get(it.key)?.shots[n]?.path, url = path ? await booth().library.imageUrl(path) : this.live.get(it.src)?.[n]?.url
      if (!url) throw new Error('the original photo is gone, so this picture cannot be changed any more.')
      await this.keyOne(it.src, n, { url, saved: !!path }, eng, false)
      await eng.call('release', { cacheKey: `${it.src}#${n}` })
    }
    this.patch(it.key, { status: undefined })
  }

  // ─── edits ───
  /** change scene / frame / best-of-burst: rebuilt from the kept cut-out, no recapture */
  async recompose(key: string, p: { sceneId?: string; frameId?: string | null; best?: number }) {
    const it = this.get(key); if (!it) return
    this.patch(key, { ...(p.sceneId ? { sceneId: p.sceneId } : {}), ...(p.frameId !== undefined ? { frameId: p.frameId ?? undefined } : {}), ...(p.best !== undefined ? { best: p.best } : {}) })
    if (!it.sessionId) return // its first sheet is still being made and picks the new choice up
    const busy = this.building.has(key)
    this.sync(key)
    if (await this.build(key) && !busy) this.onAnnounce(`${this.label(it)} updated`)
  }
  /** everything made from the same capture, the original first */
  party(it: Item): Item[] {
    const root = it.variantOf ?? it.sessionId
    return root ? this.items.filter(i => i.sessionId === root || i.variantOf === root).sort((a, b) => (a.variant ?? 1) - (b.variant ?? 1)) : [it]
  }
  /** One more picture of the same capture on another backdrop ('A012-2'). Returns its key at once; the picture follows. */
  another(key: string, sceneId: string): string | undefined {
    const it = this.get(key); if (!it?.sessionId) return undefined
    const root = it.variantOf ?? it.sessionId, k2 = `t${Date.now().toString(36)}${(++this.seq).toString(36)}`
    const item: Item = {
      ...it, key: k2, sessionId: undefined, variantOf: root, variant: it.practice ? undefined : nextVariant(this.items, root), createdAt: Date.now(), sceneId, copies: this.cfg!.staff.copies, printed: 0, pdfs: 0,
      busy: 'processing', status: undefined, print: undefined, failed: null, thumb: undefined, compositePath: undefined, photoPath: undefined, sale: undefined, prepaid: undefined, shareId: undefined, guestUrl: undefined, emailed: false, readyMs: undefined
    }
    this.setItems([item, ...this.items])
    void this.makeAnother(it, item)
    return k2
  }
  private async makeAnother(it: Item, item: Item) {
    try {
      await this.saving.get(it.src) // the original must be on disk before it can be copied
      const s = await booth().session.duplicate(it.sessionId!)
      if (!this.get(item.key)) { await booth().session.remove(s.id); return }
      this.patch(item.key, i => ({ sessionId: s.id, shots: s.shots.map((x, n) => ({ path: x.raw, thumb: i.shots[n]?.thumb })) }))
      this.sync(item.key)
      if (await this.build(item.key)) this.onAnnounce(`${this.label(item)} is ready`)
    } catch (e) {
      this.patch(item.key, { busy: null, failed: { stage: 'process', msg: cleanError(e, 'the second picture could not be made.') } })
    }
  }

  setLabel(key: string, label: string) { this.patch(key, { label }); this.sync(key) }
  setCopies(key: string, copies: number) { this.patch(key, { copies: Math.min(10, Math.max(1, copies)) }); const i = this.get(key); if (i) this.saveMeta(i) }
  /** what the guest bought (null = nothing). Sets the number of copies to what is in the package. */
  sell(key: string, p: PhotoPackage | null) {
    const it = this.get(key); if (!it) return
    const sale = p ? saleOf(p) : undefined
    this.patch(key, { sale, ...(p && p.prints > 0 ? { copies: Math.min(10, p.prints) } : {}) })
    this.sync(key, { sale: sale ?? null })
    this.onAnnounce(p ? `${this.label(it)}: ${p.name}` : `${this.label(it)}: sale removed`)
  }
  /**
   * imagination station: a prepaid package from a ticket order was used for this photo (null: it was taken back). Call it only
   * after tickets has said yes: this is what makes the photo count as prepaid. Like a sale, it sets the copies to what is in the package.
   */
  prepay(key: string, link: TicketLink | null) {
    const it = this.get(key); if (!it) return
    this.patch(key, { prepaid: link ?? undefined, ...(link && link.prints > 0 ? { copies: Math.min(10, link.prints) } : {}) })
    this.sync(key, { prepaid: link })
    this.onAnnounce(link ? `${this.label(it)} is prepaid: ${link.label}` : `${this.label(it)}: the prepaid package was given back`)
  }

  // ─── printing: the queue in the main process reports every step ───
  private onPrint(e: PrintJobEvent) {
    const it = this.items.find(i => i.sessionId === e.sessionId)
    const mine = this.jobs.get(e.sessionId) ?? new Map<string, PrintJobEvent>()
    const over = e.status === 'done' || e.status === 'failed' || e.status === 'cancelled'
    if (over) mine.delete(e.jobId); else mine.set(e.jobId, e)
    if (mine.size) this.jobs.set(e.sessionId, mine); else this.jobs.delete(e.sessionId)
    if (!it) return
    const active = [...mine.values()].find(j => j.status !== 'queued') ?? [...mine.values()][0]
    const print: PrintState | undefined = active && { jobId: active.jobId, copies: active.copies, phase: active.status === 'queued' ? 'queued' : active.status === 'retrying' ? 'retrying' : 'printing' }
    if (e.status === 'done') {
      this.patch(it.key, i => ({ print, failed: i.failed?.stage === 'print' ? null : i.failed, printed: i.printed + e.copies, pdfs: i.pdfs + (e.virtual && !i.practice ? e.copies : 0) }))
      this.onAnnounce(it.practice ? 'practice print done (no paper used)' : e.virtual ? `${this.label(it)} saved as a pdf` : `${this.label(it)} sent to the printer`)
    } else if (e.status === 'failed') {
      this.patch(it.key, { print, failed: { stage: 'print', msg: cleanError(e.error, 'the printer did not take this one.'), code: e.code } })
      this.onAnnounce(`${this.label(it)} did not print`)
    } else this.patch(it.key, { print, ...(over ? {} : { failed: null }) })
  }

  async print(key: string, copies?: number) {
    const now = this.get(key); if (!now) return
    if (now.print) { this.onAnnounce(`${this.label(now)} is already on its way`); return } // a second press must not cost a second sheet
    if (now.busy && !now.compositePath) { this.patch(key, { printNext: true }); this.onAnnounce(`${this.label(now)} prints as soon as it is ready`); return }
    await this.building.get(key)
    const it = this.get(key); if (!it?.sessionId || !it.compositePath || it.failed?.stage === 'process') return
    // a printer that reports itself offline is asked again when staff insist: some drivers get this wrong
    const force = it.failed?.code === 'printer-offline'
    this.patch(key, { failed: null, print: it.print ?? { copies: copies ?? it.copies, phase: 'queued' } })
    try { await booth().printer.print(it.sessionId, copies ?? it.copies, { staff: true, practice: !!it.practice, force }) }
    catch (e) {
      this.patch(key, { print: undefined, failed: { stage: 'print', msg: cleanError(e, 'the printer did not take this one.') } })
      this.onAnnounce(`${this.label(it)} did not print`)
    }
  }
  /** takes a job off the queue. false = it is already at the printer */
  async cancelPrint(key: string): Promise<boolean> {
    const it = this.get(key), waiting = it?.sessionId ? [...(this.jobs.get(it.sessionId)?.values() ?? [])].filter(j => j.status === 'queued') : []
    let any = false
    for (const j of waiting) any = await booth().printer.cancel(j.jobId).catch(() => false) || any
    if (it) this.onAnnounce(any ? `${this.label(it)} taken off the print queue` : `${this.label(it)} is already at the printer`)
    return any
  }
  async printAll(keys: string[]) { for (const k of keys) await this.print(k) }

  async retry(key: string) {
    const it = this.get(key); if (!it?.failed) return
    if (it.failed.stage === 'print') return this.print(key)
    const frames = this.live.get(key)
    if (frames) { // it stopped before everything was on disk: carry on from the frames that are still here
      this.patch(key, { busy: 'processing', failed: null })
      return this.process(key, frames, performance.now())
    }
    await this.build(key)
  }

  // ─── retake, delete ───
  private drop(key: string) { this.items = this.items.filter(i => i.key !== key); this.emit() }
  private forget(it: Item) { if (!this.items.some(i => i.src === it.src)) void this.eng().then(e => e.call('forget', { prefix: `${it.src}#` })).catch(() => {}) }
  /** Take this photo again: it leaves the list, and the next capture gets its number. Undo until then. */
  retake(key: string) {
    const it = this.get(key); if (!it) return
    if (it.print) void this.cancelPrint(key)
    if (it.practice) { void this.erase(key); return }
    if (this.redo) this.keepRetaken()
    this.redo = it
    this.drop(key)
    if (it.sessionId) void booth().session.update(it.sessionId, { removed: true }).catch(() => undefined)
    this.onAnnounce(`line the group up again. the next photo is ${this.label(it)}.`)
  }
  /** undo a retake */
  keepRetaken() {
    const it = this.redo; if (!it) return
    this.redo = null
    if (it.sessionId) void booth().session.update(it.sessionId, { removed: false }).catch(() => undefined)
    this.setItems([...this.items, { ...it, busy: null, print: undefined }])
    if (it.sessionId && !it.compositePath) void this.build(it.key)
    this.onAnnounce(`${this.label(it)} is back`)
  }
  /** Deletes the pictures for good: from this computer, and from the web gallery if they were shared. */
  async erase(key: string) {
    const it = this.get(key); if (!it) return
    if (it.print) await this.cancelPrint(key)
    this.drop(key); this.live.delete(key); this.forget(it)
    try {
      if (it.sessionId) await booth().session.remove(it.sessionId)
      if (!it.practice) this.onAnnounce(`${this.label(it)} is deleted for good`)
    } catch (e) {
      this.setItems([...this.items, it])
      this.onAnnounce(`${this.label(it)} could not be deleted. ${cleanError(e)}`)
    }
  }
  /** practice is over: nothing of it stays */
  async endPractice() { for (const i of this.items.filter(x => x.practice)) await this.erase(i.key) }

  // ─── handing pictures over ───
  /** the guest link for a session (null when sharing is off) */
  private reserve(sessionId: string): Promise<{ shareId: string; guestUrl: string } | null> {
    if (!this.cfg?.shareEnabled) return Promise.resolve(null)
    let p = this.qr.get(sessionId)
    if (!p) {
      p = booth().share.reserve(sessionId).catch(() => null)
      this.qr.set(sessionId, p)
      void p.then(r => {
        const it = this.items.find(i => i.sessionId === sessionId)
        if (r && it) this.patch(it.key, { shareId: r.shareId, guestUrl: r.guestUrl, sharing: !it.compositePath || it.sharing })
        if (!r) this.qr.delete(sessionId)
      })
    }
    return p
  }
  async email(key: string, address: string, marketing: boolean) {
    const it = this.get(key); if (!it?.sessionId) throw new Error('this photo isn’t ready yet')
    const r = await this.reserve(it.sessionId); if (!r) throw new Error('online sharing is switched off in admin')
    await booth().share.email(r.shareId, address, true, marketing)
    this.patch(key, { emailed: true })
    this.onAnnounce(`${this.label(it)} is on its way by email`)
  }
  /** a picture to save or show: the finished photo, the untouched original, or the people on their own (transparent) */
  async picture(key: string, kind: PictureKind): Promise<{ name: string; url: string } | undefined> {
    const it = this.get(key); if (!it) return undefined
    const name = pictureName(this.label(it), it.label, kind === 'photo' ? '' : kind)
    if (kind === 'cutout') {
      const eng = await this.eng(), msg = { cacheKey: `${it.src}#${it.best}` }
      try { return { name, url: await eng.call<string>('cutout', msg) } }
      catch (e) {
        if (!(e instanceof Error) || !e.message.startsWith(NEEDRAW)) throw e
        await this.rekey(it, [it.best], eng)
        return { name, url: await eng.call<string>('cutout', msg) }
      }
    }
    if (kind === 'original') await this.saving.get(it.src)
    const file = kind === 'original' ? this.get(key)?.shots[it.best]?.path : it.photoPath ?? it.compositePath
    const url = file ? await booth().library.imageUrl(file) : ''
    return url ? { name, url } : undefined
  }

  // ─── share upload progress (per-item "sharing" chip) ───
  private watchShare() {
    if (this.shareTimer || !this.cfg?.shareEnabled) return
    let n = 0
    const tick = async () => {
      n++
      const st = await booth().share.status().catch(() => ({ pending: 0, failed: 0, total: 0 }))
      if (st.pending === 0 || n > 40) {
        window.clearInterval(this.shareTimer); this.shareTimer = 0
        this.items = this.items.map(i => i.sharing ? { ...i, sharing: false } : i); this.emit()
      }
    }
    this.shareTimer = window.setInterval(tick, 2000)
  }
  dispose() { window.clearInterval(this.shareTimer); this.shareTimer = 0; this.offPrint?.(); this.offPrint = undefined }
}

/** plain words for what the ai safety net fixed, or '' when it changed (almost) nothing */
export function assistNote(r: { filled: number; restored: number }): string {
  const parts: string[] = []
  if (r.filled >= 0.002) parts.push('kept clothing that matched the screen')
  if (r.restored >= 0.002) parts.push('kept the part of you outside the green screen')
  return parts.length ? `green screen key; ai ${parts.join(' and ')}` : ''
}
