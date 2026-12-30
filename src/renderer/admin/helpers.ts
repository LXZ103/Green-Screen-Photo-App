// Pure helpers for the admin UI (no DOM / no window.booth) — unit tested in tests/admin.
import { DEFAULT_KEY, DEFAULT_SETTINGS } from '../../shared/types'
import { orderKey, sameKey } from '../../shared/lighting'
import { guestScreenSentence, printerSentence } from '../../shared/friendly'
import { counted, paperPrints } from '../../shared/report'
import { keyEnding, ticketsAddress } from '../../shared/tickets'
import type { BackgroundScene, Exhibit, KeyParams, KeyProfile, PaperCount, PhotoPackage, PrintLayout, PrintSize, PrinterHealth, RemovedPack, VenueSettings, Session, ShareSettings, TicketsSettings } from '../../shared/types'

export interface Summary { sessions: number; prints: number; byScene: Record<string, number>; byDay: Record<string, number> }
/** What the admin reads and writes. `retentionDays` is kept by the main process next to the venue settings (it is not in VenueSettings). */
export type AdminSettings = VenueSettings & { retentionDays?: number }

export const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Last `n` days ending at `today`, zero-filled, oldest first. */
export function shapeByDay(byDay: Record<string, number>, n = 14, today = new Date()): { day: string; label: string; count: number }[] {
  const out: { day: string; label: string; count: number }[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    const k = dayKey(d)
    out.push({ day: k, label: `${d.getMonth() + 1}/${d.getDate()}`, count: byDay[k] ?? 0 })
  }
  return out
}

