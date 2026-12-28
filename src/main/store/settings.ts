import { join } from 'node:path'
import { DEFAULT_KEY, DEFAULT_SETTINGS, type VenueSettings } from '@shared/types'
import { Mutex, readJson, writeJsonAtomic } from '../util'

/** Main-process-only extension of VenueSettings (types.ts is frozen). Stored in the same settings.json. */
export interface StoredSettings extends VenueSettings {
  /** Delete session image files older than this many days. 0 = keep forever. Default 30. */
  retentionDays?: number
}
export const DEFAULT_RETENTION_DAYS = 30

/** only a real object is merged in: a settings file edited by hand may hold anything */
const part = (v: unknown): object => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})

export function mergeSettings(base: StoredSettings, patch: Partial<StoredSettings> | undefined): StoredSettings {
  const p = patch ?? {}
  const next: StoredSettings = {
    ...base, ...p,
    key: { ...base.key, ...(p.key ?? {}) },
    brand: { ...base.brand, ...(p.brand ?? {}) },
    staff: { ...(base.staff as object), ...(p.staff ?? {}) } as StoredSettings['staff']
  }
  // imagination station: merged one level deep as well, so a file from before these existed gets the defaults,
  // and saving a new tickets address keeps the key that is already there
  if (base.suite || p.suite) next.suite = { ...part(base.suite), ...part(p.suite) } as StoredSettings['suite']
  if (base.tickets || p.tickets) next.tickets = { ...part(base.tickets), ...part(p.tickets) } as StoredSettings['tickets']
  return next
}

export class SettingsStore {
  private cache?: StoredSettings
  private readonly mutex = new Mutex()
  private readonly file: string
  constructor(dataDir: string) { this.file = join(dataDir, 'settings.json') }

  async get(): Promise<StoredSettings> {
    if (!this.cache) {
      const defaults: StoredSettings = { ...DEFAULT_SETTINGS, key: { ...DEFAULT_KEY }, brand: { ...DEFAULT_SETTINGS.brand }, retentionDays: DEFAULT_RETENTION_DAYS }
      this.cache = mergeSettings(defaults, await readJson<Partial<StoredSettings>>(this.file, {}))
    }
    return structuredClone(this.cache)
  }

  /** Serialized read-modify-write, for values the booth itself changes (paper counter). */
  update(fn: (s: StoredSettings) => Partial<StoredSettings> | undefined): Promise<StoredSettings> {
    return this.mutex.run(async () => {
      const cur = await this.get()
      const patch = fn(cur)
      if (!patch) return cur
      const next = mergeSettings(cur, patch)
      await writeJsonAtomic(this.file, next)
      this.cache = next
      return structuredClone(next)
    })
  }

  set(patch: Partial<StoredSettings>): Promise<StoredSettings> {
    return this.mutex.run(async () => {
      const next = mergeSettings(await this.get(), patch)
      await writeJsonAtomic(this.file, next)
      this.cache = next
      return structuredClone(next)
    })
  }
}
