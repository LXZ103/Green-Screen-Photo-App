import { copyFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { ImageData64, Session, SessionPatch } from '@shared/types'
import { dayKey } from '@shared/report'
import { Mutex, parseDataUrl, readJson, writeJsonAtomic } from '../util'

export interface StoredSession extends Session { purgedAt?: number }
export interface StatsSummary { sessions: number; prints: number; byScene: Record<string, number>; byDay: Record<string, number> }

export { dayKey }
/** session ids start with their creation time, so a day's sessions can be found without opening every file */
const idTime = (id: string): number => parseInt(id.split('-')[0], 36)

/** Sessions live in <dataDir>/sessions/<id>/{session.json,raw/,keyed/,composite/}. Paths in Session are relative to dataDir (posix). */
export class SessionStore {
  private readonly mutex = new Mutex()
  private readonly root: string
  constructor(private readonly dataDir: string, private readonly now: () => number = Date.now) { this.root = join(dataDir, 'sessions') }

  private dir(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('invalid session id')
    return join(this.root, id)
  }
  private jsonFile(id: string): string { return join(this.dir(id), 'session.json') }

  async start(): Promise<Session> {
    const createdAt = this.now()
    const id = `${createdAt.toString(36)}-${randomBytes(3).toString('hex')}`
    const s: StoredSession = { id, createdAt, shots: [], printed: 0 }
    await mkdir(this.dir(id), { recursive: true })
    await writeJsonAtomic(this.jsonFile(id), s)
    return s
  }

  async get(id: string): Promise<Session | undefined> {
    try { return await readJson<StoredSession | undefined>(this.jsonFile(id), undefined) } catch { return undefined }
  }

  /** Serialized read-modify-write on one session. */
  update(id: string, fn: (s: StoredSession) => void | Promise<void>): Promise<Session> {
    return this.mutex.run(async () => {
      const s = (await this.get(id)) as StoredSession | undefined
      if (!s) throw new Error(`session ${id} not found`)
      await fn(s)
      await writeJsonAtomic(this.jsonFile(id), s)
      return s
    })
  }

  patch(id: string, p: SessionPatch): Promise<Session> {
    return this.update(id, s => {
      if (p.sceneId !== undefined) s.sceneId = p.sceneId
      if (p.frameId !== undefined) s.frameId = p.frameId
      if (p.emailed !== undefined) s.emailed = p.emailed
      if (p.test !== undefined) s.test = p.test
      if (p.ticket !== undefined) s.ticket = p.ticket
      if (p.label !== undefined) s.label = String(p.label).slice(0, 80)
      if (p.removed !== undefined) { if (p.removed) s.removed = true; else delete s.removed }
      if (p.variant !== undefined) s.variant = p.variant
      if (p.sale === null) delete s.sale
      else if (p.sale) s.sale = { name: String(p.sale.name).slice(0, 80), price: Math.max(0, Number(p.sale.price) || 0), at: p.sale.at || this.now(), ...(p.sale.packageId ? { packageId: p.sale.packageId } : {}) }
      // paid with a ticket order: remembered so the day's numbers can count prepaid photos. null takes it off again (the use was undone)
      if (p.prepaid === null) delete s.prepaid
      else if (p.prepaid) {
        const t = p.prepaid, id = (v: unknown) => String(v ?? '').slice(0, 120)
        if (id(t.entitlementId) && id(t.redemptionId)) s.prepaid = {
          order: id(t.order), entitlementId: id(t.entitlementId), redemptionId: id(t.redemptionId), label: String(t.label ?? '').slice(0, 80),
          prints: Math.max(0, Math.floor(Number(t.prints) || 0)), digital: t.digital === true, at: Number(t.at) || this.now()
        }
      }
    })
  }

  /** The same capture again, for another backdrop: copies the original shots so either one can be deleted on its own. */
  async duplicate(id: string): Promise<Session> {
    const src = await this.get(id)
    if (!src?.shots.length) throw new Error('the original photo is no longer on this computer')
    const root = src.variantOf ?? src.id
    const copy = await this.start()
    return this.update(copy.id, async s => {
      for (const [i, shot] of src.shots.entries()) {
        const out: Session['shots'][number] = { raw: '' }
        for (const k of ['raw', 'keyed'] as const) {
          const from = shot[k]
          if (!from) continue
          const rel = `sessions/${s.id}/${k}/shot-${i + 1}.${from.split('.').pop()}`
          await mkdir(join(this.dir(s.id), k), { recursive: true })
          await copyFile(join(this.dataDir, from), join(this.dataDir, rel))
          out[k] = rel
        }
        s.shots.push(out)
      }
      s.variantOf = root
      if (src.ticket !== undefined) s.ticket = src.ticket
      if (src.label) s.label = src.label
      if (src.test) s.test = true
    })
  }

  /** Deletes the pictures and the record for good. */
  async remove(id: string): Promise<Session | undefined> {
    const s = await this.get(id)
    await this.mutex.run(() => rm(this.dir(id), { recursive: true, force: true }))
    return s
  }

  private async writeImage(id: string, sub: string, name: string, dataUrl: ImageData64): Promise<string> {
    const { buf, ext } = parseDataUrl(dataUrl)
    const rel = `sessions/${id}/${sub}/${name}.${ext}`
    await mkdir(join(this.dir(id), sub), { recursive: true })
    await writeFile(join(this.dataDir, rel), buf)
    return rel
  }

  saveShot(id: string, dataUrl: ImageData64): Promise<Session> {
    return this.update(id, async s => {
      const raw = await this.writeImage(id, 'raw', `shot-${s.shots.length + 1}`, dataUrl)
      s.shots.push({ raw })
    })
  }

  /** Extra (not in BoothAPI): store the keyed PNG for shot `index`. */
  saveKeyed(id: string, index: number, dataUrl: ImageData64): Promise<Session> {
    return this.update(id, async s => {
      if (!s.shots[index]) throw new Error(`shot ${index} not found`)
      s.shots[index].keyed = await this.writeImage(id, 'keyed', `shot-${index + 1}`, dataUrl)
    })
  }

  saveComposite(id: string, dataUrl: ImageData64, photo?: ImageData64): Promise<Session> {
    return this.update(id, async s => {
      s.composite = await this.writeImage(id, 'composite', 'composite', dataUrl)
      if (photo) s.photo = await this.writeImage(id, 'composite', 'photo', photo); else delete s.photo
    })
  }

  private async ids(): Promise<string[]> {
    try { return (await readdir(this.root)).sort((a, b) => (idTime(b) || 0) - (idTime(a) || 0)) } catch { return [] }
  }
  /** newest first */
  async list(limit?: number): Promise<Session[]> {
    const names = await this.ids(), out: Session[] = []
    const want = limit && limit > 0 ? limit : Infinity
    for (let i = 0; i < names.length && out.length < want; i += 64) {
      out.push(...(await Promise.all(names.slice(i, i + 64).map(n => this.get(n)))).filter((s): s is Session => !!s))
    }
    out.sort((a, b) => b.createdAt - a.createdAt)
    return want === Infinity ? out : out.slice(0, want)
  }
  /** one day's sessions, oldest first */
  async onDay(day: string): Promise<Session[]> {
    const names = (await this.ids()).filter(n => dayKey(idTime(n)) === day)
    return (await Promise.all(names.map(n => this.get(n)))).filter((s): s is Session => !!s).sort((a, b) => a.createdAt - b.createdAt)
  }

  async stats(): Promise<StatsSummary> {
    const out: StatsSummary = { sessions: 0, prints: 0, byScene: {}, byDay: {} }
    for (const s of await this.list()) {
      if (s.test || s.removed) continue
      out.sessions++
      out.prints += s.printed
      if (s.sceneId) out.byScene[s.sceneId] = (out.byScene[s.sceneId] ?? 0) + 1
      const d = dayKey(s.createdAt)
      out.byDay[d] = (out.byDay[d] ?? 0) + 1
    }
    return out
  }

  /** Delete image files of sessions older than `days`; session.json (stats) is kept with shots cleared. Returns purged count. */
  purgeOlderThan(days: number): Promise<number> {
    if (!(days > 0)) return Promise.resolve(0)
    return this.mutex.run(async () => {
      const cutoff = this.now() - days * 86_400_000
      let n = 0
      for (const s of (await this.list()) as StoredSession[]) {
        if (s.createdAt >= cutoff || s.purgedAt) continue
        for (const sub of ['raw', 'keyed', 'composite']) await rm(join(this.dir(s.id), sub), { recursive: true, force: true })
        s.shots = []
        delete s.composite; delete s.photo
        delete s.label; if (s.emailed) s.emailed = 'yes' // names and addresses go with the pictures; the counts stay
        s.purgedAt = this.now()
        await writeJsonAtomic(this.jsonFile(s.id), s)
        n++
      }
      return n
    })
  }
}

/** Run `fn` now and every 24h (timer unref'd). Returns stop(). */
export function scheduleDaily(fn: () => Promise<unknown>, onError: (e: unknown) => void = () => undefined): () => void {
  const run = () => { fn().catch(onError) }
  const first = setTimeout(run, 30_000)
  const t = setInterval(run, 86_400_000)
  first.unref?.(); t.unref?.()
  return () => { clearTimeout(first); clearInterval(t) }
}