export function topScenes(byScene: Record<string, number>, names: Record<string, string> = {}, limit = 5) {
  return Object.entries(byScene)
    .map(([id, count]) => ({ id, name: names[id] ?? id, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit)
}

export const sessionsToday = (s: Summary, today = new Date()) => s.byDay[dayKey(today)] ?? 0

/** Nice axis max for bar charts. */
export function niceMax(v: number): number {
  if (v <= 4) return 4
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p
  return 10 * p
}

export function sessionLabel(s: Session): string {
  const d = new Date(s.createdAt)
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`.toLowerCase()
}
/** '1 print', '3 prints' */
export const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
/** what became of a photo, in the words of the staff list: '2 prints', 'saved as pdf ×2', '1 print, saved as pdf' */
export function printsLabel(s: Pick<Session, 'printed' | 'pdfs'>): string {
  const paper = paperPrints(s), pdfs = s.pdfs ?? 0
  return [paper || !pdfs ? count(paper, 'print') : '', pdfs ? `saved as pdf${pdfs > 1 ? ` ×${pdfs}` : ''}` : ''].filter(Boolean).join(', ')
}

// ─── saving settings: only what changed ───
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** JSON with the keys in a fixed order and nothing for `undefined`, so two values that mean the same compare equal */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(x => stable(x === undefined ? null : x)).join(',')}]`
  if (isObj(v)) return `{${Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
  return JSON.stringify(v) ?? 'null'
}
export const sameValue = (a: unknown, b: unknown): boolean => stable(a) === stable(b)
/** the booth merges these one level deep (src/main/store/settings.ts); everything else is replaced whole */
const MERGED = new Set(['key', 'brand', 'staff', 'suite', 'tickets'])

/**
 * What to send to the booth so that `saved` becomes `next`: only the settings that differ. A setting that was taken away is
 * sent as `undefined`, which is how the booth is told to forget it. Inside key / brand / staff / suite / tickets only the parts that differ are sent,
 * so a change made somewhere else in the meantime (the staff console, the paper counter) is never written over by an old copy.
 */
export function settingsPatch<T extends object>(saved: T, next: T): Partial<T> {
  const a = saved as Record<string, unknown>, b = next as Record<string, unknown>, out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k], y = b[k]
    if (sameValue(x, y)) continue
    if (MERGED.has(k) && isObj(x) && isObj(y)) {
      const part: Record<string, unknown> = {}
      for (const f of new Set([...Object.keys(x), ...Object.keys(y)])) if (!sameValue(x[f], y[f])) part[f] = y[f]
      out[k] = part
    } else out[k] = y
  }
  return out as Partial<T>
}
/** has anything been changed that is not saved yet? */
export const hasChanges = <T extends object>(saved: T, next: T): boolean => Object.keys(settingsPatch(saved, next)).length > 0

// ─── settings import/export ───
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const HEX = /^#[0-9a-fA-F]{6}$/
export const isHexColour = (v: unknown): v is string => typeof v === 'string' && HEX.test(v)
const ID = /^[A-Za-z0-9_-]+$/

/** something in a settings file that was left alone, and why */
export interface Skipped { key: string; why: string }
/** what this booth has, so a file cannot point a setting at something that is not here */
/** what this booth has, so a file is checked against it. `share`: this booth's sharing settings now (null = none); left out = not known */
/** `tickets`: this booth's ticketing settings now (null = none); left out = not known */
export interface ImportContext { exhibits?: string[]; scenes?: string[]; layouts?: string[]; files?: string[]; share?: ShareSettings | null; tickets?: TicketsSettings | null }
export interface ImportResult { ok: boolean; settings?: Partial<AdminSettings>; errors: string[]; skipped: Skipped[] }

const WHY_COMPUTER = 'belongs to the computer it was saved on. choose it again in hardware.'
/** Never read from a file, whatever it says. */
const NEVER_IMPORTED: Record<string, string> = {
  adminPin: 'the admin pin is never copied from a file. this booth keeps its own.',
  cameraId: `the camera ${WHY_COMPUTER}`,
  webcam: `the webcam ${WHY_COMPUTER}`,
  printerName: `the printer ${WHY_COMPUTER}`,
  hotFolder: `the photo folder ${WHY_COMPUTER}`
}
/** What an export leaves out, in words for the person saving the file. */
export const EXPORT_LEFT_OUT: Skipped[] = [
  { key: 'share.apiKey', why: 'the sharing key is a secret. type it in again on the other booth.' },
  { key: 'tickets.deviceToken', why: 'this booth’s key for tickets is a secret, and every booth has its own. type the other booth’s key in there.' },
  { key: 'adminPin', why: 'the admin pin stays on this booth.' },
  { key: 'camera, webcam, printer, photo folder', why: 'they belong to this computer. choose them again in hardware on the other booth.' },
  { key: 'paper left', why: 'how much paper is left belongs to this printer.' },
  { key: 'scenes, layouts and pictures', why: 'this file holds settings only. copy an exhibit with “save as a zip” in scenes.' }
]

function readKey(k: unknown, where: string, errors: string[]): KeyParams | undefined {
  if (!isObj(k)) { errors.push(`${where} could not be read`); return undefined }
  const key: KeyParams = { ...DEFAULT_KEY, keyColor: [...DEFAULT_KEY.keyColor] as [number, number, number] }
  const n = errors.length
  const kc = k.keyColor
  if (kc !== undefined) {
    if (Array.isArray(kc) && kc.length === 3 && kc.every(isNum)) key.keyColor = kc.map(v => Math.round(clamp(v, 0, 255))) as [number, number, number]
    else errors.push(`${where}: the green colour must be three numbers (red, green, blue)`)
  }
  for (const [f, lo, hi] of [['similarity', 0, 1], ['smoothness', 0, 1], ['spill', 0, 1], ['edgeShrink', 0, 4]] as const) {
    if (k[f] === undefined) continue
    const v = k[f]
    if (!isNum(v)) errors.push(`${where}: ${f} must be a number`)
    else key[f] = clamp(v, lo, hi)
  }
  if (k.mode !== undefined) {
    if (k.mode === 'chroma' || k.mode === 'ai' || k.mode === 'auto') key.mode = k.mode
    else errors.push(`${where}: the way the background is removed must be chroma, ai or auto`)
  }
  if (k.stage !== undefined && k.stage !== null) {
    // the part of the picture that is green screen: each side 0..0.45 is thrown away
    const st = k.stage
    if (!isObj(st)) errors.push(`${where}: the part of the picture to use must be left, right, top and bottom`)
    else {
      const side = (v: unknown) => (isNum(v) ? clamp(v, 0, 0.45) : 0)
      const s = { left: side(st.left), right: side(st.right), top: side(st.top), bottom: side(st.bottom) }
      if (s.left || s.right || s.top || s.bottom) key.stage = s
    }
  }
  return errors.length === n ? key : undefined
}

/**
 * Check a settings file before any of it is used. Wrong values are errors (nothing is imported then); numbers out of range are
 * pulled into range; anything that must not travel between booths is left alone and listed in `skipped` with the reason.
 */
export function validateSettingsImport(raw: unknown, ctx: ImportContext = {}): ImportResult {
  const errors: string[] = [], skipped: Skipped[] = []
  if (!isObj(raw)) return { ok: false, errors: ['this file does not hold booth settings'], skipped }
  const r = raw
  const out: Partial<AdminSettings> = {}
  const known = (list: string[] | undefined, id: string) => !list || list.includes(id)

  for (const [k, why] of Object.entries(NEVER_IMPORTED)) if (r[k] !== undefined) skipped.push({ key: k, why })

  for (const [k, label] of [['venueName', 'the venue name'], ['welcomeText', 'the welcome text']] as const) {
    if (r[k] === undefined) continue
    if (typeof r[k] !== 'string') errors.push(`${label} must be text`)
    else out[k] = (r[k] as string).slice(0, 120)
  }
  for (const [k, lo, hi, label] of [['idleTimeoutSec', 10, 600, 'the time before the booth goes back to the start'], ['countdownSec', 1, 10, 'the countdown'], ['maxPrintsPerSession', 1, 20, 'the print limit for guests'], ['retentionDays', 0, 3650, 'the number of days photos are kept']] as const) {
    const v = r[k]
    if (v === undefined) continue
    if (!isNum(v)) errors.push(`${label} must be a number`)
    else out[k] = Math.round(clamp(v, lo, hi))
  }
  if (r.defaultLayoutId !== undefined) {
    if (typeof r.defaultLayoutId !== 'string') errors.push('the print layout must be text')
    else if (known(ctx.layouts, r.defaultLayoutId)) out.defaultLayoutId = r.defaultLayoutId
    else skipped.push({ key: 'defaultLayoutId', why: `this booth has no print layout “${r.defaultLayoutId}”. choose one in layouts.` })
  }
  if (r.activeExhibitId !== undefined) {
    if (typeof r.activeExhibitId !== 'string') errors.push('the exhibit must be text')
    else if (known(ctx.exhibits, r.activeExhibitId)) out.activeExhibitId = r.activeExhibitId
    else skipped.push({ key: 'activeExhibitId', why: `this booth has no exhibit “${r.activeExhibitId}”. choose one in scenes.` })
  }
  if (r.brand !== undefined) {
    const b = r.brand
    if (!isObj(b)) errors.push('the brand colour could not be read')
    else if (!isHexColour(b.accent)) errors.push('the brand colour must look like #b80021')
    else {
      out.brand = { accent: b.accent }
      if (typeof b.logoFile === 'string' && b.logoFile) {
        if (ctx.files ? ctx.files.includes(b.logoFile) : true) out.brand.logoFile = b.logoFile
        else skipped.push({ key: 'brand.logoFile', why: 'the logo picture is not on this computer. add it again in layouts.' })
      }
    }
  }
  if (r.key !== undefined) { const key = readKey(r.key, 'green screen', errors); if (key) out.key = key }
  if (r.keyProfiles !== undefined) {
    if (!Array.isArray(r.keyProfiles)) errors.push('the lighting setups could not be read')
    else {
      const list: KeyProfile[] = [], seen = new Set<string>()
      for (const [i, p] of r.keyProfiles.slice(0, 20).entries()) {
        const name = isObj(p) && typeof p.name === 'string' ? p.name.trim().slice(0, 40) : ''
        if (!isObj(p) || !name) { errors.push(`lighting setup ${i + 1} has no name`); continue }
        const key = readKey(p.key, `lighting setup “${name}”`, errors)
        if (!key) continue
        let id = typeof p.id === 'string' && ID.test(p.id) ? p.id : `light-${i + 1}`
        while (seen.has(id)) id += '-2'
        seen.add(id); list.push({ id, name, key })
      }
      out.keyProfiles = list
    }
  }
  if (r.mode !== undefined) {
    if (r.mode === 'staff' || r.mode === 'kiosk') out.mode = r.mode
    else errors.push('the way the booth runs must be staff or kiosk')
  }
  if (r.staff !== undefined) {
    const v = validateStaffDraft({ ...staffToDraft(DEFAULT_SETTINGS), ...(isObj(r.staff) ? r.staff : {}), mode: 'staff' } as StaffDraft)
    if (!isObj(r.staff)) errors.push('the staff options could not be read')
    else if (!v.ok) errors.push(...Object.values(v.errors).map(e => 'staff options: ' + e))
    else {
      out.staff = { ...v.staff! }
      const sc = r.staff.defaultSceneId
      if (typeof sc === 'string' && sc) {
        if (known(ctx.scenes, sc)) out.staff.defaultSceneId = sc
        else skipped.push({ key: 'staff.defaultSceneId', why: 'the scene the staff screen starts on is not on this booth.' })
      }
    }
  }
  if (r.share !== undefined) {
    const sh = r.share
    if (!isObj(sh)) errors.push('the sharing settings could not be read')
    else {
      // secrets are never imported: the booth key must be typed in again on the sharing tab
      if (typeof sh.apiKey === 'string' && sh.apiKey) skipped.push({ key: 'share.apiKey', why: 'the sharing key is a secret and is never read from a file. type it in on the sharing tab.' })
      const d = shareToDraft({ enabled: !!sh.enabled, baseUrl: typeof sh.baseUrl === 'string' ? sh.baseUrl : '', venueId: typeof sh.venueId === 'string' ? sh.venueId : '', apiKey: '', retentionDays: isNum(sh.retentionDays) ? sh.retentionDays : undefined })
      const v = validateShare({ ...d, enabled: false })
      if (!v.ok) errors.push(...Object.values(v.errors).map(e => 'sharing: ' + e))
      else {
        const { apiKey: _k, ...pub } = draftToShare(d); out.share = pub as ShareSettings
        // a file may move the address, but it never starts sending photos anywhere new
        if (pub.enabled && ctx.share !== undefined) {
          if (!ctx.share?.apiKey) skipped.push({ key: 'share.enabled', why: 'sharing stays off on this booth until its sharing key is typed in on the sharing tab.' })
          else if (!sameShareAddress(ctx.share.baseUrl, pub.baseUrl)) skipped.push({ key: 'share.enabled', why: 'the file has another server address than this booth, so sharing is switched off. no photo goes to the new address until you switch it on in sharing.' })
        }
      }
    }
  }
  if (r.preview !== undefined) {
    if (r.preview === 'auto' || r.preview === 'camera' || r.preview === 'webcam' || r.preview === 'none') out.preview = r.preview
    else errors.push('the live picture must be auto, camera, webcam or none')
  }
  if (r.turn !== undefined) {
    if (r.turn === 0 || r.turn === 90 || r.turn === 270) out.turn = r.turn
    else errors.push('how the camera is mounted must be 0, 90 or 270')
  }
  for (const [k, label] of [['autoSize', 'keeping guests a similar size'], ['autoDisplay', 'opening the guest screen by itself'], ['showResult', 'showing the finished photo'], ['mirrorDisplay', 'the mirrored guest screen']] as const) {
    if (r[k] === undefined) continue
    if (typeof r[k] !== 'boolean') errors.push(`${label} must be on or off (true or false)`)
    else out[k] = r[k] as boolean
  }
  if (r.paper !== undefined && r.paper !== null) {
    const p = r.paper
    if (!isObj(p) || !isNum(p.capacity)) errors.push('the paper counter needs the number of prints on a roll')
    else {
      const capacity = Math.round(clamp(p.capacity, 1, 2000))
      out.paper = { capacity, left: capacity, warnAt: Math.round(clamp(isNum(p.warnAt) ? p.warnAt : 25, 0, capacity)) }
      if (p.left !== undefined) skipped.push({ key: 'paper.left', why: 'how much paper is left belongs to the printer it was counted on.' })
    }
  }
  if (r.packages !== undefined) {
    if (!Array.isArray(r.packages)) errors.push('the list of things the counter sells could not be read')
    else {
      const v = checkPackages(r.packages.map((p, i) => ({
        id: isObj(p) && typeof p.id === 'string' ? p.id : `pack-${i + 1}`, name: isObj(p) && typeof p.name === 'string' ? p.name : '',
        price: isObj(p) && isNum(p.price) ? p.price : '', prints: isObj(p) && isNum(p.prints) ? p.prints : '', ...(isObj(p) && typeof p.digital === 'boolean' ? { digital: p.digital } : {})
      })))
      if (!v.ok) errors.push(...Object.entries(v.errors).map(([i, e]) => `thing ${Number(i) + 1} the counter sells: ${e}`))
      else out.packages = v.packages
    }
  }
  if (r.currency !== undefined) {
    if (isCurrency(r.currency)) out.currency = r.currency.toUpperCase()
    else errors.push('the currency must be a three-letter code like usd or eur')
  }

  // imagination station
  if (r.suite !== undefined) {
    if (isObj(r.suite) && (r.suite.startOn === 'home' || r.suite.startOn === 'booth')) out.suite = { startOn: r.suite.startOn }
    else errors.push('what this computer starts on must be the home screen or the photo booth (home or booth)')
  }
  if (r.tickets !== undefined && r.tickets !== null) {
    const t = r.tickets
    if (!isObj(t) || (t.url !== undefined && typeof t.url !== 'string')) errors.push('the tickets settings could not be read')
    else {
      // every booth has its own key, and it is a secret: never read from a file
      if (typeof t.deviceToken === 'string' && t.deviceToken) skipped.push({ key: 'tickets.deviceToken', why: 'the key for tickets is a secret and is never read from a file. type this booth’s own key in under imagination station.' })
      const url = typeof t.url === 'string' ? t.url.trim() : ''
      const a = ticketsAddress(url)
      // a file with no tickets address says nothing: it never switches ticketing off on a booth that has it
      if (url && !a.ok) errors.push('the tickets address has to start with https://')
      else if (a.ok) {
        // a file may bring the address to a booth that has no key yet, but this booth's key is never sent to an address that came out of a file
        if (ctx.tickets?.deviceToken && !sameTicketsAddress(ctx.tickets.url, a.base)) skipped.push({ key: 'tickets.url', why: 'the file has another tickets address than this booth. this booth keeps its own, so its key is not sent somewhere new. change the address by hand under imagination station.' })
        else out.tickets = { url: a.base } as TicketsSettings
      }
    }
  }

  const handled = new Set([...Object.keys(NEVER_IMPORTED), 'venueName', 'welcomeText', 'idleTimeoutSec', 'countdownSec', 'maxPrintsPerSession', 'retentionDays', 'defaultLayoutId', 'activeExhibitId',
    'brand', 'key', 'keyProfiles', 'mode', 'staff', 'share', 'preview', 'turn', 'autoSize', 'autoDisplay', 'showResult', 'mirrorDisplay', 'paper', 'packages', 'currency', 'suite', 'tickets'])
  for (const k of Object.keys(r)) if (!handled.has(k)) skipped.push({ key: k, why: 'not a setting this version of the booth knows.' })

  if (Object.keys(out).length === 0 && errors.length === 0) errors.push(skipped.length ? 'nothing in this file can be copied to this booth' : 'no settings were found in this file')
  return { ok: errors.length === 0, settings: errors.length ? undefined : out, errors, skipped }
}

/**
 * The settings as a file for another booth. Left out on purpose: secrets (the sharing key, the key for tickets, the admin pin) and
 * everything that belongs to this computer (camera, webcam, printer, photo folder, how much paper is left). See EXPORT_LEFT_OUT.
 */
export function exportSettingsJson(s: AdminSettings): string {
  const { share, tickets, adminPin: _pin, cameraId: _c, webcam: _w, printerName: _p, hotFolder: _h, paper, ...rest } = s
  const out: Record<string, unknown> = { ...rest }
  if (share) { const { apiKey: _k, ...pub } = share; out.share = pub }
  if (tickets) { const { deviceToken: _t, ...pub } = tickets; out.tickets = pub }
  if (paper) out.paper = { capacity: paper.capacity, warnAt: paper.warnAt }
  return JSON.stringify(out, null, 2)
}

/** two server addresses that mean the same place ('https://A.dev/' and 'https://a.dev') */
export const sameShareAddress = (a?: string, b?: string): boolean => { const n = (v?: string) => (v ?? '').trim().replace(/\/+$/, '').toLowerCase(); return !!n(a) && n(a) === n(b) }
/**
 * Merge an imported (key-less) share block over the current one. The booth key always stays local, and a file never starts
 * sending photos somewhere new: sharing is only on afterwards if this booth has a key AND the file's address is the one
 * this booth already uses. With another address it is switched off, for a person to switch on in the sharing tab.
 */
export function mergeImportedShare(cur: ShareSettings | undefined, imp: ShareSettings): ShareSettings {
  const apiKey = cur?.apiKey ?? ''
  return { ...imp, apiKey, enabled: imp.enabled && !!apiKey && sameShareAddress(cur?.baseUrl, imp.baseUrl) }
}
/** An imported paper counter brings the roll size and the warning; what is left on this booth's roll stays as counted here. */
export function mergeImportedPaper(cur: PaperCount | undefined, imp: PaperCount): PaperCount {
  return { capacity: imp.capacity, warnAt: Math.min(imp.warnAt, imp.capacity), left: cur ? Math.min(cur.left, imp.capacity) : imp.capacity }
}
/** The settings this booth has after an import: the file's values over the current ones, with the local-only parts kept. */
export function applyImport<T extends AdminSettings>(cur: T, imp: Partial<AdminSettings>): T {
  const next: AdminSettings = { ...cur, ...imp }
  if (imp.key) next.key = orderKey(imp.key)
  if (imp.brand) next.brand = { ...cur.brand, ...imp.brand }
  if (imp.staff) next.staff = { ...cur.staff, ...imp.staff }
  if (imp.share) next.share = mergeImportedShare(cur.share, imp.share)
  if (imp.paper) next.paper = mergeImportedPaper(cur.paper, imp.paper)
  if (imp.suite) next.suite = { ...cur.suite, ...imp.suite }
  if (imp.tickets) next.tickets = mergeImportedTickets(cur.tickets, imp.tickets)
  return next as T
}

// ─── imagination station ───
/** two tickets addresses that mean the same place ('https://Tickets.example.com/' and 'https://tickets.example.com') */
export function sameTicketsAddress(a?: string, b?: string): boolean {
  const x = ticketsAddress(a), y = ticketsAddress(b)
  return x.ok && y.ok && x.base === y.base
}
/**
 * An imported tickets address over this booth's. The key always stays this booth's own, and it is never sent to an address
 * that came out of a file: a booth that has a key keeps its address, whatever the file says.
 */
export function mergeImportedTickets(cur: TicketsSettings | undefined, imp: Partial<TicketsSettings>): TicketsSettings {
  const key = cur?.deviceToken ?? '', mine = cur?.url ?? '', a = ticketsAddress(imp.url)
  return { url: a.ok && (!key || sameTicketsAddress(mine, a.base)) ? a.base : mine, deviceToken: key }
}
/**
 * Does the saved key go with this address? A key is given out by one tickets site, so it is only ever sent to that site:
 * the same site at another path keeps it, another site does not.
 */
export function keyGoesWith(saved: Pick<AdminSettings, 'tickets'>, address: string | undefined): boolean {
  const a = ticketsAddress(saved.tickets?.url), b = ticketsAddress(address)
  return a.ok && b.ok && a.origin === b.origin
}
/** What the settings page says about the saved key. The key itself is never put on the page again. `typedUrl`: the address box as it shows now. */
export function savedKeyLine(saved: Pick<AdminSettings, 'tickets'>, removing = false, typedUrl?: string): string {
  const key = saved.tickets?.deviceToken?.trim() ?? ''
  if (!key) return 'no key is saved yet. whoever set tickets up gives each booth its own.'
  if (removing) return 'the saved key is taken off this booth when you save.'
  if (typedUrl !== undefined && ticketsAddress(typedUrl).ok && !keyGoesWith(saved, typedUrl)) return 'the saved key belongs to the address that was here before, so it is not used for this one. paste the key for this address.'
  const end = keyEnding(key)
  return `a key is saved${end ? `, ending in ····${end}` : ''}. it is never shown again: type a new one here to replace it.`
}
/**
 * What "test the connection" tries: the page as it shows, saved or not. A box that was not touched is left out, so the booth
 * uses what it has saved. `problem` = there is nothing to try yet, said plainly.
 */
export function ticketsTest(saved: Pick<AdminSettings, 'tickets'>, d: Pick<SettingsDraft, 'ticketsUrl' | 'ticketsKey' | 'ticketsKeyOff'>): { draft: Partial<TicketsSettings>; problem?: string } {
  const typed = d.ticketsKey.trim(), savedKey = !d.ticketsKeyOff && !!saved.tickets?.deviceToken?.trim()
  const hasKey = !!typed || (savedKey && keyGoesWith(saved, d.ticketsUrl))
  const draft: Partial<TicketsSettings> = { url: d.ticketsUrl.trim(), ...(typed ? { deviceToken: typed } : {}) }
  if (!d.ticketsUrl.trim()) return { draft, problem: 'no tickets address yet. type it in the box above, then test again.' }
  if (!ticketsAddress(d.ticketsUrl).ok) return { draft, problem: TICKETS_URL_RULE }
  // the saved key is never sent to a site other than the one it was saved for
  if (!typed && savedKey && !hasKey) return { draft, problem: 'the saved key belongs to the address that was here before. paste the key for this address in the box above, then test again.' }
  if (!hasKey) return { draft, problem: 'no key yet. paste this booth’s key in the box above, then test again.' }
  // a key with a gap in it was copied badly: say that, instead of asking tickets about a key that cannot be right
  if (typed && !looksLikeKey(typed)) return { draft, problem: TICKETS_KEY_RULE }
  return { draft }
}
const TICKETS_URL_RULE = 'that address can’t be used. it has to start with https://, or be http://localhost on this computer.'
const TICKETS_KEY_RULE = 'that does not look like a key: there is a space or a line break in it. copy it again and paste it here.'
/** a key is one run of letters, numbers and signs, with nothing in between */
const looksLikeKey = (k: string): boolean => /^[\x21-\x7e]+$/.test(k)

// ─── sharing ───
export const DEFAULT_RETENTION_DAYS = 30
export interface ShareDraft { enabled: boolean; baseUrl: string; venueId: string; apiKey: string; retentionDays: number | '' }
export const emptyShare = (): ShareDraft => ({ enabled: false, baseUrl: '', venueId: '', apiKey: '', retentionDays: DEFAULT_RETENTION_DAYS })
export function shareToDraft(s?: ShareSettings): ShareDraft {
  return { enabled: s?.enabled ?? false, baseUrl: s?.baseUrl ?? '', venueId: s?.venueId ?? '', apiKey: s?.apiKey ?? '', retentionDays: s?.retentionDays ?? DEFAULT_RETENTION_DAYS }
}
export const isLocalHost = (h: string) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost')
/** Trim + strip trailing slashes. */
export const normalizeBaseUrl = (u: string) => u.trim().replace(/\/+$/, '')
export interface ShareValidation { ok: boolean; errors: Partial<Record<'baseUrl' | 'venueId' | 'apiKey' | 'retentionDays', string>> }
/** Validate sharing settings. When disabled, nothing is required (but a filled URL must still be sane). */
export function validateShare(d: ShareDraft): ShareValidation {
  const errors: ShareValidation['errors'] = {}
  const url = normalizeBaseUrl(d.baseUrl)
  if (!url) { if (d.enabled) errors.baseUrl = 'enter the server address, for example https://photos.example.com' }
  else {
    let u: URL | undefined
    try { u = new URL(url) } catch { errors.baseUrl = 'that does not look like a web address' }
    if (u) {
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalHost(u.hostname))) errors.baseUrl = 'the address must start with https://'
    }
  }
  if (d.enabled && !d.venueId.trim()) errors.venueId = 'enter the venue name the server knows this booth by'
  if (d.venueId.trim() && !/^[A-Za-z0-9_-]+$/.test(d.venueId.trim())) errors.venueId = 'the venue name here may only use letters, numbers, - and _'
  if (!d.apiKey.trim()) { if (d.enabled) errors.apiKey = 'paste the booth key for this venue' }
  const r = d.retentionDays
  if (r !== '' && (!Number.isInteger(Number(r)) || Number(r) < 1 || Number(r) > 3650)) errors.retentionDays = 'keep photos online between 1 and 3650 days'
  if (r === '' && d.enabled) errors.retentionDays = 'enter how many days photos stay online'
  return { ok: Object.keys(errors).length === 0, errors }
}
export function draftToShare(d: ShareDraft): ShareSettings {
  return { enabled: d.enabled, baseUrl: normalizeBaseUrl(d.baseUrl), venueId: d.venueId.trim(), apiKey: d.apiKey.trim(), retentionDays: d.retentionDays === '' ? DEFAULT_RETENTION_DAYS : Number(d.retentionDays) }
}
export type HealthResult = { ok: true; ms: number } | { ok: false; kind: 'http' | 'network'; status?: number }
/** Plain words for the result of “check the address”. */
export function healthMessage(r: HealthResult): { tone: 'ok' | 'bad'; text: string } {
  if (r.ok) return { tone: 'ok', text: `the server answered in ${r.ms} ms. the address looks right.` }
  if (r.kind === 'http') return { tone: 'bad', text: `the server answered with an error (${r.status}). check the address: it should end right after the name, with nothing behind it.` }
  return { tone: 'bad', text: 'could not reach the server. the booth may be offline, or the address may be wrong. this check runs from this computer: if it fails but photos still go online, ignore it.' }
}
/** Dot + words for the photos waiting to go online. */
export function shareStatusView(s?: { pending: number; failed: number; total: number }, enabled = true): { tone: 'ok' | 'warn' | 'bad' | 'idle'; text: string } {
  if (!enabled) return { tone: 'idle', text: 'sharing is off' }
  if (!s) return { tone: 'idle', text: 'checking…' }
  if (s.failed > 0) return { tone: 'bad', text: `${count(s.failed, 'photo')} could not go online · ${s.pending} waiting` }
  if (s.pending > 0) return { tone: 'warn', text: `${count(s.pending, 'photo is', 'photos are')} waiting to go online` }
  return { tone: 'ok', text: `all caught up · ${s.total} shared` }
}

// ─── what the booth knows about itself, in the words of the staff console's booth check (src/renderer/staff/CheckPanel.tsx) ───
export type Light = 'ok' | 'warn' | 'bad' | 'off'
export interface StatusLine { light: Light; text: string }
export interface CameraLike { state: 'starting' | 'ready' | 'problem'; label: string; message?: string; hint?: string }

export function cameraLine(c: CameraLike): StatusLine {
  return {
    light: c.state === 'ready' ? (c.hint ? 'warn' : 'ok') : c.state === 'problem' ? 'bad' : 'off',
    text: c.message ?? c.hint ?? (c.state === 'ready' ? `${c.label} is ready.` : `looking for ${c.label}…`)
  }
}
export function printerLine(p?: PrinterHealth): StatusLine {
  if (!p) return { light: 'off', text: 'looking for the printer…' }
  // 'unknown': the computer does not report this printer's state. the words are the staff console's (shared/friendly.ts);
  // the light stays grey here, because nothing was checked. the staff console keeps it green: the printer is there and nothing says it is in trouble.
  return {
    light: p.state === 'unknown' ? 'off' : p.state === 'ready' || p.state === 'busy' ? 'ok' : p.state === 'pdf' ? 'warn' : 'bad',
    text: printerSentence(p)
  }
}
export function paperLine(p?: PaperCount): StatusLine {
  if (!p) return { light: 'off', text: 'not counted. switch it on and the booth warns you before a roll runs out.' }
  return { light: p.left <= 0 ? 'bad' : p.left <= p.warnAt ? 'warn' : 'ok', text: `about ${p.left} of ${p.capacity} prints left on this roll.` }
}
export function spaceLine(freeGb?: number, waitingOnline = 0): StatusLine {
  const online = waitingOnline > 0 ? ` ${count(waitingOnline, 'photo is', 'photos are')} waiting to go online.` : ''
  if (freeGb === undefined) return { light: 'off', text: `free space is unknown.${online}` }
  return {
    light: freeGb < 2 ? 'bad' : freeGb < 10 ? 'warn' : 'ok',
    text: `${freeGb < 10 ? freeGb.toFixed(1) : Math.round(freeGb)} gb free.${freeGb < 2 ? ' delete old photos or files before you start.' : ''}${online}`
  }
}
export function screenLine(displayOpen: boolean, screens = 1): StatusLine {
  return { light: displayOpen ? 'ok' : 'off', text: guestScreenSentence(displayOpen, screens) }
}
export function verdictLine(lights: Light[]): string {
  const bad = lights.filter(l => l === 'bad').length, soon = lights.filter(l => l === 'warn').length
  return bad ? `${bad} ${bad === 1 ? 'thing needs' : 'things need'} a hand first` : soon ? `you can start. ${soon} ${soon === 1 ? 'thing' : 'things'} to look at when there is a quiet moment` : 'everything looks good'
}

// ─── scenes ───
export type SceneOrigin = 'built-in' | 'folder' | 'own'
const packFolder = (file: string): string | undefined => /^exhibits\/([^/]+)\//.exec(file)?.[1]
/** Folders of scenes that came with the app, from everything the library tells us. */
export function builtInFolders(scenes: Pick<BackgroundScene, 'file' | 'thumb'>[], exhibits: Pick<Exhibit, 'folder' | 'builtIn'>[], removed: Pick<RemovedPack, 'folder' | 'own'>[] = []): Set<string> {
  const out = new Set<string>()
  for (const e of exhibits) if (e.builtIn && e.folder) out.add(e.folder)
  // the removed list also holds the venue's own folders (`own`): those did not come with the app
  for (const r of removed) if (!r.own) out.add(r.folder)
  // only pictures that came with the app carry their own small copy inside the pack folder
  for (const s of scenes) { const f = packFolder(s.file); if (f && s.thumb?.startsWith(`exhibits/${f}/thumbs/`)) out.add(f) }
  return out
}
/**
 * Where a scene's picture comes from, which decides what removing it means:
 * 'built-in' came with the app (can be brought back as shipped), 'folder' sits in one of the venue's own exhibit folders (the
 * file stays and the scene can be brought back as the folder has it), 'own' was added in admin (the picture is deleted for good).
 */
export function sceneOrigin(s: Pick<BackgroundScene, 'file'>, builtIn: Set<string>): SceneOrigin {
  const f = packFolder(s.file)
  return !f ? 'own' : builtIn.has(f) ? 'built-in' : 'folder'
}
/** What removing a scene really does, said before it is done. */
export function removeSceneWords(name: string, origin: SceneOrigin): { title: string; body: string; yes: string } {
  const title = `remove “${name}” from this booth?`
  if (origin === 'built-in') return { title, yes: 'remove', body: 'this scene came with the app, so it can be undone: bring it back any time under “removed scenes” on this page. it comes back as it shipped, so changes you made to it here are lost. photos already taken stay as they are.' }
  if (origin === 'folder') return { title, yes: 'remove', body: 'this scene is from your own exhibit folder, so it can be undone: the picture file stays in that folder on this computer, and you can bring the scene back any time under “removed scenes” on this page. it comes back as the folder has it, so changes you made to it here are lost. photos already taken stay as they are.' }
  return { title: `delete “${name}” for good?`, yes: 'delete for good', body: 'this picture is kept only on this booth (it was added here, it did not come with the app). it is deleted from this computer and cannot be brought back. keep a copy of your own if you may need it again. photos already taken stay as they are.' }
}
/** What removing a whole exhibit really does: counts each kind of scene in it. */
export function removeExhibitWords(name: string, origins: SceneOrigin[], active: boolean): { title: string; body: string; yes: string } {
  const n = (o: SceneOrigin) => origins.filter(x => x === o).length
  const parts: string[] = []
  if (n('built-in')) parts.push(`${count(n('built-in'), 'scene')} came with the app and can be brought back under “removed scenes” (as shipped: changes you made here are lost).`)
  if (n('folder')) parts.push(`${count(n('folder'), 'scene')} from your own exhibit folder: the files stay on this computer and can be brought back under “removed scenes” (as the folder has them: changes you made here are lost).`)
  if (n('own')) parts.push(`${count(n('own'), 'scene')} kept only on this booth (added here): ${n('own') === 1 ? 'its picture is' : 'their pictures are'} deleted for good and cannot be brought back.`)
  if (!origins.length) parts.push('it has no scenes.')
  if (active) parts.push('guests see this exhibit right now: the booth goes back to the general scenes.')
  parts.push('photos already taken stay as they are.')
  return { title: `remove the exhibit “${name}”?`, yes: n('own') ? 'remove, and delete those pictures' : 'remove', body: parts.join(' ') }
}
/** find an exhibit or a scene by any part of its name ('tut', 'van go') */
export function matches(q: string, ...texts: (string | undefined)[]): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = texts.filter(Boolean).join(' ').toLowerCase()
  return words.every(w => hay.includes(w))
}
/** the usual look of a scene, and whether a scene has its own */
export const LOOK_KEYS = ['shadow', 'wall', 'wrap', 'match'] as const
export function cleanLook(look: BackgroundScene['look'], usual: Required<NonNullable<BackgroundScene['look']>>): BackgroundScene['look'] {
  const out: NonNullable<BackgroundScene['look']> = {}
  for (const k of LOOK_KEYS) { const v = look?.[k]; if (isNum(v) && Math.abs(v - usual[k]) > 0.004) out[k] = Math.round(clamp(v, 0, 1) * 100) / 100 }
  return Object.keys(out).length ? out : undefined
}

// ─── print layouts ───
export const PAPER_SIZES: { id: PrintSize; label: string }[] = [
  { id: '4x6', label: '4 x 6 in' }, { id: '5x7', label: '5 x 7 in' }, { id: '6x8', label: '6 x 8 in' }, { id: '2x6-strip', label: 'two 2 x 6 in strips' }
]
export const paperLabel = (s: PrintSize): string => PAPER_SIZES.find(p => p.id === s)?.label ?? s
/** the line of words under the photos: the venue's name (nothing saved), the layout's own words, or none ('') */
export type FooterMode = 'venue' | 'own' | 'none'
export const footerMode = (l: Pick<PrintLayout, 'footerText'>): FooterMode => (l.footerText === undefined ? 'venue' : l.footerText === '' ? 'none' : 'own')
/** how a layout is described in a list: '4 x 6 in · 1 photo' */
export function layoutLine(l: PrintLayout): string {
  const n = l.template && l.windows?.length ? l.windows.length : l.photosPerSheet
  return `${paperLabel(l.size)} · ${l.template ? 'your artwork' : count(n, 'photo')}`
}
export interface LayoutCheck { ok: boolean; errors: Partial<Record<'name' | 'paper' | 'ink' | 'footerText', string>>; layout: PrintLayout }
/** A layout as it will be saved: tidy, with only the options that are set. */
export function checkLayout(l: PrintLayout): LayoutCheck {
  const errors: LayoutCheck['errors'] = {}
  const name = (l.name ?? '').trim()
  if (!name) errors.name = 'give the layout a name'
  if (l.paper !== undefined && !isHexColour(l.paper)) errors.paper = 'the paper colour must look like #ffffff'
  if (l.ink !== undefined && !isHexColour(l.ink)) errors.ink = 'the text colour must look like #181818'
  const templated = !!(l.template && l.windows?.length)
  const per = Math.round(clamp(Number(l.photosPerSheet) || 1, 1, 4)) as 1 | 2 | 3 | 4
  const layout: PrintLayout = {
    id: l.id, name: name.slice(0, 60), size: l.size, photosPerSheet: per, showLogo: !!l.showLogo, qrCode: !!l.qrCode,
    ...(l.footerText !== undefined ? { footerText: l.footerText.trim().slice(0, 80) } : {}),
    ...(l.style === 'full' ? { style: 'full' as const } : {}),
    ...(l.paper && l.paper.toLowerCase() !== '#ffffff' ? { paper: l.paper.toLowerCase() } : {}),
    ...(l.ink ? { ink: l.ink.toLowerCase() } : {}),
    ...(l.showTicket === false ? { showTicket: false } : {}),
    ...(templated ? { template: l.template, windows: l.windows, ...(l.wide ? { wide: true } : {}) } : {})
  }
  return { ok: Object.keys(errors).length === 0, errors, layout }
}
/** an id nobody else has, made from a name: 'Summer card' -> 'summer-card', 'summer-card-2' … */
export function freshId(name: string, taken: string[], fallback = 'item'): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || fallback
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

// ─── what the counter sells ───
export interface PackageDraft { id: string; name: string; price: number | ''; prints: number | ''; digital?: boolean }
export const MAX_PACKAGES = 8
export const packagesToDraft = (l?: PhotoPackage[]): PackageDraft[] => (l ?? []).map(p => ({ ...p }))
export interface PackagesCheck { ok: boolean; errors: Record<number, string>; packages: PhotoPackage[] }
export function checkPackages(list: PackageDraft[]): PackagesCheck {
  const errors: Record<number, string> = {}, packages: PhotoPackage[] = [], ids: string[] = []
  if (list.length > MAX_PACKAGES) errors[MAX_PACKAGES] = `the counter can show up to ${MAX_PACKAGES} things`
  list.slice(0, MAX_PACKAGES).forEach((p, i) => {
    const name = p.name.trim()
    if (!name) errors[i] = 'give it a name, like “2 prints”'
    else if (p.price === '' || !isNum(p.price) || p.price < 0 || p.price > 99999) errors[i] = 'the price must be a number, 0 or more'
    else if (p.prints === '' || !Number.isInteger(p.prints) || p.prints < 0 || p.prints > 10) errors[i] = 'prints must be a whole number from 0 to 10'
    else {
      const id = ID.test(p.id) && !ids.includes(p.id) ? p.id : freshId(name, ids, 'pack')
      ids.push(id)
      packages.push({ id, name: name.slice(0, 40), price: Math.round(p.price * 100) / 100, prints: p.prints, ...(typeof p.digital === 'boolean' ? { digital: p.digital } : {}) })
    }
  })
  return { ok: Object.keys(errors).length === 0, errors, packages }
}
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'MXN', 'SEK', 'NOK', 'DKK', 'AED', 'SGD', 'NZD'] as const
export function isCurrency(v: unknown): v is string {
  if (typeof v !== 'string' || !/^[A-Za-z]{3}$/.test(v)) return false
  try { new Intl.NumberFormat(undefined, { style: 'currency', currency: v.toUpperCase() }); return true } catch { return false }
}

// ─── green screen: lighting setups ───
/** The green-screen values in the order the booth keeps them, so the staff console recognises a saved lighting setup. */
// orderKey / sameKey live in shared/lighting.ts: the staff console's lighting picker compares setups the same way
export { orderKey, sameKey }
/** what is wrong with a name for a lighting setup, if anything */
export function profileNameProblem(name: string, taken: string[]): string | undefined {
  const n = name.trim()
  if (!n) return 'give it a name, like “morning” or “evening event”'
  if (n.length > 40) return 'keep the name under 40 letters'
  if (taken.some(t => t.trim().toLowerCase() === n.toLowerCase())) return 'there is already a lighting setup with this name'
  return undefined
}
/** plain names for the three ways the background is removed */
export const KEY_MODES: { id: KeyParams['mode']; label: string; about: string }[] = [
  { id: 'auto', label: 'automatic', about: 'recommended. removes the green, and steps in by itself where the screen is patchy, too small, or missing.' },
  { id: 'chroma', label: 'green screen only', about: 'fastest. needs a screen that fills the picture and is lit evenly.' },
  { id: 'ai', label: 'no green screen', about: 'cuts people out of any background. slower, and less exact around hair.' }
]

// ─── frame analysis → tips ───
export interface FrameStats { leftLum: number; rightLum: number; topLum: number; bottomLum: number; centerLum: number; greenCover: number; edgeNoise: number }
export interface QualityReport { score: number; label: 'good' | 'ok' | 'poor'; tips: string[] }

/** Compute border luminance / green coverage from raw RGBA (downsampled) + alpha matte quality. */
export function analyzeFrame(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, key: [number, number, number], alpha?: Uint8ClampedArray | Uint8Array): FrameStats {
  const lum = (i: number) => 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]
  const band = (x0: number, x1: number, y0: number, y1: number) => {
    let s = 0, n = 0
    const sx = Math.max(1, Math.floor((x1 - x0) / 24)), sy = Math.max(1, Math.floor((y1 - y0) / 24))
    for (let y = y0; y < y1; y += sy) for (let x = x0; x < x1; x += sx) { s += lum((y * w + x) * 4); n++ }
    return n ? s / n : 0
  }
  const bw = Math.max(1, Math.floor(w * 0.12)), bh = Math.max(1, Math.floor(h * 0.12))
  let green = 0, total = 0
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4000)))
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4
    const d = Math.hypot(rgba[i] - key[0], rgba[i + 1] - key[1], rgba[i + 2] - key[2])
    if (d < 90) green++
    total++
  }
  let edgeNoise = 0
  if (alpha) {
    let semi = 0, n = 0
    for (let i = 0; i < w * h; i += step) { const a = alpha[i * 4 + 3] ?? alpha[i]; if (a > 12 && a < 243) semi++; n++ }
    edgeNoise = n ? semi / n : 0
  }
  return {
    leftLum: band(0, bw, 0, h), rightLum: band(w - bw, w, 0, h), topLum: band(0, w, 0, bh), bottomLum: band(0, w, h - bh, h),
    centerLum: band(Math.floor(w * 0.35), Math.floor(w * 0.65), Math.floor(h * 0.3), Math.floor(h * 0.7)),
    greenCover: total ? green / total : 0, edgeNoise
  }
}

/** Plain-english tips from stats. */
export function tipsFromStats(st: FrameStats): QualityReport {
  const tips: string[] = []
  let score = 100
  const sides: [string, number][] = [['left', st.leftLum], ['right', st.rightLum], ['top', st.topLum], ['bottom', st.bottomLum]]
  const mean = sides.reduce((a, [, v]) => a + v, 0) / 4 || 1
  const dark = sides.slice().sort((a, b) => a[1] - b[1])[0]
  const spread = (Math.max(...sides.map(s => s[1])) - Math.min(...sides.map(s => s[1]))) / mean
  if (spread > 0.25) { tips.push(`the light is uneven. add light to the ${dark[0]} edge of the screen.`); score -= Math.min(30, spread * 50) }
  if (mean < 60) { tips.push('the screen is dark. turn up the lights that shine on it.'); score -= 20 }
  if (mean > 215) { tips.push('the screen is too bright and looks washed out. turn its lights down a little.'); score -= 15 }
  if (st.greenCover < 0.25) { tips.push('not much green in the picture. click the green in the camera picture, or move the camera closer to the screen.'); score -= 25 }
  if (st.edgeNoise > 0.2) { tips.push('edges look fuzzy. smooth out wrinkles in the screen and move people a step or two away from it.'); score -= 20 }
  else if (st.edgeNoise < 0.005 && st.greenCover > 0.25) { tips.push('edges look cut out with scissors. add a little edge softness.'); score -= 5 }
  if (!tips.length) tips.push('looks good. even light and clean edges.')
  score = Math.round(Math.max(0, Math.min(100, score)))
  return { score, label: score >= 75 ? 'good' : score >= 50 ? 'ok' : 'poor', tips }
}

// ─── test lab ───
export type CheckState = 'unset' | 'pass' | 'fail'
export interface CheckItem { id: string; group: string; text: string; hint?: string }
export const CHECKLIST: CheckItem[] = [
  { id: 'a-flow60', group: 'a visit from start to finish', text: 'a guest gets from the first tap to the finished photo in under a minute, without help', hint: 'time it with a stopwatch, in self-serve mode' },
  { id: 'a-idle', group: 'a visit from start to finish', text: 'left alone, the booth goes back to the start and the last guest’s photo is gone from the screen' },
  { id: 'a-key5', group: 'a visit from start to finish', text: 'the cut-out looks clean on five different people', hint: 'long hair, glasses, dark skin, a white shirt, something greenish' },
  { id: 'a-replug', group: 'a visit from start to finish', text: 'the camera works again after its cable is pulled out and put back' },
  { id: 'a-print', group: 'a visit from start to finish', text: 'the print matches the screen, is the right size, and guests cannot print more than the limit' },
  { id: 'a-offline', group: 'a visit from start to finish', text: 'everything works with the internet off' },
  { id: 'a-pin', group: 'a visit from start to finish', text: 'admin pin blocks guests; settings are still there after a restart' },
  { id: 'a-stats', group: 'a visit from start to finish', text: 'the numbers on the dashboard match the prints that came out' },
  { id: 'l2-webcam', group: 'camera and green screen', text: 'green screen set up with the webcam: hair, glasses and green clothes look right' },
  { id: 'l3-dslr', group: 'camera and green screen', text: 'a test photo with the big camera shows up within 3 seconds', hint: 'hardware, take a test photo' },
  { id: 'l4-print', group: 'printer', text: 'a real test page comes out the right size, to all four edges, with good colours', hint: 'hardware, print a test page. it uses one sheet of paper' },
  { id: 'l5-soak', group: 'a long day', text: '100 groups in a row without a restart' },
  { id: 'l5-unplug', group: 'a long day', text: 'camera or printer unplugged, paper out, power off and on: the booth recovers and no photo is lost' },
  { id: 'l6-pilot', group: 'first day with guests', text: 'one full day at the exhibit with someone watching' }
]

export function checklistProgress(state: Record<string, CheckState>) {
  const total = CHECKLIST.length
  const pass = CHECKLIST.filter(c => state[c.id] === 'pass').length
  const fail = CHECKLIST.filter(c => state[c.id] === 'fail').length
  return { total, pass, fail, open: total - pass - fail }
}

export interface StageTiming { stage: string; ms: number; ok: boolean; note?: string }
export interface ReportInput { venue: string; when: Date; checks: Record<string, CheckState>; notes?: Record<string, string>; selfTest?: StageTiming[] }

export function buildReportJson(r: ReportInput) {
  return {
    venue: r.venue, generatedAt: r.when.toISOString(), progress: checklistProgress(r.checks),
    items: CHECKLIST.map(c => ({ id: c.id, group: c.group, text: c.text, result: r.checks[c.id] ?? 'unset', note: r.notes?.[c.id] ?? '' })),
    selfTest: r.selfTest ?? []
  }
}

export function buildReportMarkdown(r: ReportInput): string {
  const p = checklistProgress(r.checks)
  const L: string[] = [`# imagine booth test report`, ``, `- venue: ${r.venue}`, `- date: ${r.when.toISOString()}`, `- result: ${p.pass} pass · ${p.fail} fail · ${p.open} open (of ${p.total})`, ``]
  let g = ''
  for (const c of CHECKLIST) {
    if (c.group !== g) { g = c.group; L.push(`## ${g}`) }
    const s = r.checks[c.id] ?? 'unset'
    const note = r.notes?.[c.id]
    L.push(`- [${s === 'pass' ? 'x' : ' '}] ${c.text}${s === 'fail' ? ' **FAIL**' : s === 'unset' ? ' _(not tested)_' : ''}${note ? ` — ${note}` : ''}`)
  }
  if (r.selfTest?.length) {
    L.push('', '## booth test', '', '| step | ms | result |', '|---|---:|---|')
    for (const s of r.selfTest) L.push(`| ${s.stage} | ${Math.round(s.ms)} | ${s.ok ? 'ok' : 'FAIL'}${s.note ? ' — ' + s.note : ''} |`)
    L.push('', `total: ${Math.round(r.selfTest.reduce((a, s) => a + s.ms, 0))} ms`)
  }
  return L.join('\n') + '\n'
}

export const resetKey = (): KeyParams => ({ ...DEFAULT_KEY, keyColor: [...DEFAULT_KEY.keyColor] as [number, number, number] })
export const defaultSettings = (): VenueSettings => structuredClone(DEFAULT_SETTINGS)

export const rgbToHex = ([r, g, b]: number[]) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
export const SIZE_PX: Record<string, [number, number]> = { '4x6': [1200, 1800], '2x6-strip': [600, 1800], '5x7': [1500, 2100], '6x8': [1800, 2400] }

/** Photos staff should see in lists: the ones that count. Practice, photos taken off the list and records without a picture are hidden. */
export const realSessions = (l: Session[]): Session[] => l.filter(counted)


// ─── operating mode (staff console vs self-serve kiosk) ───
export const COPIES_RANGE: [number, number] = [1, 10]
export const COUNTDOWN_RANGE: [number, number] = [0, 10]
/**
 * Keys that already do something, so they cannot also take the photo. The staff screen's own shortcuts
 * (actionForKey in src/renderer/staff/staffLogic.ts): esc, 1 to 9, the left and right arrows, p print, r retake, [ and ] step
 * through the queue, f find, b booth check, t today, k ticket, ? help. The window itself takes f11 (full screen), f5 and f12.
 */
const RESERVED_KEYS = new Set(['Escape', 'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'ArrowLeft', 'ArrowRight', '[', ']', '?',
  'p', 'P', 'r', 'R', 'f', 'F', 'b', 'B', 't', 'T', 'k', 'K', 'F5', 'F11', 'F12', ...'123456789'.split('')])
export const isReservedCaptureKey = (k: string) => RESERVED_KEYS.has(k)
/** a key as people say it: ' ' -> space, 'PageDown' -> page down */
export function captureKeyLabel(k: string): string {
  if (k === ' ') return 'space'
  const map: Record<string, string> = { Enter: 'enter', PageDown: 'page down', PageUp: 'page up', ArrowUp: 'up arrow', ArrowDown: 'down arrow', Backspace: 'backspace' }
  return map[k] ?? k.toLowerCase()
}
export const normalizeTicketPrefix = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase()

export interface StaffDraft {
  mode: 'staff' | 'kiosk'
  autoPrint: boolean
  copies: number | ''
  ticketPrefix: string
  captureKey: string
  countdownSec: number | ''
}
export function staffToDraft(s: Pick<VenueSettings, 'mode' | 'staff'>): StaffDraft {
  const d = DEFAULT_SETTINGS.staff!, st = s.staff ?? d
  return {
    mode: s.mode === 'kiosk' ? 'kiosk' : 'staff', autoPrint: st.autoPrint ?? d.autoPrint, copies: st.copies ?? d.copies,
    ticketPrefix: st.ticketPrefix ?? d.ticketPrefix, captureKey: st.captureKey || d.captureKey, countdownSec: st.countdownSec ?? d.countdownSec
  }
}
export interface StaffValidation { ok: boolean; errors: Partial<Record<'copies' | 'ticketPrefix' | 'captureKey' | 'countdownSec', string>>; mode: 'staff' | 'kiosk'; staff?: NonNullable<VenueSettings['staff']> }
export function validateStaffDraft(d: StaffDraft): StaffValidation {
  const errors: StaffValidation['errors'] = {}
  const whole = (v: unknown, [lo, hi]: [number, number]) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
  if (!whole(d.copies, COPIES_RANGE)) errors.copies = `copies must be a whole number from ${COPIES_RANGE[0]} to ${COPIES_RANGE[1]}`
  if (!whole(d.countdownSec, COUNTDOWN_RANGE)) errors.countdownSec = `the countdown must be ${COUNTDOWN_RANGE[0]} (no countdown) to ${COUNTDOWN_RANGE[1]} seconds`
  if (!/^[A-Za-z0-9]{1,3}$/.test(d.ticketPrefix)) errors.ticketPrefix = 'use 1 to 3 letters or numbers, like A'
  if (!d.captureKey) errors.captureKey = 'press the key you want to use'
  else if (isReservedCaptureKey(d.captureKey)) errors.captureKey = `${captureKeyLabel(d.captureKey)} is already used for something else on the staff screen. pick another key.`
  const mode = d.mode === 'kiosk' ? 'kiosk' : 'staff'
  if (Object.keys(errors).length) return { ok: false, errors, mode }
  return { ok: true, errors, mode, staff: { autoPrint: !!d.autoPrint, copies: d.copies as number, ticketPrefix: d.ticketPrefix.toUpperCase(), captureKey: d.captureKey, countdownSec: d.countdownSec as number } }
}

// ─── numbers typed into a box ───
/** a whole number inside a range, or the reason it is not one */
export function wholeNumber(v: number | '', lo: number, hi: number, what: string): { value?: number; error?: string } {
  if (v === '' || !Number.isInteger(v) || v < lo || v > hi) return { error: `${what} must be a whole number from ${lo} to ${hi}` }
  return { value: v }
}
export const PIN_RULE = /^\d{4,8}$/
/** what is wrong with a new pin, if anything */
export function pinProblem(current: string, typedCurrent: string, next: string, again: string): string | undefined {
  if (typedCurrent !== current) return 'the current pin is not right'
  if (!PIN_RULE.test(next)) return 'the new pin must be 4 to 8 digits'
  if (next !== again) return 'the two new pins are not the same'
  if (next === current) return 'the new pin is the same as the old one'
  return undefined
}

// ─── the settings page: one draft, saved in one go, and only what was changed ───
/** Everything the settings page edits, as it is typed (numbers may be empty while typing). */
export interface SettingsDraft {
  venueName: string; accent: string; mode: 'staff' | 'kiosk'
  autoPrint: boolean; copies: number | ''; ticketPrefix: string; captureKey: string; staffCountdown: number | ''
  autoSize: boolean
  welcomeText: string; idleTimeoutSec: number | ''; countdownSec: number | ''; maxPrints: number | ''
  packages: PackageDraft[]; currency: string
  keepForever: boolean; keepDays: number | ''
  /** imagination station. `ticketsKey` is a key typed in now: the saved one is never put into the page, so '' means "leave it alone" */
  startOn: 'home' | 'booth'; ticketsUrl: string; ticketsKey: string
  /** take the saved key off this booth */
  ticketsKeyOff: boolean
}
export type SettingsEdits = Partial<SettingsDraft>
export const KEEP_DAYS_RANGE: [number, number] = [1, 3650]
export function settingsToDraft(s: AdminSettings): SettingsDraft {
  const st = staffToDraft(s), keep = s.retentionDays ?? DEFAULT_RETENTION_DAYS
  return {
    venueName: s.venueName ?? '', accent: s.brand?.accent ?? DEFAULT_SETTINGS.brand.accent, mode: st.mode,
    autoPrint: st.autoPrint, copies: st.copies, ticketPrefix: st.ticketPrefix, captureKey: st.captureKey, staffCountdown: st.countdownSec,
    autoSize: s.autoSize !== false,
    welcomeText: s.welcomeText ?? '', idleTimeoutSec: s.idleTimeoutSec, countdownSec: s.countdownSec, maxPrints: s.maxPrintsPerSession,
    packages: packagesToDraft(s.packages), currency: (s.currency ?? 'USD').toUpperCase(),
    keepForever: keep <= 0, keepDays: keep <= 0 ? DEFAULT_RETENTION_DAYS : keep,
    startOn: s.suite?.startOn === 'booth' ? 'booth' : 'home', ticketsUrl: typeof s.tickets?.url === 'string' ? s.tickets.url : '', ticketsKey: '', ticketsKeyOff: false
  }
}
/** the page as it shows: what is saved, with the person's own changes on top */
export const draftView = (saved: AdminSettings, edits: SettingsEdits): SettingsDraft => ({ ...settingsToDraft(saved), ...edits })
/** take a change into the edits; a value put back to what is saved is no longer a change */
export function editDraft(saved: AdminSettings, edits: SettingsEdits, change: SettingsEdits): SettingsEdits {
  const base = settingsToDraft(saved), next: Record<string, unknown> = { ...edits, ...change }
  for (const k of Object.keys(next)) if (sameValue(next[k], (base as unknown as Record<string, unknown>)[k])) delete next[k]
  return next as SettingsEdits
}
export type DraftErrors = Partial<Record<keyof SettingsDraft, string>> & { rows?: Record<number, string> }
/** What is wrong with the page as it shows. Only fields the person changed can stop a save. */
export function checkDraft(d: SettingsDraft, edits: SettingsEdits = d): DraftErrors {
  const e: DraftErrors = {}
  const has = (k: keyof SettingsDraft) => k in edits
  if (has('venueName') && !d.venueName.trim()) e.venueName = 'give the venue a name. it is printed under the photo unless a layout says otherwise.'
  if (has('accent') && !isHexColour(d.accent)) e.accent = 'the colour must look like #b80021'
  const st = validateStaffDraft({ mode: d.mode, autoPrint: d.autoPrint, copies: d.copies, ticketPrefix: d.ticketPrefix, captureKey: d.captureKey, countdownSec: d.staffCountdown })
  if (has('copies') && st.errors.copies) e.copies = st.errors.copies
  if (has('ticketPrefix') && st.errors.ticketPrefix) e.ticketPrefix = st.errors.ticketPrefix
  if (has('captureKey') && st.errors.captureKey) e.captureKey = st.errors.captureKey
  if (has('staffCountdown') && st.errors.countdownSec) e.staffCountdown = st.errors.countdownSec
  const num = (k: 'idleTimeoutSec' | 'countdownSec' | 'maxPrints' | 'keepDays', lo: number, hi: number, what: string) => { if (has(k)) { const r = wholeNumber(d[k], lo, hi, what); if (r.error) e[k] = r.error } }
  num('idleTimeoutSec', 10, 600, 'the seconds before the booth goes back to the start'); num('countdownSec', 1, 10, 'the countdown'); num('maxPrints', 1, 20, 'the print limit')
  if (!d.keepForever && (has('keepDays') || has('keepForever'))) { const r = wholeNumber(d.keepDays, ...KEEP_DAYS_RANGE, 'the number of days'); if (r.error) e.keepDays = r.error }
  if (has('packages')) { const p = checkPackages(d.packages); if (!p.ok) e.rows = p.errors }
  if ((has('currency') || has('packages')) && d.packages.length && !isCurrency(d.currency)) e.currency = 'choose a currency'
  // an empty address is fine: it means this booth has no ticketing
  if (has('ticketsUrl') && d.ticketsUrl.trim() && !ticketsAddress(d.ticketsUrl).ok) e.ticketsUrl = TICKETS_URL_RULE
  if (has('ticketsKey') && d.ticketsKey.trim() && !looksLikeKey(d.ticketsKey.trim())) e.ticketsKey = TICKETS_KEY_RULE
  return e
}
export const draftOk = (e: DraftErrors): boolean => Object.keys(e).length === 0
/**
 * The person's changes put onto the settings as the booth has them right now. Anything they did not touch keeps the booth's
 * current value, whatever this page showed. Call only when checkDraft found nothing wrong.
 */
export function applyEdits(fresh: AdminSettings, edits: SettingsEdits): AdminSettings {
  const next: AdminSettings = { ...fresh }, has = (k: keyof SettingsDraft) => k in edits
  if (has('venueName')) next.venueName = edits.venueName!.trim().slice(0, 120)
  if (has('accent')) next.brand = { ...fresh.brand, accent: edits.accent! }
  if (has('mode')) next.mode = edits.mode
  const staff = { ...(DEFAULT_SETTINGS.staff!), ...(fresh.staff ?? {}) }
  if (has('autoPrint')) staff.autoPrint = !!edits.autoPrint
  if (has('copies')) staff.copies = edits.copies as number
  if (has('ticketPrefix')) staff.ticketPrefix = normalizeTicketPrefix(edits.ticketPrefix!)
  if (has('captureKey')) staff.captureKey = edits.captureKey!
  if (has('staffCountdown')) staff.countdownSec = edits.staffCountdown as number
  if (!sameValue(staff, fresh.staff)) next.staff = staff
  if (has('autoSize')) next.autoSize = !!edits.autoSize
  if (has('welcomeText')) next.welcomeText = edits.welcomeText!.trim().slice(0, 120)
  if (has('idleTimeoutSec')) next.idleTimeoutSec = edits.idleTimeoutSec as number
  if (has('countdownSec')) next.countdownSec = edits.countdownSec as number
  if (has('maxPrints')) next.maxPrintsPerSession = edits.maxPrints as number
  if (has('packages')) { const list = checkPackages(edits.packages!).packages; next.packages = list.length ? list : undefined }
  if (has('currency')) next.currency = edits.currency!.toUpperCase()
  if (has('keepForever') || has('keepDays')) { const v = draftView(fresh, edits); next.retentionDays = v.keepForever ? 0 : (v.keepDays as number) }
  if (has('startOn')) next.suite = { ...fresh.suite, startOn: edits.startOn === 'booth' ? 'booth' : 'home' }
  if (has('ticketsUrl') || has('ticketsKey') || has('ticketsKeyOff')) {
    const t: TicketsSettings = { url: fresh.tickets?.url ?? '', deviceToken: fresh.tickets?.deviceToken ?? '' }
    if (has('ticketsUrl')) {
      const a = ticketsAddress(edits.ticketsUrl); t.url = a.ok ? a.base : '' // saved the way the booth uses it: https:// in front, no slash at the end
      // a key is given out by one tickets site: when the address moves to another site the old key does not go with it
      if (a.ok && t.deviceToken && !keyGoesWith(fresh, a.base)) t.deviceToken = ''
    }
    if (edits.ticketsKeyOff) t.deviceToken = ''
    if (edits.ticketsKey?.trim()) t.deviceToken = edits.ticketsKey.trim()
    if (!sameValue(t, fresh.tickets)) next.tickets = t
  }
  return next
}
/** does this change make the booth delete photos it would have kept? (days: 0 = keep until someone deletes them) */
export function deletesSooner(savedDays: number | undefined, nextDays: number | undefined): boolean {
  const a = savedDays ?? DEFAULT_RETENTION_DAYS, b = nextDays ?? DEFAULT_RETENTION_DAYS
  return b > 0 && (a <= 0 || b < a)
}

/** what each setting is called on screen (for the list of what a settings file changes) */
export const SETTING_NAMES: Record<string, string> = {
  venueName: 'venue name', welcomeText: 'welcome text', idleTimeoutSec: 'back to the start after', countdownSec: 'self-serve countdown', maxPrintsPerSession: 'print limit for guests',
  retentionDays: 'how long photos are kept', defaultLayoutId: 'print layout', activeExhibitId: 'exhibit on the booth', brand: 'brand colour', key: 'green screen', keyProfiles: 'lighting setups',
  mode: 'how the booth runs', staff: 'staff options', share: 'sharing (without the key)', preview: 'live picture', turn: 'how the camera is mounted', autoSize: 'keep guests a similar size',
  autoDisplay: 'open the guest screen by itself', showResult: 'show the finished photo', mirrorDisplay: 'mirror the guest screen', paper: 'paper counter (roll size and warning)',
  packages: 'what the counter sells', currency: 'currency', suite: 'what this computer starts on', tickets: 'tickets address (without the key)',
  'tickets.url': 'tickets address', 'tickets.deviceToken': 'key for tickets',
  adminPin: 'admin pin', cameraId: 'camera', webcam: 'webcam', printerName: 'printer', hotFolder: 'photo folder', 'share.apiKey': 'sharing key', 'share.enabled': 'sharing switched on', 'paper.left': 'paper left on the roll',
  'brand.logoFile': 'logo on the prints', 'staff.defaultSceneId': 'scene the staff screen starts on'
}
export const settingName = (key: string): string => SETTING_NAMES[key] ?? `“${key}”`

// ─── green screen: plain words for what the booth did and what would help ───
/** how the people were cut out of a photo, said plainly. `fine` false = it worked, but not the way it was set up to. */
export function cutoutWords(mode: KeyParams['mode'], used: 'chroma' | 'ai' | 'hybrid', greenShare?: number, wanted: 'chroma' | 'ai' | 'hybrid' = used): { fine: boolean; text: string } {
  const pct = greenShare === undefined ? '' : ` ${Math.round(greenShare * 100)}% of the picture was green screen.`
  if (used === 'chroma') {
    if (mode === 'ai') return { fine: false, text: 'cutting people out without a green screen did not work on this computer, so the green was removed instead.' }
    // the booth wanted to step in (no screen, a patchy one, things beside it) and could not
    if (wanted !== 'chroma') return { fine: false, text: 'the screen was not good enough in this picture, and cutting people out without it did not work on this computer, so only the green was removed. check the screen and its lights.' }
    return { fine: true, text: `the green screen was removed.${pct}` }
  }
  if (used === 'hybrid') return { fine: true, text: 'the green screen was removed, and what the camera saw beside the screen was tidied away.' }
  if (mode === 'ai') return { fine: true, text: 'the people were cut out without a green screen.' }
  return { fine: false, text: 'no usable green screen was found in the photo, so the people were cut out without it. that is slower and less exact around hair: check the screen and its lights.' }
}
/** advice from how the green came out: `coverage` = share of the picture removed, `edgeNoise` = share of soft edge */
export function keyAdvice(q: { coverage: number; edgeNoise: number }): string[] {
  const tips: string[] = []
  if (q.coverage < 0.1) tips.push('very little green was found. click the green in the picture, or raise “how much green to remove”.')
  if (q.coverage > 0.9) tips.push('almost the whole picture was removed. lower “how much green to remove”, and check that nobody is wearing green.')
  if (q.edgeNoise > 0.3) tips.push('edges look fuzzy. light the screen evenly and move people a step or two away from it.')
  if (q.edgeNoise < 0.01 && q.coverage >= 0.1 && q.coverage <= 0.9) tips.push('edges look cut out with scissors. add a little “edge softness”.')
  return tips
}
/** the sliders of the green screen page, in plain words */
export type KeySliderId = 'similarity' | 'smoothness' | 'spill' | 'edgeShrink'
export const KEY_SLIDERS: { id: KeySliderId; label: string; about: string; min: number; max: number; step: number }[] = [
  { id: 'similarity', label: 'how much green to remove', about: 'higher removes more shades of green. too high eats into clothes and hair.', min: 0, max: 1, step: 0.01 },
  { id: 'smoothness', label: 'edge softness', about: 'higher makes softer edges around people.', min: 0, max: 1, step: 0.01 },
  { id: 'spill', label: 'green glow on people', about: 'higher takes away more of the green light that the screen throws onto skin and clothes.', min: 0, max: 1, step: 0.01 },
  { id: 'edgeShrink', label: 'trim the outline', about: 'cuts a thin line off the outline of people when a green rim stays.', min: 0, max: 4, step: 0.5 }
]
/**
 * The part of a slider's travel that changes anything. `effect` says what the booth makes of a value; where it stops
 * changing towards either end, the slider stops too, so no part of it is dead.
 */
export function usefulRange(lo: number, hi: number, step: number, effect: (v: number) => unknown): [number, number] {
  const n = Math.round((hi - lo) / step), at = (i: number) => Math.round((lo + i * step) * 1e6) / 1e6
  const first = stable(effect(lo)), last = stable(effect(hi))
  let a = 0, b = n
  while (a < n && stable(effect(at(a + 1))) === first) a++
  while (b > 0 && stable(effect(at(b - 1))) === last) b--
  return a < b ? [at(a), at(b)] : [lo, hi]
}
/** how far along its useful travel a value is, as '40%' */
export const alongRange = (v: number, [lo, hi]: [number, number]): string => `${Math.round(clamp((v - lo) / (hi - lo || 1), 0, 1) * 100)}%`

// ─── green screen: the page's working copy ───
export const STAGE_LIMIT = 0.45
export type StagePart = NonNullable<KeyParams['stage']>
/** a tidy "part of the picture to use": each side between nothing and 45% left out, or undefined when nothing is */
export function cleanStage(st?: Partial<StagePart>): StagePart | undefined {
  const f = (v: unknown) => Math.round(clamp(Number(v) || 0, 0, STAGE_LIMIT) * 1000) / 1000
  const out = { left: f(st?.left), right: f(st?.right), top: f(st?.top), bottom: f(st?.bottom) }
  return out.left || out.right || out.top || out.bottom ? out : undefined
}
/** What was changed on the green screen page, compared with what the booth has saved. `stage: undefined` = taken away. */
export function keyEdits(saved: KeyParams, draft: KeyParams): Partial<KeyParams> {
  const a = orderKey(saved), b = orderKey(draft), out: Partial<KeyParams> = {}
  for (const k of ['keyColor', 'similarity', 'smoothness', 'spill', 'edgeShrink', 'mode'] as const) if (!sameValue(a[k], b[k])) (out as Record<string, unknown>)[k] = b[k]
  if (!sameValue(a.stage, b.stage)) out.stage = b.stage
  return out
}
/** those changes put onto the values the booth has right now, in the order the booth keeps them */
export function applyKeyEdits(fresh: KeyParams, edits: Partial<KeyParams>): KeyParams {
  const next: KeyParams = { ...fresh, ...edits }
  if ('stage' in edits && !edits.stage) delete next.stage
  return orderKey(next)
}
/** How the screen looks in the picture right now, and what would help. */
export interface ScreenLook { light: Light; title: string; tips: string[] }
export function screenLook(o: { mode: KeyParams['mode']; found: boolean; gaps: string[]; fixedPart: boolean; quality?: QualityReport; advice?: string[] }): ScreenLook {
  if (o.mode === 'ai') return { light: 'off', title: 'no green screen is used', tips: ['people are cut out of whatever is behind them, after the photo is taken.', 'press “try it on this picture” to see how that comes out.'] }
  if (!o.found) {
    return o.mode === 'chroma'
      ? { light: 'bad', title: 'no green screen found in this picture', tips: ['with “green screen only” nothing can be removed then. point the camera at the screen and switch its lights on, or choose “automatic”.'] }
      : { light: 'warn', title: 'no green screen found in this picture', tips: ['the booth would cut people out without it. that is slower and less exact around hair.', 'check that the camera points at the screen and that its lights are on.'] }
  }
  const tips: string[] = []
  const sides = o.gaps.length <= 1 ? o.gaps.join('') : `${o.gaps.slice(0, -1).join(', ')} and ${o.gaps[o.gaps.length - 1]}`
  if (o.gaps.length && !o.fixedPart) {
    tips.push(o.mode === 'auto'
      ? `the camera sees past the screen at the ${sides}. the booth leaves that part out by itself. for the best result move the camera closer or zoom in.`
      : `the camera sees past the screen at the ${sides}. press “find it in this picture” under “part of the picture to use”, or choose “automatic”.`)
  }
  const q = o.quality, good = q?.label === 'good'
  for (const t of [...(q && !(good && q.tips.length === 1) ? q.tips : []), ...(o.advice ?? [])]) if (!tips.includes(t)) tips.push(t)
  const light: Light = !q ? 'off' : q.label === 'poor' ? 'bad' : q.label === 'ok' || tips.length ? 'warn' : 'ok'
  if (!tips.length) tips.push('even light and clean edges. nothing to do.')
  return { light, title: light === 'ok' ? 'the green screen looks good' : light === 'bad' ? 'the green screen needs a hand' : light === 'warn' ? 'the green screen works, and could be better' : 'looking at the screen…', tips }
}

// ─── booth test (test lab) ───
export type StepState = 'wait' | 'run' | 'ok' | 'warn' | 'bad' | 'skip'
export interface TestStep { id: string; title: string; state: StepState; note?: string; ms?: number }
export const TEST_STEPS: Pick<TestStep, 'id' | 'title'>[] = [
  { id: 'photo', title: 'take a photo' }, { id: 'cutout', title: 'cut the people out' }, { id: 'sheet', title: 'put them in a scene and build the print' },
  { id: 'queue', title: 'practice print (no paper)' }, { id: 'printer', title: 'ask the printer how it is' }, { id: 'tidy', title: 'throw the test photo away' }
]
export const freshSteps = (): TestStep[] => TEST_STEPS.map(s => ({ ...s, state: 'wait' as StepState }))
/** one line for the whole test */
export function testVerdict(steps: TestStep[]): { light: Light; text: string } {
  if (steps.some(s => s.state === 'run' || s.state === 'wait')) return { light: 'off', text: 'not finished.' }
  const bad = steps.filter(s => s.state === 'bad'), warn = steps.filter(s => s.state === 'warn')
  if (bad.length) return { light: 'bad', text: `${count(bad.length, 'step')} did not work: ${bad.map(s => s.title).join(', ')}.` }
  if (warn.length) return { light: 'warn', text: `it works. ${count(warn.length, 'thing')} to look at: ${warn.map(s => s.title).join(', ')}.` }
  return { light: 'ok', text: 'every step worked.' }
}
/** the steps as rows for the saved report */
export const stepsToTimings = (steps: TestStep[]): StageTiming[] => steps.filter(s => s.state !== 'wait' && s.state !== 'run' && s.state !== 'skip').map(s => ({ stage: s.title, ms: s.ms ?? 0, ok: s.state !== 'bad', note: s.note }))
