import type { Access, L } from '../../shared/api'
import type {
  ActivityList, AdminAddon, AdminDevice, AdminEmail, AdminEmailList, AdminEmailRow, AdminExhibition, AdminOrder, AdminOrderList, AdminProgramme, AdminPromo, AdminRun, AdminRunRow, AdminStaff,
  AdminTicketType, AdminVenue, CapacityDay, MoveOptions, NewDeviceKey, OrgSettings, RefundInput, RefundPreview, RunImpact, TodayView,
} from '../../shared/api-admin'
import { ADDON_KINDS, ORDER_CHANNELS, ORDER_STATUSES, RUN_STATUSES, STAFF_ROLES } from '../../shared/api-admin'
import { sql, type Sql } from '../db/index'
import {
  activityRow, addOrderNote, capacityDay, changes, escLike, getRun, isCountry, isCurrency, listOrders, listRuns, orderDetail, previewRefund, realDate, refund, runImpact, saveRun, setCapacity,
  setDayClosed, timeZoneOf, todayView, wrong,
} from '../domain/admin'
import { actorOf, audit } from '../domain/audit'
import { checkPassword, createDevice, createStaff, SESSION_COOKIE } from '../domain/auth'
import { allRuns, dayView, hallOf, isComing, runById } from '../domain/catalog'
import { flushEmails, onlyOnce, queueEmail, REFUSED } from '../domain/emails'
import { countedOrders, countedTickets, moveOrder, orderById, resendConfirmation } from '../domain/orders'
import { lockRun } from '../domain/places'
import { hashPassword, sha256 } from '../lib/crypto'
import { bad, conflict, notFound, parseCookies, ROLE_LEVEL, route, z, zId, zTime, type Ctx, type Role, type Route } from '../lib/http'
import { newId, tidyCode } from '../lib/ids'
import { addDays, utcToZoned, zonedToUtc } from '../lib/tz'
import { acting } from './public'

// The back office: setting up what is sold, looking after orders, staff accounts and devices, reading the emails and the activity log.
// Every route here is for managers unless it says owner, asks only about the signed-in person's own company (c.orgId),
// and writes what it changed to the activity log. Orders are changed only through the functions in domain/orders.ts.

// ---- shapes: every message is written for the person filling in the form ----

const zText = (max: number) => z.string('needed').trim().max(max, `at most ${max} characters`)
const zNeeded = (max: number) => z.string('needed').trim().min(1, 'needed').max(max, `at most ${max} characters`)
/** a text in both languages: English is needed, Spanish falls back to English when left empty */
const zBoth = (max: number) => z.object({ en: zNeeded(max), es: zText(max) }, 'needed')
const zBothOptional = (max: number) => z.object({ en: zText(max), es: zText(max) }, 'needed')
const zInt = (min: number, max: number) => z.number('use a whole number').int('use a whole number').min(min, min === 0 ? 'not below zero' : `at least ${min}`).max(max, `at most ${max}`)
const zMoney = z.number('use an amount').int('use an amount').min(0, 'not below zero').max(100_000_000, 'that is too much')
const zYesNo = z.boolean('choose yes or no')
const zDay = z.string('use a date like 2027-01-15').refine(realDate, 'use a real date like 2027-01-15')
const zSlug = z.string('needed').trim().toLowerCase().min(1, 'needed').max(80, 'at most 80 characters').regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use small letters, numbers and dashes, like titanic-chicago')
const zCode = z.string('needed').trim().toLowerCase().min(1, 'needed').max(40, 'at most 40 characters').regex(/^[a-z0-9]+([_-][a-z0-9]+)*$/, 'use small letters, numbers and dashes, like adult or photo-1')
const zMail = z.string('needed').trim().toLowerCase().min(1, 'needed').max(200, 'that is too long').regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'that does not look like an email address')
const zPerson = z.string('needed').trim().min(1, 'needed').max(120, 'at most 120 characters')
const zPassword = z.string('needed').min(1, 'needed').max(200, 'at most 200 characters')
const zRole = z.enum(STAFF_ROLES as [Role, ...Role[]], 'choose a role')
const zPage = z.coerce.number('use a number').int('use a number').min(0, 'not below zero').max(100_000, 'that is too far').default(0)
const PER_PAGE = 50

/** what follows "?" in the address, checked the same way a body is */
function query<T>(c: Ctx, schema: z.ZodType<T>): T {
  const raw: Record<string, string> = {}
  c.url.searchParams.forEach((v, k) => { if (v !== '') raw[k] = v })
  const out = schema.safeParse(raw)
  if (out.success) return out.data
  const fields: Record<string, string> = {}
  for (const issue of out.error.issues) fields[issue.path.join('.') || '_'] ??= issue.message
  throw bad('invalid', 'some of that is missing or wrong', fields)
}

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null)
const paged = <T>(rows: T[], page: number, total: number) => ({ rows, page, per_page: PER_PAGE, total, has_more: (page + 1) * PER_PAGE < total })

// ---- exhibitions ----

