import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { CameraDevice, CameraDriver } from '@shared/types'
import { CameraError, RAW_EXT, isJpeg } from './exec'
import { log } from '../logger'
import { sleep } from '../util'

export const FOLDER_CAMERA: CameraDevice = { id: 'folder:hot', label: 'Photos from a folder (any camera software)', kind: 'folder' }
const PHOTO_EXT = /\.(jpe?g|png|tiff?)$/i

export interface FolderOptions {
  /** the folder to watch, looked up on every connect so a new choice takes effect */
  dir: () => Promise<string>
  /** the default folder is made if missing; a folder someone chose is not (it may be on an unplugged drive) */
  create: () => Promise<boolean>
  pollMs?: number; settleMs?: number; waitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number
}

/**
 * Works with every camera: the maker's own software (EOS Utility, NX Tether, Imaging Edge…) saves each photo into a folder and
 * the booth picks it up. The booth's capture button runs the countdown, then waits for the photo; a photo taken with the
 * camera's own button is picked up as well. The original files are only read, never moved or deleted.
 */
export class FolderCamera implements CameraDriver {
  readonly kind = 'folder' as const
  readonly prefix = 'folder:'
  /** a photo arrived while nobody was waiting for one */
  onPhoto?: (jpeg: Buffer, name: string) => void
  /** the folder went away */
  onLost?: (e: Error) => void
  private folder?: string
  private seen = new Map<string, number>() // file name -> last modified (a re-used name with a new time is a new photo)
  private pending = new Map<string, { size: number; at: number }>()
  private waiter?: { resolve(b: Buffer): void; reject(e: Error): void }
  private run = 0
  private rawSince?: number
  constructor(private readonly o: FolderOptions) {}

  async list(): Promise<CameraDevice[]> { return [{ ...FOLDER_CAMERA }] }

  async connect(_id: string): Promise<CameraDevice> {
    await this.disconnect()
    const dir = await this.o.dir()
    if (await this.o.create()) await mkdir(dir, { recursive: true }).catch(() => undefined)
    let names: Map<string, number>
    try { names = await this.scan(dir) } catch { throw new CameraError('no-device', `photo folder not found: ${dir}`) }
    this.seen = names // whatever is there already was taken earlier
    this.folder = dir
    void this.watch(++this.run, dir)
    return { ...FOLDER_CAMERA }
  }

  /** Waits for the next photo. */
  capture(): Promise<Buffer> {
    if (!this.folder) return Promise.reject(new CameraError('not-connected', 'the photo folder is not being watched'))
    this.waiter?.reject(new CameraError('no-photo', 'replaced by a newer capture'))
    return new Promise<Buffer>((resolve, reject) => {
      const w = {
        resolve: (b: Buffer) => { clearTimeout(t); if (this.waiter === w) this.waiter = undefined; resolve(b) },
        reject: (e: Error) => { clearTimeout(t); if (this.waiter === w) this.waiter = undefined; reject(e) }
      }
      const t = setTimeout(() => w.reject(new CameraError('no-photo', 'no photo arrived in the folder')), this.o.waitMs ?? 25_000)
      this.waiter = w
    })
  }

  async disconnect(): Promise<void> {
    this.run++
    this.folder = undefined
    this.pending.clear()
    this.waiter?.reject(new CameraError('not-connected', 'the photo folder was closed'))
  }

  private async scan(dir: string): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    for (const n of await readdir(dir)) {
      if (n.startsWith('.') || !(PHOTO_EXT.test(n) || RAW_EXT.test(n))) continue
      const known = this.seen.get(n)
      if (known !== undefined && this.folder === dir) { out.set(n, known); continue }
      try { out.set(n, (await stat(join(dir, n))).mtimeMs) } catch { /* gone again */ }
    }
    return out
  }

  private async watch(run: number, dir: string): Promise<void> {
    const wait = this.o.sleep ?? sleep, now = this.o.now ?? Date.now
    const settle = this.o.settleMs ?? 350
    let misses = 0
    while (run === this.run) {
      await wait(this.o.pollMs ?? 400)
      if (run !== this.run) return
      let names: string[]
      try { names = (await readdir(dir)).filter(n => !n.startsWith('.')); misses = 0 } catch (e) {
        if (++misses < 3) continue
        this.run++; this.folder = undefined
        const err = new CameraError('no-device', `photo folder not found: ${dir} (${e instanceof Error ? e.message : e})`)
        this.waiter?.reject(err); this.onLost?.(err)
        return
      }
      const fresh = names.filter(n => !this.seen.has(n)).sort()
      const ready: string[] = []
      for (const n of fresh) {
        if (RAW_EXT.test(n)) { this.seen.set(n, 0); this.rawSince ??= now(); continue }
        if (!PHOTO_EXT.test(n)) continue
        let size: number
        try { size = (await stat(join(dir, n))).size } catch { continue }
        const p = this.pending.get(n)
        // still being written until its size has stopped changing for a moment
        if (!p || p.size !== size || !size) { this.pending.set(n, { size, at: now() }); continue }
        if (now() - p.at >= settle) ready.push(n)
      }
      for (const n of ready) {
        this.pending.delete(n); this.seen.set(n, 0); this.rawSince = undefined
        try {
          const buf = await readFile(join(dir, n))
          const jpeg = isJpeg(buf) ? buf : await sharp(buf).rotate().jpeg({ quality: 95 }).toBuffer()
          if (this.waiter) this.waiter.resolve(jpeg); else this.onPhoto?.(jpeg, n)
        } catch (e) { log.warn(`could not read ${n} from the photo folder`, e) }
      }
      // raw files only, and no jpeg beside them after a few seconds: say so instead of waiting for ever
      if (this.waiter && this.rawSince !== undefined && now() - this.rawSince > 4000 && !this.pending.size) {
        this.rawSince = undefined
        this.waiter.reject(new CameraError('raw-only', 'only raw files arrived in the folder'))
      } else if (!this.waiter) this.rawSince = undefined
    }
  }
}
