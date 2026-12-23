// End-of-day numbers: pure, so the desktop app, the web demo and the tests share one version.
import type { BackgroundScene, DayReport, Session } from './types'

export const dayKey = (t: number): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** real sheets of paper: copies that were only saved as a pdf do not count */
export const paperPrints = (s: Pick<Session, 'printed' | 'pdfs'>): number => Math.max(0, s.printed - (s.pdfs ?? 0))
export const ticketText = (s: Pick<Session, 'ticket' | 'variant'>, prefix = 'A'): string =>
  s.ticket === undefined ? '' : `${prefix}${String(s.ticket).padStart(3, '0')}${s.variant && s.variant > 1 ? `-${s.variant}` : ''}`

/** `sessions`: everything started that day. Practice shots and retaken ones are left out; a second scene of the same party is not a second group. */
export function dayReport(day: string, sessions: Session[], scenes: Pick<BackgroundScene, 'id' | 'name'>[] = []): DayReport {
  const r: DayReport = { day, groups: 0, prints: 0, pdfs: 0, emailed: 0, byScene: [], byHour: Array(24).fill(0), sales: [], revenue: 0 }
  const names = new Map(scenes.map(s => [s.id, s.name]))
  const byScene = new Map<string, DayReport['byScene'][number]>(), sales = new Map<string, DayReport['sales'][number]>()
  for (const s of sessions) {
    if (s.test || s.removed || !s.shots.length && !s.composite && !s.printed) continue
    const paper = paperPrints(s)
    r.prints += paper; r.pdfs += s.pdfs ?? 0
    if (s.emailed) r.emailed++
    if (!s.variantOf) { r.groups++; r.byHour[new Date(s.createdAt).getHours()]++ }
    r.firstAt = Math.min(r.firstAt ?? s.createdAt, s.createdAt); r.lastAt = Math.max(r.lastAt ?? s.createdAt, s.createdAt)
    if (s.sceneId) {
      const e = byScene.get(s.sceneId) ?? { id: s.sceneId, name: names.get(s.sceneId) ?? s.sceneId, groups: 0, prints: 0 }
      e.groups++; e.prints += paper; byScene.set(s.sceneId, e)
    }
    if (s.sale) {
      const e = sales.get(s.sale.name) ?? { name: s.sale.name, count: 0, amount: 0 }
      e.count++; e.amount = round2(e.amount + s.sale.price); sales.set(s.sale.name, e)
      r.revenue = round2(r.revenue + s.sale.price)
    }
  }
  r.byScene = [...byScene.values()].sort((a, b) => b.groups - a.groups || b.prints - a.prints || a.name.localeCompare(b.name))
  r.sales = [...sales.values()].sort((a, b) => b.amount - a.amount || b.count - a.count)
  return r
}
const round2 = (n: number) => Math.round(n * 100) / 100

/** Quoted for spreadsheets; text that would run as a formula is defused. */
export function csvCell(v: string | number | undefined): string {
  if (v === undefined || v === '') return ''
  if (typeof v === 'number') return String(v)
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}
/** The day's list, one row per picture, for a spreadsheet. Never contains a guest's email address. */
export function dayCsv(sessions: Session[], scenes: Pick<BackgroundScene, 'id' | 'name'>[] = [], prefix = 'A'): string {
  const names = new Map(scenes.map(s => [s.id, s.name]))
  const rows: (string | number | undefined)[][] = [['ticket', 'date', 'time', 'name', 'scene', 'prints', 'saved as pdf', 'package', 'price', 'emailed']]
  for (const s of sessions) {
    if (s.test || s.removed) continue
    const d = new Date(s.createdAt)
    rows.push([ticketText(s, prefix), dayKey(s.createdAt), `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      s.label, s.sceneId ? names.get(s.sceneId) ?? s.sceneId : '', paperPrints(s), s.pdfs ?? 0, s.sale?.name, s.sale ? s.sale.price : undefined, s.emailed ? 'yes' : ''])
  }
  return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