/** a picture is a file on this site: other sites' pictures are not shown by the store */
const zArt = z.string('needed').trim().max(300, 'at most 300 characters').refine(s => s === '' || (/^\/[^/\\]/.test(s) && !/[\s"'<>\\]/.test(s)), 'use a path on this site, like /exhibits/titanic/hero.jpg')
const zExhibition = z.object({
  slug: zSlug, name: zNeeded(120), short: zNeeded(40),
  content: z.object({
    tagline: zBoth(200), description: zBoth(4000), highlights: z.array(zBoth(300), 'use a list').max(12, 'at most 12'), ages: zBothOptional(120),
    good_to_know: z.array(zBoth(500), 'use a list').max(12, 'at most 12'),
    faq: z.array(z.object({ q: zBoth(300), a: zBoth(1500) }, 'needed'), 'use a list').max(30, 'at most 30'),
  }, 'needed'),
  art: z.object({ hero: zArt, card: zArt, tall: zArt, voucher: zArt }, 'needed'),
  tint: z.string('needed').trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'use a colour like #2a211a'),
  duration_minutes: zInt(5, 600),
  voucher: z.object({ title: zBoth(120), blurb: zBoth(400), amounts: z.array(zMoney.min(1, 'more than zero'), 'use a list').min(1, 'add at least one amount').max(8, 'at most 8 amounts') }, 'needed').nullable(),
  active: zYesNo,
})

const EXHIBITION = sql`
  select e.id, e.slug, e.name, e.short, e.content, e.art, e.tint, e.duration_minutes, e.voucher, e.active, e.sort, e.created_at,
    (select count(*)::int from runs r where r.exhibition_id = e.id) as runs,
    (select count(*)::int from runs r where r.exhibition_id = e.id and r.status = 'on_sale') as runs_on_sale,
    (select coalesce(jsonb_agg(distinct v.currency), '[]'::jsonb) from runs r join venues v on v.id = r.venue_id where r.exhibition_id = e.id) as currencies
  from exhibitions e`
type ExhibitionRow = Omit<AdminExhibition, 'created_at'> & { created_at: Date }
const exhibitionView = (e: ExhibitionRow): AdminExhibition => ({ ...e, created_at: iso(e.created_at)! })
async function exhibition(c: Ctx, id: string): Promise<AdminExhibition> {
  const e = await c.db.one<ExhibitionRow>(sql`${EXHIBITION} where e.org_id = ${c.orgId} and e.id = ${id}`)
  if (!e) throw notFound('that exhibition does not exist')
  return exhibitionView(e)
}
/** an exhibition that is switched off sells nothing and is not coming either: it cannot be switched off while one of its runs is on sale or shown as coming soon */
async function refuseOffWhileShown(c: Ctx, id: string): Promise<void> {
  const on = await c.db.one<{ slug: string }>(sql`select slug from runs where org_id = ${c.orgId} and exhibition_id = ${id} and status = 'on_sale' limit 1`)
  if (on) throw wrong({ active: `this exhibition has a run on sale (${on.slug}): pause or end it first, then switch the exhibition off` })
  const coming = (await allRuns(c.db, c.orgId)).find(r => r.exhibition_id === id && isComing(r, c.now))
  if (coming) throw wrong({ active: `guests see this exhibition as coming soon (${coming.slug}): switch that off first, under "guests and fever" of that run, then switch the exhibition off` })
}
/** a show and its cities all stand under /e/, so a show may have neither the address of another one nor that of a city (saveRun asks the same the other way round) */
async function freeAddress(c: Ctx, slug: string): Promise<void> {
  if (await c.db.one(sql`select 1 as x from exhibitions where org_id = ${c.orgId} and slug = ${slug}`)) throw wrong({ slug: 'another exhibition already uses that address: choose a different one' })
  if (await c.db.one(sql`select 1 as x from runs where org_id = ${c.orgId} and slug = ${slug}`)) throw wrong({ slug: 'a run already uses that address: choose a different one' })
}

// ---- venues ----

const zVenue = z.object({
  name: zNeeded(120), city: zNeeded(80), region: zText(80).nullable().transform(v => v || null),
  country: z.string('needed').trim().toUpperCase().refine(isCountry, 'use a two-letter country code, like US or MX'),
  address: zText(300),
  timezone: z.string('needed').trim().refine(s => timeZoneOf(s) !== null, 'that is not a time zone we know: use one like America/Chicago').transform(s => timeZoneOf(s)!),
  currency: z.string('needed').trim().toUpperCase().refine(isCurrency, 'use a three-letter currency code, like USD or EUR'),
  locale: z.enum(['en', 'es'], 'choose english or spanish'),
  tax: z.object({ mode: z.enum(['none', 'included', 'added'], 'choose one'), rate_bps: zInt(0, 5000), label: zBothOptional(60) }, 'needed'),
}).superRefine((v, ctx) => {
  if (v.tax.mode === 'none') return
  if (v.tax.rate_bps <= 0) ctx.addIssue({ code: 'custom', path: ['tax', 'rate_bps'], message: 'say what the rate is, or choose "no tax"' })
  if (!v.tax.label.en) ctx.addIssue({ code: 'custom', path: ['tax', 'label', 'en'], message: 'say what the tax is called, like sales tax or VAT' })
})

const VENUE = sql`
  select v.id, v.name, v.city, v.region, v.country, v.address, v.timezone, v.currency, v.locale, v.tax, v.created_at,
    (select count(*)::int from runs r where r.venue_id = v.id) as runs,
    exists (select 1 from orders o join runs r on r.id = o.run_id where r.venue_id = v.id) as has_orders
  from venues v`
type VenueRow = Omit<AdminVenue, 'created_at'> & { created_at: Date }
const venueView = (v: VenueRow): AdminVenue => ({ ...v, created_at: iso(v.created_at)! })
async function venue(c: Ctx, id: string): Promise<AdminVenue> {
  const v = await c.db.one<VenueRow>(sql`${VENUE} where v.org_id = ${c.orgId} and v.id = ${id}`)
  if (!v) throw notFound('that venue does not exist')
  return venueView(v)
}

// ---- runs and what is sold in them ----

const zHours = z.array(z.tuple([zTime, zTime], 'use an opening and a closing time'), 'use a list of opening hours').max(6, 'at most 6 sets of hours a day')
const zDates = z.array(zDay, 'use a list of dates').max(400, 'at most 400 dates').transform(list => [...new Set(list)].sort())
const zSchedule = z.object({
  starts_on: zDay, ends_on: zDay,
  weekly: z.object({ mon: zHours, tue: zHours, wed: zHours, thu: zHours, fri: zHours, sat: zHours, sun: zHours }, 'needed'),
  closed_dates: zDates,
  slot_minutes: zInt(5, 240), last_entry_minutes: zInt(0, 600),
})
const zRun = zSchedule.extend({
  exhibition_id: zId, venue_id: zId, slug: zSlug, status: z.enum(RUN_STATUSES as [typeof RUN_STATUSES[number], ...typeof RUN_STATUSES], 'choose one'),
  peak_dates: zDates,
  slot_capacity: zInt(1, 100_000),
  day_capacity: zInt(1, 1_000_000).nullable(), open_capacity: zInt(1, 10_000_000).nullable(),
  fee_per_ticket: zMoney, fee_display: z.enum(['included', 'added'], 'choose one'),
  reschedule_cutoff_hours: zInt(0, 720).nullable(),
  early_minutes: zInt(0, 600), late_minutes: zInt(0, 600),
})
/** opening must come before closing, and one day's hours must not overlap. Hours are kept in order. */
function checkSchedule<T extends z.infer<typeof zSchedule>>(v: T): T {
  const fields: Record<string, string> = {}
  if (v.ends_on < v.starts_on) fields.ends_on = 'the last day cannot be before the first day'
  for (const [day, hours] of Object.entries(v.weekly)) {
    hours.sort((a, b) => (a[0] < b[0] ? -1 : 1))
    hours.forEach(([open, close], i) => {
      if (close <= open) fields[`weekly.${day}`] ??= 'closing has to be after opening'
      else if (i > 0 && open < hours[i - 1][1]) fields[`weekly.${day}`] ??= 'these hours overlap'
    })
  }
  if (Object.keys(fields).length) throw bad('invalid', Object.values(fields)[0], fields)
  return v
}

const zTicketType = z.object({
  code: zCode, name: zBoth(80), description: zBothOptional(300).nullable().transform(d => (d && (d.en || d.es) ? d : null)),
  access: z.enum(['timed', 'day', 'open'], 'choose one'),
  price: zMoney, weekend_price: zMoney.nullable(), peak_price: zMoney.nullable(),
  admits: zInt(1, 50), online: zYesNo, active: zYesNo,
  // left out = as it was: a page that was open before this existed cannot take an extra out of a ticket by saving it
  includes: z.array(zId, 'use a list').max(10, 'at most 10 extras').transform(list => [...new Set(list)]).optional(),
})
const zAddon = z.object({
  code: zCode, kind: z.enum(ADDON_KINDS as [typeof ADDON_KINDS[number], ...typeof ADDON_KINDS], 'choose one'), name: zBoth(80), description: zBoth(600), price: zMoney,
  photo: z.object({ prints: zInt(0, 20), digital: zYesNo }, 'needed').nullable(),
  active: zYesNo,
}).superRefine((v, ctx) => {
  if (v.kind !== 'photo_package') return
  if (!v.photo) ctx.addIssue({ code: 'custom', path: ['photo'], message: 'say what the photo package gives' })
  else if (v.photo.prints === 0 && !v.photo.digital) ctx.addIssue({ code: 'custom', path: ['photo', 'prints'], message: 'a photo package gives at least one print or a digital copy' })
})
const zProgramme = z.object({ code: zCode, kind: z.enum(['school', 'group'], 'choose one'), name: zBoth(120), description: zBoth(1500), price_per_head: zMoney, min_size: zInt(1, 2000), active: zYesNo })
const zPromo = z.object({
  code: z.string('needed').transform(tidyCode).pipe(z.string().regex(/^[A-Z0-9]{3,24}$/, 'use 3 to 24 letters and numbers, like SPRING10')),
  label: zBoth(80), kind: z.enum(['percent', 'amount'], 'choose one'), value: zInt(1, 100_000_000),
  max_uses: zInt(1, 10_000_000).nullable(), starts_on: zDay.nullable(), ends_on: zDay.nullable(),
  scope: z.enum(['run', 'all'], 'choose one'), active: zYesNo,
}).superRefine((v, ctx) => {
  if (v.kind === 'percent' && v.value > 100) ctx.addIssue({ code: 'custom', path: ['value'], message: 'a percentage is between 1 and 100' })
  if (v.starts_on && v.ends_on && v.ends_on < v.starts_on) ctx.addIssue({ code: 'custom', path: ['ends_on'], message: 'the last day cannot be before the first day' })
})

// "sold" leaves out what was only ordered in practice mode, once that is over
const ticketTypes = (c: Ctx, runId: string, id?: string) => c.db.query<AdminTicketType>(sql`
  select y.id, y.run_id, y.code, y.name, y.description, y.access, y.price, y.weekend_price, y.peak_price, y.admits, y.online, y.active, y.sort, y.includes,
    (select count(*)::int from tickets t where t.ticket_type_id = y.id and t.status <> 'void' ${countedTickets(c.config.practice)}) as sold
  from ticket_types y where y.org_id = ${c.orgId} and y.run_id = ${runId} ${id ? sql`and y.id = ${id}` : sql``} order by y.sort, y.price desc, y.id`)
const addons = (c: Ctx, runId: string, id?: string) => c.db.query<AdminAddon>(sql`
  select a.id, a.run_id, a.code, a.kind, a.name, a.description, a.price, a.photo, a.active, a.sort,
    (select coalesce(sum(i.qty), 0)::int from order_items i join orders o on o.id = i.order_id
      where i.kind = 'addon' and i.ref_id = a.id and o.status in ('paid', 'refunded') ${countedOrders(c.config.practice)}) as sold
  from addons a where a.org_id = ${c.orgId} and a.run_id = ${runId} ${id ? sql`and a.id = ${id}` : sql``} order by a.sort, a.price, a.id`)
const programmes = (c: Ctx, runId: string, id?: string) => c.db.query<AdminProgramme>(sql`
  select p.id, p.run_id, p.code, p.kind, p.name, p.description, p.price_per_head, p.min_size, p.active,
    (select count(*)::int from group_bookings g where g.programme_id = p.id) as requests
  from programmes p where p.org_id = ${c.orgId} and p.run_id = ${runId} ${id ? sql`and p.id = ${id}` : sql``} order by p.kind desc, p.code`)

interface PromoRow { id: string; run_id: string | null; code: string; label: L; kind: 'percent' | 'amount'; value: number; max_uses: number | null; used: number; starts_at: Date | null; ends_at: Date | null; active: boolean; created_at: Date; currency: string | null }
/**
 * A code's first and last day, by the venue's own calendar. An amount off is an amount in the currency it was typed in:
 * a run priced in another one never takes it, so there it shows as off, until somebody saves it again for that run.
 */
const promoView = (p: PromoRow, run: { timezone: string; currency: string }): AdminPromo => ({
  id: p.id, run_id: p.run_id, code: p.code, label: p.label, kind: p.kind, value: p.value, max_uses: p.max_uses, used: p.used,
  starts_on: p.starts_at ? utcToZoned(new Date(p.starts_at), run.timezone).date : null, ends_on: p.ends_at ? utcToZoned(new Date(new Date(p.ends_at).getTime() - 1), run.timezone).date : null,
  scope: p.run_id ? 'run' : 'all', active: p.active && (p.currency ?? run.currency) === run.currency, created_at: iso(p.created_at)!,
  currency: p.kind === 'amount' ? p.currency ?? run.currency : null,
})
const promos = (c: Ctx, runId: string, id?: string) => c.db.query<PromoRow>(sql`
  select id, run_id, code, label, kind, value, max_uses, used, starts_at, ends_at, active, created_at, currency
  from promo_codes where org_id = ${c.orgId} and (run_id = ${runId} or run_id is null) ${id ? sql`and id = ${id}` : sql``} order by active desc, created_at desc, code`)

/** a code or address slug that something else in the same run already uses */
async function refuseTakenCode(c: Ctx, table: 'ticket_types' | 'addons' | 'programmes', runId: string, code: string, selfId: string | null, what: string): Promise<void> {
  const taken = await c.db.one(sql`select 1 as x from ${sql.raw(table)} where org_id = ${c.orgId} and run_id = ${runId} and code = ${code} and id <> ${selfId ?? ''}`)
  if (taken) throw wrong({ code: `another ${what} in this run already uses that code` })
}
/** what comes with a ticket has to be one of the same run's add-ons. Answers their codes, for the activity log. */
async function includedCodes(c: Ctx, runId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return []
  const found = await c.db.query<{ id: string; code: string }>(sql`select id, code from addons where org_id = ${c.orgId} and run_id = ${runId} and id in ${sql.in(ids)} order by sort, code`)
  if (found.length !== ids.length) throw wrong({ includes: 'one of those extras is not sold in this run' })
  return found.map(a => a.code)
}
/** a ticket that draws on a pool the run has not got can never be sold */
function refuseNoPool(run: { day_capacity: number | null; open_capacity: number | null }, t: { access: Access; active: boolean }): void {
  if (!t.active) return
  if (t.access === 'day' && run.day_capacity == null) throw wrong({ access: 'this run has no day tickets yet: set "day tickets a day" in the run\'s details first' })
  if (t.access === 'open' && run.open_capacity == null) throw wrong({ access: 'this run has no open tickets yet: set "open tickets for the whole run" in the run\'s details first' })
}
async function refusePromoClash(c: Ctx, run: { id: string; currency: string }, b: z.infer<typeof zPromo>, self: PromoRow | null): Promise<void> {
  const taken = await c.db.one(sql`select 1 as x from promo_codes where org_id = ${c.orgId} and code = ${b.code} and id <> ${self?.id ?? ''}`)
  if (taken) throw wrong({ code: 'that code is already in use, here or on another run: choose a different one' })
  // one from before there was a second currency stays what it is, an amount off for every run in its own: it can still be changed and switched off
  const already = self?.kind === 'amount' && !self.run_id && self.currency === run.currency
  if (b.kind === 'amount' && b.scope === 'all' && !already) {
    const other = await c.db.one(sql`select 1 as x from runs r join venues v on v.id = r.venue_id where r.org_id = ${c.orgId} and v.currency <> ${run.currency} limit 1`)
    if (other) throw wrong({ scope: 'your runs use more than one currency, so an amount off has to belong to one run: choose "this run", or use a percentage' })
  }
}
const promoTimes = (b: { starts_on: string | null; ends_on: string | null }, timezone: string) => ({
  starts_at: b.starts_on ? zonedToUtc(b.starts_on, '00:00', timezone) : null,
  ends_at: b.ends_on ? zonedToUtc(addDays(b.ends_on, 1), '00:00', timezone) : null,
})

// ---- people and devices ----

const STAFF = sql`select s.id, s.name, s.email, s.role, s.active, s.created_at, s.last_login_at,
  (select count(*)::int from sessions x where x.staff_id = s.id and x.expires_at > now()) as sessions from staff s`
type StaffRow = Omit<AdminStaff, 'created_at' | 'last_login_at' | 'you'> & { created_at: Date; last_login_at: Date | null }
const staffView = (c: Ctx, s: StaffRow): AdminStaff => ({ ...s, created_at: iso(s.created_at)!, last_login_at: iso(s.last_login_at), you: s.id === c.staff?.id })

// the key's hash is never read here: only the last four characters that were kept for recognising it
const DEVICE = sql`select d.id, d.kind, d.name, d.token_hint as key_hint, d.run_id, e.name || ', ' || v.city as run_name, d.active, d.last_seen_at, d.created_at
  from devices d left join runs r on r.id = d.run_id and r.org_id = d.org_id left join exhibitions e on e.id = r.exhibition_id left join venues v on v.id = r.venue_id`
type DeviceRow = Omit<AdminDevice, 'created_at' | 'last_seen_at'> & { created_at: Date; last_seen_at: Date | null }
const deviceView = (d: DeviceRow): AdminDevice => ({ ...d, created_at: iso(d.created_at)!, last_seen_at: iso(d.last_seen_at) })

const EMAIL = sql`m.id, m.to_email, m.subject, m.kind, m.status, m.error, m.order_id, o.number as order_number, m.created_at, m.sent_at, m.send_after`
type EmailRow = Omit<AdminEmailRow, 'created_at' | 'sent_at' | 'send_after'> & { created_at: Date; sent_at: Date | null; send_after: Date | null }
const emailView = <T extends EmailRow>(m: T) => ({ ...m, created_at: iso(m.created_at)!, sent_at: iso(m.sent_at), send_after: iso(m.send_after) })
const zEmailList = z.object({ kind: z.string().max(40).optional(), status: z.enum(['outbox', 'sent', 'failed'], 'choose one').optional(), to: z.string().trim().max(200).optional(), page: zPage })
async function listEmails(c: Ctx, f: z.infer<typeof zEmailList>): Promise<AdminEmailList> {
  const where: Sql[] = [sql`m.org_id = ${c.orgId}`]
  if (f.kind) where.push(sql`m.kind = ${f.kind}`)
  if (f.status) where.push(f.status === 'failed' ? REFUSED : sql`m.status = ${f.status}`)
  if (f.to) where.push(sql`lower(m.to_email) like ${'%' + escLike(f.to.toLowerCase()) + '%'}`)
  const cond = sql.join(where, sql` and `)
  const total = (await c.db.one<{ n: number }>(sql`select count(*)::int as n from emails m where ${cond}`))?.n ?? 0
  const rows = await c.db.query<EmailRow>(sql`select ${EMAIL} from emails m left join orders o on o.id = m.order_id and o.org_id = m.org_id
    where ${cond} order by m.created_at desc, m.id desc limit ${PER_PAGE} offset ${f.page * PER_PAGE}`)
  const kinds = await c.db.query<{ kind: string }>(sql`select distinct kind from emails where org_id = ${c.orgId} order by kind`)
  return { ...paged(rows.map(emailView), f.page, total), kinds: kinds.map(k => k.kind) }
}

async function settings(c: Ctx): Promise<OrgSettings> {
  const org = await c.db.one<{ name: string; settings: { box_office_refunds?: boolean; support_email?: string | null } | null }>(sql`select name, settings from orgs where id = ${c.orgId}`)
  if (!org) throw notFound('that company does not exist')
  return { name: org.name, box_office_refunds: org.settings?.box_office_refunds === true, support_email: org.settings?.support_email || null }
}

const zOrderList = z.object({
  q: z.string().trim().max(120, 'that is too long to search for').optional(), run: zId.optional(),
  status: z.enum(ORDER_STATUSES as [typeof ORDER_STATUSES[number], ...typeof ORDER_STATUSES], 'choose one').optional(),
  channel: z.enum(ORDER_CHANNELS as [typeof ORDER_CHANNELS[number], ...typeof ORDER_CHANNELS], 'choose one').optional(),
  visit_from: zDay.optional(), visit_to: zDay.optional(), bought_from: zDay.optional(), bought_to: zDay.optional(), page: zPage,
})
const zReason = z.string('say why, for the record').trim().min(1, 'say why, for the record').max(300, 'at most 300 characters')
const zTicketIds = z.array(zId, 'choose at least one ticket').min(1, 'choose at least one ticket').max(600, 'that is too many at once')
/** money of a whole order, which can be far more than one price: as much as an order can hold. What was really paid is checked when it is given back. */
const zOrderMoney = z.number('use an amount').int('use an amount').min(0, 'not below zero').max(2_147_483_647, 'that is too much')
/** the three ways to refund. With "expect", the refund only goes through when it gives back exactly that much. */
const refundShape = (reason: z.ZodType<string>) => z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('full'), reason, expect: zOrderMoney.optional() }),
  z.object({ mode: z.literal('tickets'), ticket_ids: zTicketIds, reason, expect: zOrderMoney.optional() }),
  z.object({ mode: z.literal('amount'), amount: zOrderMoney.min(1, 'more than zero'), reason, expect: zOrderMoney.optional() }),
], 'choose what to refund')
/** made by the screen, so that a refund sent twice is one refund: the same as at the box office (routes/staff.ts) */
const zKey = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, 'use 8 to 80 letters and numbers')

