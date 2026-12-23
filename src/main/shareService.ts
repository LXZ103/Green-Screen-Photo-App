import { join } from 'node:path'
import type { BoothAPI, Session, ShareSettings } from '@shared/types'
import { ShareClient, ShareQueue, newShareId, nodeQueueFs } from './share'
import type { FetchLike } from './share'
import type { SettingsStore } from './store/settings'
import type { SessionStore } from './store/sessions'
import { log } from './logger'

type ShareApi = BoothAPI['share']

/**
 * Glue between the booth and the cloud gallery. Offline-first: every network call goes through the persisted
 * ShareQueue, so a dead wifi link never blocks a guest. When sharing is not configured everything is a no-op.
 */
export class ShareService {
  private queue: ShareQueue
  /** sharing as it is switched on right now; undefined = off or not fully filled in */
  private cfg: ShareSettings | undefined
  /** where this booth's online copies live, kept while sharing is switched off so a deleted photo can still be taken down */
  private creds: ShareSettings | undefined
  private reserved = new Map<string, { shareId: string; guestUrl: string }>()

  constructor(private o: { dataDir: string; settings: SettingsStore; sessions: SessionStore; fetchImpl?: FetchLike }) {
    const client = new ShareClient(() => {
      const c = this.cfg ?? this.creds
      return { baseUrl: c?.baseUrl ?? 'http://invalid.local', venueId: c?.venueId ?? '', apiKey: c?.apiKey ?? '' }
    }, o.fetchImpl)
    // switched off means off: photos and emails wait on this computer. taking a photo down is never held back
    this.queue = new ShareQueue({ dir: join(o.dataDir, 'share-queue'), client, fs: nodeQueueFs, hold: kind => kind === 'delete' ? !this.creds : !this.cfg })
    this.queue.on('failed', e => log.error(`share ${e.kind} failed (${e.shareId}): ${e.error}`))
  }

  async start(): Promise<void> { await this.refresh(); await this.queue.start() }
  async stop(): Promise<void> { await this.queue.flush().catch(() => {}); this.queue.stop() }

  /** re-read settings; returns the active config or undefined when sharing is off/incomplete */
  private async refresh(): Promise<ShareSettings | undefined> {
    const s = (await this.o.settings.get()).share
    const before = `${!!this.cfg}${!!this.creds}`
    this.creds = s && s.baseUrl && s.venueId && s.apiKey ? s : undefined
    this.cfg = this.creds?.enabled ? this.creds : undefined
    if (`${!!this.cfg}${!!this.creds}` !== before) this.queue.poke()
    return this.cfg
  }

  /** Sharing settings were just saved: what waits and what goes out follows them at once. */
  async settingsChanged(): Promise<void> { await this.refresh() }

  async enabled(): Promise<boolean> { return !!(await this.refresh()) }

  /** One link per photo for good: it is kept with the session, so a reprint next week or a restart still shows the same code. */
  async reserve(sessionId: string) {
    if (!(await this.refresh())) return null
    const base = this.cfg!.baseUrl.replace(/\/+$/, '')
    const hit = this.reserved.get(sessionId)
    if (hit?.guestUrl.startsWith(base + '/')) return hit
    const saved = await this.o.sessions.get(sessionId)
    const shareId = saved?.shareId && saved.guestUrl?.startsWith(base + '/') ? saved.shareId : newShareId()
    const r = { shareId, guestUrl: `${base}/g/${shareId}` }
    this.reserved.set(sessionId, r)
    if (saved && saved.shareId !== shareId) await this.o.sessions.update(sessionId, s => { s.shareId = r.shareId; s.guestUrl = r.guestUrl }).catch(e => log.warn('could not keep the guest link', e))
    if (this.reserved.size > 200) this.reserved.delete(this.reserved.keys().next().value as string)
    return r
  }

  /** Called after the final picture is saved. Uploads only if a link was reserved for this session: the clean photo when there is one, else the sheet. */
  async onComposite(session: Session): Promise<void> {
    const r = this.reserved.get(session.id) ?? (session.shareId ? { shareId: session.shareId } : undefined)
    const file = session.photo ?? session.composite
    if (!r || !file || !(await this.refresh())) return
    const layout = (await this.o.settings.get()).defaultLayoutId
    this.queue.enqueueUpload({
      sessionId: session.id, filePath: join(this.o.dataDir, file), shareId: r.shareId,
      meta: { createdAt: session.createdAt, scene: session.sceneId, layout }
    })
  }

  /**
   * The photo was deleted at the booth: nothing about it is sent any more, and its online copy is taken down. That happens with
   * sharing switched off too, as long as the booth still has the address and key of the place the copy went to.
   */
  async onRemove(session: Session): Promise<void> {
    this.reserved.delete(session.id)
    if (!session.shareId) return
    await this.refresh()
    const base = this.creds?.baseUrl.replace(/\/+$/, '')
    if (base && (!session.guestUrl || session.guestUrl.startsWith(base + '/'))) { this.queue.enqueueDelete(session.shareId); return }
    this.queue.drop(session.shareId)
    if (session.guestUrl) log.warn(`a deleted photo may still be online at ${session.guestUrl.replace(/\/g\/.*$/, '')}: this booth no longer has the key for that address`)
  }

  async email(shareId: string, email: string, consent: boolean, marketingOptIn: boolean) {
    if (!consent) throw new Error('consent required')
    if (!(await this.refresh())) throw new Error('sharing is not configured')
    const r = this.queue.enqueueEmail({ shareId, email, consent, marketingOptIn })
    const sid = [...this.reserved.entries()].find(([, v]) => v.shareId === shareId)?.[0]
      ?? (await this.o.sessions.list(400)).find(s => s.shareId === shareId)?.id
    if (sid) await this.o.sessions.patch(sid, { emailed: marketingOptIn ? email : 'yes' }).catch(() => {})
    return r
  }

  status() { const { pending, failed, total } = this.queue.status(); return { pending, failed, total } }
  api(): ShareApi {
    return {
      enabled: () => this.enabled(), reserve: id => this.reserve(id),
      email: (a, b, c, d) => this.email(a, b, c, d), status: async () => this.status()
    }
  }
}