export const adminRoutes: Route[] = [
  // ---- overview ----
  route('GET', '/api/admin/today', 'manager', (c): Promise<TodayView> => todayView(c.db, c.orgId, c.now, c.config.practice)),

  // ---- orders ----
  // a search word is often a guest's name or address, so it comes in the body: servers keep the addresses of pages in their logs. GET is for a list without one,
  // and still takes one, because pages that were open during an update ask like that
  route('GET', '/api/admin/orders', 'manager', (c): Promise<AdminOrderList> => listOrders(c.db, c.orgId, query(c, zOrderList), c.now, c.config.practice)),
  route('POST', '/api/admin/orders/find', 'manager', async (c): Promise<AdminOrderList> => listOrders(c.db, c.orgId, await c.body(zOrderList), c.now, c.config.practice)),
  route('GET', '/api/admin/orders/:id', 'manager', (c): Promise<AdminOrder> => orderDetail(c.db, c.orgId, c.params.id, c.now, c.config.practice)),

  route('POST', '/api/admin/orders/:id/resend', 'manager', async (c): Promise<AdminOrder> => {
    const { email } = await c.body(z.object({ email: zMail.optional() }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    await c.db.tx(async tx => {
      await resendConfirmation(tx, order, acting(c), email)
      await audit(tx, actorOf(c), 'order.resent', 'order', order.id, { number: order.number, address_corrected: !!email && email !== (order.buyer_email ?? '').toLowerCase() })
    })
    await flushEmails(c.db, c.config)
    return orderDetail(c.db, c.orgId, order.id, c.now, c.config.practice)
  }),

  route('GET', '/api/admin/orders/:id/move-options', 'manager', async (c): Promise<MoveOptions> => {
    const { date } = query(c, z.object({ date: zDay }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    if (!order.access) throw conflict('cannot_move', 'this order has no date to move')
    const run = await runById(c.db, c.orgId, order.run_id)
    const live = await c.db.one<{ n: number }>(sql`select coalesce(sum(admits), 0)::int as n from tickets where org_id = ${c.orgId} and order_id = ${order.id} and status = 'valid'`)
    return { day: await dayView(c.db, run, date, c.now, true), places_needed: live?.n ?? 0, access: order.access }
  }),
  route('POST', '/api/admin/orders/:id/move', 'manager', async (c): Promise<AdminOrder> => {
    const to = await c.body(z.object({ date: zDay, time: zTime.optional() }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    await moveOrder(c.db, order.id, to, { ...acting(c), byStaff: true })
    await flushEmails(c.db, c.config)
    return orderDetail(c.db, c.orgId, order.id, c.now, c.config.practice)
  }),

  route('POST', '/api/admin/orders/:id/refund-preview', 'manager', async (c): Promise<RefundPreview> => {
    const { expect: _expect, ...input } = await c.body(refundShape(z.string().max(300).default('')))
    return previewRefund(c.db, c.orgId, c.params.id, input as RefundInput, acting(c))
  }),
  route('POST', '/api/admin/orders/:id/refund', 'manager', async (c): Promise<{ refund: RefundPreview; order: AdminOrder }> => {
    const { expect, key, ...input } = await c.body(refundShape(zReason).and(z.object({ key: zKey.optional() })))
    const done = await refund(c.db, c.orgId, c.params.id, input as RefundInput, { ...acting(c), key }, expect)
    await flushEmails(c.db, c.config)
    return { refund: done, order: await orderDetail(c.db, c.orgId, c.params.id, c.now, c.config.practice) }
  }),

  route('POST', '/api/admin/orders/:id/notes', 'manager', async (c): Promise<AdminOrder> => {
    const { note } = await c.body(z.object({ note: zNeeded(1000) }))
    const order = await orderById(c.db, c.orgId, c.params.id)
    await c.db.tx(async tx => {
      await addOrderNote(tx, c.orgId, order.id, note, c.staff!.name, c.now)
      await audit(tx, actorOf(c), 'order.note_added', 'order', order.id, { number: order.number })   // (what it says stands on the order, as at the box office: routes/staff.ts)
    })
    return orderDetail(c.db, c.orgId, order.id, c.now, c.config.practice)
  }),

  // ---- exhibitions ----
  route('GET', '/api/admin/exhibitions', 'manager', async (c): Promise<AdminExhibition[]> =>
    (await c.db.query<ExhibitionRow>(sql`${EXHIBITION} where e.org_id = ${c.orgId} order by e.active desc, e.name, e.id`)).map(exhibitionView)),
  route('GET', '/api/admin/exhibitions/:id', 'manager', c => exhibition(c, c.params.id)),
  route('POST', '/api/admin/exhibitions', 'manager', async (c): Promise<AdminExhibition> => {
    const b = await c.body(zExhibition)
    await freeAddress(c, b.slug)
    const id = newId('exh')
    await c.db.tx(async tx => {
      await tx.run(sql`insert into exhibitions (id, org_id, slug, name, short, content, art, tint, duration_minutes, voucher, active, sort)
        values (${id}, ${c.orgId}, ${b.slug}, ${b.name}, ${b.short}, ${sql.json(b.content)}, ${sql.json(b.art)}, ${b.tint}, ${b.duration_minutes}, ${sql.json(b.voucher)}, ${b.active},
          (select coalesce(max(sort), -1) + 1 from exhibitions where org_id = ${c.orgId}))`)
      await audit(tx, actorOf(c), 'exhibition.created', 'exhibition', id, { name: b.name, slug: b.slug })
    })
    return exhibition(c, id)
  }),
  route('PUT', '/api/admin/exhibitions/:id', 'manager', async (c): Promise<AdminExhibition> => {
    const b = await c.body(zExhibition)
    const before = await exhibition(c, c.params.id)
    if (b.slug !== before.slug) await freeAddress(c, b.slug)
    if (before.active && !b.active) await refuseOffWhileShown(c, before.id)
    await c.db.tx(async tx => {
      await tx.run(sql`update exhibitions set slug = ${b.slug}, name = ${b.name}, short = ${b.short}, content = ${sql.json(b.content)}, art = ${sql.json(b.art)}, tint = ${b.tint},
        duration_minutes = ${b.duration_minutes}, voucher = ${sql.json(b.voucher)}, active = ${b.active} where org_id = ${c.orgId} and id = ${before.id}`)
      await audit(tx, actorOf(c), 'exhibition.updated', 'exhibition', before.id, { name: b.name, ...changes(before as unknown as Record<string, unknown>, b) })
    })
    return exhibition(c, before.id)
  }),
  route('PATCH', '/api/admin/exhibitions/:id', 'manager', async (c): Promise<AdminExhibition> => {
    const { active } = await c.body(z.object({ active: zYesNo }))
    const before = await exhibition(c, c.params.id)
    if (before.active && !active) await refuseOffWhileShown(c, before.id)
    await c.db.tx(async tx => {
      await tx.run(sql`update exhibitions set active = ${active} where org_id = ${c.orgId} and id = ${before.id}`)
      await audit(tx, actorOf(c), active ? 'exhibition.switched_on' : 'exhibition.switched_off', 'exhibition', before.id, { name: before.name })
    })
    return exhibition(c, before.id)
  }),

  // ---- venues ----
  route('GET', '/api/admin/venues', 'manager', async (c): Promise<AdminVenue[]> =>
    (await c.db.query<VenueRow>(sql`${VENUE} where v.org_id = ${c.orgId} order by v.name, v.city, v.id`)).map(venueView)),
  route('GET', '/api/admin/venues/:id', 'manager', c => venue(c, c.params.id)),
  route('POST', '/api/admin/venues', 'manager', async (c): Promise<AdminVenue> => {
    const b = await c.body(zVenue)
    const id = newId('ven')
    await c.db.tx(async tx => {
      await tx.run(sql`insert into venues (id, org_id, name, city, region, country, address, timezone, currency, locale, tax)
        values (${id}, ${c.orgId}, ${b.name}, ${b.city}, ${b.region}, ${b.country}, ${b.address}, ${b.timezone}, ${b.currency}, ${b.locale}, ${sql.json(b.tax)})`)
      await audit(tx, actorOf(c), 'venue.created', 'venue', id, { name: b.name, city: b.city, currency: b.currency, timezone: b.timezone })
    })
    return venue(c, id)
  }),
  route('PUT', '/api/admin/venues/:id', 'manager', async (c): Promise<AdminVenue> => {
    const b = await c.body(zVenue)
    const before = await venue(c, c.params.id)
    if (before.currency !== b.currency && before.has_orders) throw wrong({ currency: `orders have already been taken here in ${before.currency}, so the currency can no longer change. add a new venue instead` })
    await c.db.tx(async tx => {
      await tx.run(sql`update venues set name = ${b.name}, city = ${b.city}, region = ${b.region}, country = ${b.country}, address = ${b.address}, timezone = ${b.timezone}, currency = ${b.currency},
        locale = ${b.locale}, tax = ${sql.json(b.tax)} where org_id = ${c.orgId} and id = ${before.id}`)
      await audit(tx, actorOf(c), 'venue.updated', 'venue', before.id, { name: b.name, ...changes(before as unknown as Record<string, unknown>, b) })
    })
    return venue(c, before.id)
  }),

  // ---- runs ----
  route('GET', '/api/admin/runs', 'manager', (c): Promise<AdminRunRow[]> => listRuns(c.db, c.orgId, c.now, c.config.practice)),
  route('GET', '/api/admin/runs/:id', 'manager', (c): Promise<AdminRun> => getRun(c.db, c.orgId, c.params.id, c.now, c.config.practice)),
  route('POST', '/api/admin/runs', 'manager', async (c): Promise<AdminRun> => {
    const b = checkSchedule(await c.body(zRun))
    const { id } = await c.db.tx(async tx => {
      const made = await saveRun(tx, c.orgId, null, b)
      await audit(tx, actorOf(c), 'run.created', 'run', made.id, { slug: b.slug, status: b.status, starts_on: b.starts_on, ends_on: b.ends_on })
      return made
    })
    return getRun(c.db, c.orgId, id, c.now, c.config.practice)
  }),
  route('PUT', '/api/admin/runs/:id', 'manager', async (c): Promise<AdminRun> => {
    const b = checkSchedule(await c.body(zRun))
    await c.db.tx(async tx => {
      const { id, before } = await saveRun(tx, c.orgId, c.params.id, b)
      await audit(tx, actorOf(c), 'run.updated', 'run', id, { slug: b.slug, ...changes(before as unknown as Record<string, unknown>, b) })
    })
    return getRun(c.db, c.orgId, c.params.id, c.now, c.config.practice)
  }),
  route('POST', '/api/admin/runs/:id/impact', 'manager', async (c): Promise<RunImpact> => {
    const b = checkSchedule(await c.body(zSchedule))
    const run = await runById(c.db, c.orgId, c.params.id)
    return runImpact(c.db, c.orgId, run.id, run.timezone, b, c.now, c.config.practice)
  }),

  // ticket types
  route('GET', '/api/admin/runs/:id/ticket-types', 'manager', async (c): Promise<AdminTicketType[]> => ticketTypes(c, (await runById(c.db, c.orgId, c.params.id)).id)),
  route('POST', '/api/admin/runs/:id/ticket-types', 'manager', async (c): Promise<AdminTicketType> => {
    const b = await c.body(zTicketType)
    const run = await runById(c.db, c.orgId, c.params.id)
    await refuseTakenCode(c, 'ticket_types', run.id, b.code, null, 'ticket type')
    refuseNoPool(run, b)
    const includes = b.includes ?? []
    const extras = await includedCodes(c, run.id, includes)
    const id = newId('typ')
    await c.db.tx(async tx => {
      await tx.run(sql`insert into ticket_types (id, org_id, run_id, code, name, description, access, price, weekend_price, peak_price, admits, online, active, includes, sort)
        values (${id}, ${c.orgId}, ${run.id}, ${b.code}, ${sql.json(b.name)}, ${sql.json(b.description)}, ${b.access}, ${b.price}, ${b.weekend_price}, ${b.peak_price}, ${b.admits}, ${b.online}, ${b.active}, ${sql.json(includes)},
          (select coalesce(max(sort), -1) + 1 from ticket_types where run_id = ${run.id}))`)
      await audit(tx, actorOf(c), 'ticket_type.created', 'ticket_type', id, { run: run.slug, code: b.code, access: b.access, price: b.price, ...(extras.length ? { includes: extras } : {}) })
    })
    return (await ticketTypes(c, run.id, id))[0]
  }),
  route('PUT', '/api/admin/runs/:id/ticket-types/:item', 'manager', async (c): Promise<AdminTicketType> => {
    const b = await c.body(zTicketType)
    const run = await runById(c.db, c.orgId, c.params.id)
    const before = (await ticketTypes(c, run.id, c.params.item))[0]
    if (!before) throw notFound('that ticket type does not exist')
    await refuseTakenCode(c, 'ticket_types', run.id, b.code, before.id, 'ticket type')
    refuseNoPool(run, b)
    const includes = b.includes ?? before.includes
    const [had, has] = [await includedCodes(c, run.id, before.includes), await includedCodes(c, run.id, includes)]
    await c.db.tx(async tx => {
      await tx.run(sql`update ticket_types set code = ${b.code}, name = ${sql.json(b.name)}, description = ${sql.json(b.description)}, access = ${b.access}, price = ${b.price}, weekend_price = ${b.weekend_price},
        peak_price = ${b.peak_price}, admits = ${b.admits}, online = ${b.online}, active = ${b.active}, includes = ${sql.json(includes)} where org_id = ${c.orgId} and run_id = ${run.id} and id = ${before.id}`)
      await audit(tx, actorOf(c), 'ticket_type.updated', 'ticket_type', before.id, { run: run.slug, code: b.code, ...changes({ ...before, includes: had }, { ...b, includes: has }) })
    })
    return (await ticketTypes(c, run.id, before.id))[0]
  }),

  // add-ons
  route('GET', '/api/admin/runs/:id/addons', 'manager', async (c): Promise<AdminAddon[]> => addons(c, (await runById(c.db, c.orgId, c.params.id)).id)),
  route('POST', '/api/admin/runs/:id/addons', 'manager', async (c): Promise<AdminAddon> => {
    const b = await c.body(zAddon)
    const run = await runById(c.db, c.orgId, c.params.id)
    await refuseTakenCode(c, 'addons', run.id, b.code, null, 'add-on')
    const photo = b.kind === 'photo_package' ? b.photo : null
    const id = newId('add')
    await c.db.tx(async tx => {
      await tx.run(sql`insert into addons (id, org_id, run_id, code, kind, name, description, price, photo, active, sort)
        values (${id}, ${c.orgId}, ${run.id}, ${b.code}, ${b.kind}, ${sql.json(b.name)}, ${sql.json(b.description)}, ${b.price}, ${sql.json(photo)}, ${b.active},
          (select coalesce(max(sort), -1) + 1 from addons where run_id = ${run.id}))`)
      await audit(tx, actorOf(c), 'addon.created', 'addon', id, { run: run.slug, code: b.code, kind: b.kind, price: b.price })
    })
    return (await addons(c, run.id, id))[0]
  }),
  route('PUT', '/api/admin/runs/:id/addons/:item', 'manager', async (c): Promise<AdminAddon> => {
    const b = await c.body(zAddon)
    const run = await runById(c.db, c.orgId, c.params.id)
    const before = (await addons(c, run.id, c.params.item))[0]
    if (!before) throw notFound('that add-on does not exist')
    await refuseTakenCode(c, 'addons', run.id, b.code, before.id, 'add-on')
    const next = { ...b, photo: b.kind === 'photo_package' ? b.photo : null }
    await c.db.tx(async tx => {
      await tx.run(sql`update addons set code = ${next.code}, kind = ${next.kind}, name = ${sql.json(next.name)}, description = ${sql.json(next.description)}, price = ${next.price}, photo = ${sql.json(next.photo)},
        active = ${next.active} where org_id = ${c.orgId} and run_id = ${run.id} and id = ${before.id}`)
      await audit(tx, actorOf(c), 'addon.updated', 'addon', before.id, { run: run.slug, code: next.code, ...changes(before as unknown as Record<string, unknown>, next) })
    })
    return (await addons(c, run.id, before.id))[0]
  }),

  // school and group programmes
  route('GET', '/api/admin/runs/:id/programmes', 'manager', async (c): Promise<AdminProgramme[]> => programmes(c, (await runById(c.db, c.orgId, c.params.id)).id)),
  route('POST', '/api/admin/runs/:id/programmes', 'manager', async (c): Promise<AdminProgramme> => {
    const b = await c.body(zProgramme)
    const run = await runById(c.db, c.orgId, c.params.id)
    await refuseTakenCode(c, 'programmes', run.id, b.code, null, 'programme')
    const id = newId('prg')
    await c.db.tx(async tx => {
      await tx.run(sql`insert into programmes (id, org_id, run_id, code, kind, name, description, price_per_head, min_size, active)
        values (${id}, ${c.orgId}, ${run.id}, ${b.code}, ${b.kind}, ${sql.json(b.name)}, ${sql.json(b.description)}, ${b.price_per_head}, ${b.min_size}, ${b.active})`)
      await audit(tx, actorOf(c), 'programme.created', 'programme', id, { run: run.slug, code: b.code, kind: b.kind, price_per_head: b.price_per_head })
    })
    return (await programmes(c, run.id, id))[0]
  }),
  route('PUT', '/api/admin/runs/:id/programmes/:item', 'manager', async (c): Promise<AdminProgramme> => {
    const b = await c.body(zProgramme)
    const run = await runById(c.db, c.orgId, c.params.id)
    const before = (await programmes(c, run.id, c.params.item))[0]
    if (!before) throw notFound('that programme does not exist')
    await refuseTakenCode(c, 'programmes', run.id, b.code, before.id, 'programme')
    await c.db.tx(async tx => {
      await tx.run(sql`update programmes set code = ${b.code}, kind = ${b.kind}, name = ${sql.json(b.name)}, description = ${sql.json(b.description)}, price_per_head = ${b.price_per_head}, min_size = ${b.min_size},
        active = ${b.active} where org_id = ${c.orgId} and run_id = ${run.id} and id = ${before.id}`)
      await audit(tx, actorOf(c), 'programme.updated', 'programme', before.id, { run: run.slug, code: b.code, ...changes(before as unknown as Record<string, unknown>, b) })
    })
    return (await programmes(c, run.id, before.id))[0]
  }),

  // promo codes: for this run, or for every run
  route('GET', '/api/admin/runs/:id/promos', 'manager', async (c): Promise<AdminPromo[]> => {
    const run = await runById(c.db, c.orgId, c.params.id)
    return (await promos(c, run.id)).map(p => promoView(p, run))
  }),
  route('POST', '/api/admin/runs/:id/promos', 'manager', async (c): Promise<AdminPromo> => {
    const b = await c.body(zPromo)
    const run = await runById(c.db, c.orgId, c.params.id)
    await refusePromoClash(c, run, b, null)
    const id = newId('prm')
    const { starts_at, ends_at } = promoTimes(b, run.timezone)
    await c.db.tx(async tx => {
      await tx.run(sql`insert into promo_codes (id, org_id, run_id, code, label, kind, value, currency, max_uses, starts_at, ends_at, active)
        values (${id}, ${c.orgId}, ${b.scope === 'run' ? run.id : null}, ${b.code}, ${sql.json(b.label)}, ${b.kind}, ${b.value}, ${b.kind === 'amount' ? run.currency : null}, ${b.max_uses}, ${starts_at}, ${ends_at}, ${b.active})`)
      await audit(tx, actorOf(c), 'promo.created', 'promo_code', id, { code: b.code, kind: b.kind, value: b.value, ...(b.kind === 'amount' ? { currency: run.currency } : {}), scope: b.scope, run: b.scope === 'run' ? run.slug : null })
    })
    return promoView((await promos(c, run.id, id))[0], run)
  }),
  route('PUT', '/api/admin/runs/:id/promos/:item', 'manager', async (c): Promise<AdminPromo> => {
    const b = await c.body(zPromo)
    const run = await runById(c.db, c.orgId, c.params.id)
    const row = (await promos(c, run.id, c.params.item))[0]
    if (!row) throw notFound('that promo code does not exist')
    const before = promoView(row, run)
    await refusePromoClash(c, run, b, row)
    const { starts_at, ends_at } = promoTimes(b, run.timezone)
    await c.db.tx(async tx => {
      await tx.run(sql`update promo_codes set run_id = ${b.scope === 'run' ? run.id : null}, code = ${b.code}, label = ${sql.json(b.label)}, kind = ${b.kind}, value = ${b.value},
        currency = ${b.kind === 'amount' ? run.currency : null}, max_uses = ${b.max_uses}, starts_at = ${starts_at}, ends_at = ${ends_at}, active = ${b.active}
        where org_id = ${c.orgId} and id = ${before.id}`)
      const changed = changes(before as unknown as Record<string, unknown>, b), amount = b.kind === 'amount' || before.kind === 'amount'
      // a number alone does not say whether it is a percentage or money
      await audit(tx, actorOf(c), 'promo.updated', 'promo_code', before.id, { code: b.code, ...(changed.value ? { kind: b.kind, ...(amount ? { currency: run.currency } : {}) } : {}), ...changed })
    })
    return promoView((await promos(c, run.id, before.id))[0], run)
  }),

  // the order ticket types and add-ons are shown in
  route('POST', '/api/admin/runs/:id/sort', 'manager', async c => {
    const b = await c.body(z.object({ what: z.enum(['ticket_types', 'addons'], 'choose one'), ids: z.array(zId, 'use a list').min(1, 'nothing to put in order').max(200, 'that is too many') }))
    const run = await runById(c.db, c.orgId, c.params.id)
    const table = sql.raw(b.what === 'ticket_types' ? 'ticket_types' : 'addons')   // one of two fixed names, never input
    await c.db.tx(async tx => {
      const have = await tx.query<{ id: string }>(sql`select id from ${table} where org_id = ${c.orgId} and run_id = ${run.id}`)
      if (have.length !== b.ids.length || new Set(b.ids).size !== b.ids.length || b.ids.some(id => !have.some(h => h.id === id))) throw conflict('changed', 'that list changed while you were looking at it: load it again')
      for (const [i, id] of b.ids.entries()) await tx.run(sql`update ${table} set sort = ${i} where org_id = ${c.orgId} and run_id = ${run.id} and id = ${id}`)
      await audit(tx, actorOf(c), `${b.what === 'ticket_types' ? 'ticket_type' : 'addon'}.reordered`, 'run', run.id, { run: run.slug })
    })
    return { ok: true }
  }),

  // capacity and closures
  route('GET', '/api/admin/runs/:id/capacity', 'manager', async (c): Promise<CapacityDay> => {
    const { date } = query(c, z.object({ date: zDay }))
    return capacityDay(c.db, await runById(c.db, c.orgId, c.params.id), date, c.now, c.config.practice)
  }),
  route('POST', '/api/admin/runs/:id/capacity', 'manager', async (c): Promise<CapacityDay> => {
    const b = await c.body(z.object({ date: zDay, kind: z.enum(['slot', 'day'], 'choose one'), time: zTime.optional(), closed: zYesNo.optional(), capacity: zInt(0, 1_000_000).nullable().optional() }))
    if (b.kind === 'slot' && !b.time) throw wrong({ time: 'say which entry time' })
    const run = await runById(c.db, c.orgId, c.params.id)
    await c.db.tx(async tx => {
      await lockRun(tx, { id: run.id, org_id: c.orgId })   // first of all: fever's number for this time is read next, and has to be the last one that was saved
      const { booked, hall } = await setCapacity(tx, run, b)
      const what = { run: run.slug, date: b.date, ...(b.kind === 'slot' ? { time: b.time } : { day_tickets: true }), booked }
      if (b.closed !== undefined) await audit(tx, actorOf(c), b.closed ? 'capacity.closed' : 'capacity.reopened', 'run', run.id, what)
      if (b.capacity !== undefined && (b.capacity ?? hallOf(run, b.kind)) !== hall) await audit(tx, actorOf(c), 'capacity.changed', 'run', run.id, { ...what, capacity: b.capacity ?? 'back to the run\'s own' })
    })
    return capacityDay(c.db, run, b.date, c.now, c.config.practice)
  }),
  route('POST', '/api/admin/runs/:id/capacity/day', 'manager', async (c): Promise<CapacityDay> => {
    const b = await c.body(z.object({ date: zDay, closed: zYesNo }))
    const run = await runById(c.db, c.orgId, c.params.id)
    await c.db.tx(async tx => {
      const { booked, times } = await setDayClosed(tx, run, b.date, b.closed)
      await audit(tx, actorOf(c), b.closed ? 'capacity.day_closed' : 'capacity.day_reopened', 'run', run.id, { run: run.slug, date: b.date, entry_times: times, booked })
    })
    return capacityDay(c.db, run, b.date, c.now, c.config.practice)
  }),

  // ---- settings ----
  route('GET', '/api/admin/settings', 'manager', c => settings(c)),
  route('PUT', '/api/admin/settings', 'owner', async (c): Promise<OrgSettings> => {
    const b = await c.body(z.object({ name: zNeeded(120), box_office_refunds: zYesNo, support_email: z.union([zMail, z.literal('')], 'that does not look like an email address').nullable().transform(v => v || null) }))
    const before = await settings(c)
    await c.db.tx(async tx => {
      await tx.run(sql`update orgs set name = ${b.name}, settings = settings || ${sql.json({ box_office_refunds: b.box_office_refunds, support_email: b.support_email })} where id = ${c.orgId}`)
      await audit(tx, actorOf(c), 'settings.updated', 'org', c.orgId, changes(before as unknown as Record<string, unknown>, b))
    })
    return settings(c)
  }),

  // ---- staff: owners only ----
  route('GET', '/api/admin/staff', 'owner', async (c): Promise<AdminStaff[]> =>
    (await c.db.query<StaffRow>(sql`${STAFF} where s.org_id = ${c.orgId} order by s.active desc, s.name, s.id`)).map(s => staffView(c, s))),
  route('POST', '/api/admin/staff', 'owner', async (c): Promise<AdminStaff> => {
    const b = await c.body(z.object({ name: zPerson, email: zMail, role: zRole, password: zPassword }))
    checkPassword(b.password)
    if (await c.db.one(sql`select 1 as x from staff where email = ${b.email}`)) throw wrong({ email: 'someone already signs in with that email address' })
    const id = await c.db.tx(async tx => {
      const made = await createStaff(tx, c.orgId, b)
      await audit(tx, actorOf(c), 'staff.created', 'staff', made, { name: b.name, email: b.email, role: b.role })
      return made
    })
    return staffView(c, (await c.db.one<StaffRow>(sql`${STAFF} where s.org_id = ${c.orgId} and s.id = ${id}`))!)
  }),
  route('PATCH', '/api/admin/staff/:id', 'owner', async (c): Promise<AdminStaff> => {
    const b = await c.body(z.object({ name: zPerson.optional(), role: zRole.optional(), active: zYesNo.optional() }))
    await c.db.tx(async tx => {
      // every account of the company is held while one changes, so two owners cannot remove each other at the same moment
      const all = await tx.query<{ id: string; name: string; role: Role; active: boolean }>(sql`select id, name, role, active from staff where org_id = ${c.orgId} order by id for update`)
      const was = all.find(s => s.id === c.params.id)
      if (!was) throw notFound('that person does not exist')
      const next = { name: b.name ?? was.name, role: b.role ?? was.role, active: b.active ?? was.active }
      const stopsBeingOwner = was.role === 'owner' && was.active && !(next.role === 'owner' && next.active)
      if (stopsBeingOwner && !all.some(s => s.id !== was.id && s.role === 'owner' && s.active)) throw conflict('last_owner', 'this is the only owner. make someone else an owner first')
      if (was.id === c.staff!.id && (!next.active || ROLE_LEVEL[next.role] < ROLE_LEVEL[was.role])) throw conflict('yourself', 'you cannot switch off or downgrade your own account: ask another owner')
      await tx.run(sql`update staff set name = ${next.name}, role = ${next.role}, active = ${next.active} where org_id = ${c.orgId} and id = ${was.id}`)
      // switched off: signed out everywhere, at once
      if (was.active && !next.active) await tx.run(sql`delete from sessions where staff_id = ${was.id}`)
      const what = was.active !== next.active ? (next.active ? 'staff.switched_on' : 'staff.switched_off') : was.role !== next.role ? 'staff.role_changed' : 'staff.updated'
      await audit(tx, actorOf(c), what, 'staff', was.id, { name: next.name, ...changes(was, next) })
    })
    return staffView(c, (await c.db.one<StaffRow>(sql`${STAFF} where s.org_id = ${c.orgId} and s.id = ${c.params.id}`))!)
  }),
  route('POST', '/api/admin/staff/:id/password', 'owner', async c => {
    const { password } = await c.body(z.object({ password: zPassword }))
    checkPassword(password)
    const person = await c.db.one<{ id: string; name: string }>(sql`select id, name from staff where org_id = ${c.orgId} and id = ${c.params.id}`)
    if (!person) throw notFound('that person does not exist')
    const hash = await hashPassword(password)
    const own = person.id === c.staff!.id
    await c.db.tx(async tx => {
      await tx.run(sql`update staff set password_hash = ${hash} where org_id = ${c.orgId} and id = ${person.id}`)
      // signed out everywhere. Changing your own password keeps the device you are on signed in, and nothing else.
      const here = own ? sha256(parseCookies(c.req.headers.get('cookie'))[SESSION_COOKIE] ?? '') : ''
      await tx.run(sql`delete from sessions where staff_id = ${person.id} and token_hash <> ${here}`)
      await audit(tx, actorOf(c), 'staff.password_set', 'staff', person.id, { name: person.name })
    })
    return { ok: true, signed_out: own ? 'other_devices' : 'everywhere' }
  }),

  // ---- devices ----
  route('GET', '/api/admin/devices', 'manager', async (c): Promise<AdminDevice[]> =>
    (await c.db.query<DeviceRow>(sql`${DEVICE} where d.org_id = ${c.orgId} order by d.active desc, d.created_at desc, d.id`)).map(deviceView)),
  route('POST', '/api/admin/devices', 'manager', async (c): Promise<NewDeviceKey> => {
    const { name } = await c.body(z.object({ name: zNeeded(60) }))
    const made = await c.db.tx(async tx => {
      const d = await createDevice(tx, c.orgId, { kind: 'booth', name })
      await audit(tx, actorOf(c), 'device.created', 'device', d.id, { name, kind: 'booth' })
      return d
    })
    // the one and only time the key leaves the server; only its hash is kept
    return { device: deviceView((await c.db.one<DeviceRow>(sql`${DEVICE} where d.org_id = ${c.orgId} and d.id = ${made.id}`))!), key: made.token }
  }),
  route('PATCH', '/api/admin/devices/:id', 'manager', async (c): Promise<AdminDevice> => {
    const { active } = await c.body(z.object({ active: zYesNo }))
    const was = await c.db.one<DeviceRow>(sql`${DEVICE} where d.org_id = ${c.orgId} and d.id = ${c.params.id}`)
    if (!was) throw notFound('that device does not exist')
    await c.db.tx(async tx => {
      await tx.run(sql`update devices set active = ${active} where org_id = ${c.orgId} and id = ${was.id}`)
      if (was.active !== active) await audit(tx, actorOf(c), active ? 'device.switched_on' : 'device.switched_off', 'device', was.id, { name: was.name, kind: was.kind })
    })
    return deviceView((await c.db.one<DeviceRow>(sql`${DEVICE} where d.org_id = ${c.orgId} and d.id = ${was.id}`))!)
  }),

  // ---- emails ----
  route('GET', '/api/admin/emails', 'manager', (c): Promise<AdminEmailList> => listEmails(c, query(c, zEmailList))),
  route('POST', '/api/admin/emails/find', 'manager', async (c): Promise<AdminEmailList> => listEmails(c, await c.body(zEmailList))),   // (by somebody's address, as with orders)
  route('GET', '/api/admin/emails/:id', 'manager', async (c): Promise<AdminEmail> => {
    const m = await c.db.one<EmailRow & { html: string; body_text: string }>(sql`select ${EMAIL}, m.html, m.body_text from emails m left join orders o on o.id = m.order_id and o.org_id = m.org_id
      where m.org_id = ${c.orgId} and m.id = ${c.params.id}`)
    if (!m) throw notFound('that email does not exist')
    return emailView(m)
  }),
  route('POST', '/api/admin/emails/:id/requeue', 'manager', async (c): Promise<AdminEmailRow> => {
    const m = await c.db.one<{ id: string; to_email: string; subject: string; html: string; body_text: string; kind: string; order_id: string | null; gift: boolean }>(
      sql`select m.id, m.to_email, m.subject, m.html, m.body_text, m.kind, m.order_id, m.kind = 'voucher' and m.to_email is distinct from o.buyer_email as gift
        from emails m left join orders o on o.id = m.order_id and o.org_id = m.org_id where m.org_id = ${c.orgId} and m.id = ${c.params.id}`)
    if (!m) throw notFound('that email does not exist')
    const id = await c.db.tx(async tx => {
      // one that is still being tried goes out now instead of later: a copy beside it would reach the guest as a second email
      const waiting = await onlyOnce(tx, c.orgId, m) || await tx.one(sql`update emails set send_after = to_timestamp(0), attempts = 0 where org_id = ${c.orgId} and id = ${m.id} and status = 'outbox' and send_after is not null returning id`)
      // of any other a fresh copy goes to the front of the queue; the first one stays as it was, as a record
      const goes = waiting ? m.id : await queueEmail(tx, c.orgId, { to: m.to_email, subject: m.subject, html: m.html, text: m.body_text, kind: m.kind, order_id: m.order_id, keep: m.gift && c.config.practice })
      await audit(tx, actorOf(c), 'email.queued_again', 'email', goes, { ...(waiting ? {} : { copy_of: m.id }), kind: m.kind, subject: m.subject })
      return goes
    })
    await flushEmails(c.db, c.config)
    return emailView((await c.db.one<EmailRow>(sql`select ${EMAIL} from emails m left join orders o on o.id = m.order_id and o.org_id = m.org_id where m.org_id = ${c.orgId} and m.id = ${id}`))!)
  }),

  // ---- activity ----
  route('GET', '/api/admin/activity', 'manager', async (c): Promise<ActivityList> => {
    const f = query(c, z.object({ who: z.string().max(200).optional(), what: z.string().max(80).optional(), from: zDay.optional(), to: zDay.optional(), tz: z.string().max(60).optional(), page: zPage }))
    // the days asked for are days on the asker's own clock
    const tz = (f.tz && timeZoneOf(f.tz)) || 'UTC'
    const where: Sql[] = [sql`a.org_id = ${c.orgId}`]
    if (f.who) where.push(sql`a.actor = ${f.who}`)
    if (f.what) where.push(f.what.endsWith('.') ? sql`a.action like ${escLike(f.what) + '%'}` : sql`a.action = ${f.what}`)
    if (f.from) where.push(sql`a.at >= ${zonedToUtc(f.from, '00:00', tz)}`)
    if (f.to) where.push(sql`a.at < ${zonedToUtc(addDays(f.to, 1), '00:00', tz)}`)
    const cond = sql.join(where, sql` and `)
    const total = (await c.db.one<{ n: number }>(sql`select count(*)::int as n from audit_log a where ${cond}`))?.n ?? 0
    // the currency of an entry's amounts: the order's own, or that of the venue of the run whose prices it is about. And the name of that run, or of another the entry knows by its address (each join finds one row at most)
    const rows = await c.db.query<Parameters<typeof activityRow>[0]>(sql`select a.id, a.at, a.actor, a.staff_id, a.action, a.entity, a.entity_id, a.detail,
        coalesce(o.currency, case when a.entity in ('run', 'ticket_type', 'addon', 'programme', 'promo_code') then v.currency end) as currency, e.short || ', ' || v.city as run
      from audit_log a
      left join orders o on a.entity = 'order' and o.id = a.entity_id and o.org_id = a.org_id
      left join runs r on r.org_id = a.org_id and ((a.entity = 'run' and r.id = a.entity_id) or (a.entity is distinct from 'run' and r.slug = a.detail->>'run'))
      left join venues v on v.id = r.venue_id and v.org_id = a.org_id
      left join exhibitions e on e.id = r.exhibition_id and e.org_id = a.org_id
      where ${cond} order by a.at desc, a.ctid desc limit ${PER_PAGE} offset ${f.page * PER_PAGE}`)   // rows are only ever added, so among entries of one moment the later one is the one written later
    const [actors, actions] = await Promise.all([
      c.db.query<{ actor: string }>(sql`select distinct actor from audit_log where org_id = ${c.orgId} order by actor limit 300`),
      c.db.query<{ action: string }>(sql`select distinct action from audit_log where org_id = ${c.orgId} order by action limit 300`),
    ])
    return { ...paged(rows.map(activityRow), f.page, total), actors: actors.map(a => a.actor), actions: actions.map(a => a.action) }
  }),
]
