import type { ShowsReport } from '../../shared/all-shows'
import type { DayView } from '../../shared/api'
import { SELLERS, type CompanyPage, type CompanySettings } from '../../shared/api-marketing'
import {
  GROUP_STATUSES,
  type GroupStatus, type ImportDone, type ImportOutcome, type OpsCurrency, type OpsGroup, type OpsGroupList, type OpsImport, type OpsImportRow, type OpsPartner, type OpsRun,
  type OpsVoucher, type OpsVoucherList, type OpsVoucherRow, type OpsVoucherTx,
} from '../../shared/api-ops'
import { formatMoney } from '../../shared/money'
import { sql, type Sql } from '../db/index'
import { seedExampleMarketing } from '../db/seed/marketing'
import { seedExampleSales } from '../db/seed/sales'
import { actorOf, audit } from '../domain/audit'
import { allRuns, dayView, runById, runState } from '../domain/catalog'
import { flushEmails, queueEmail, voucherGift } from '../domain/emails'
import { closeGroup, confirmGroup, getGroup, listGroups, quoteGroup } from '../domain/groups'
import { companyFacts, guestCompany } from '../domain/marketing'
import { checkImport, createPartner, getImport, getPartner, listImports, listPartners, runImport, undoImport, updatePartner } from '../domain/partners'
import {
  attendanceReport, channelsReport, CSV_REPORTS, currenciesOf, itemsReport, partnersReport, paymentsReport, promosReport, reportCsv, salesReport, vouchersReport,
  type CsvReport, type Scope,
} from '../domain/reports'
import { showsCsv, showsReport } from '../domain/shows-report'
import { bad, conflict, csvAnswer, notFound, ROLE_LEVEL, route, z, zDate, zEmail, zId, zLocale, zName, zTime, type Ctx, type Route } from '../lib/http'
import { newId, newVoucherCode, tidyCode } from '../lib/ids'
import { addDays, daysBetween, isDate, todayIn } from '../lib/tz'
import { acting } from './public'

// The back office's reports, gift vouchers, group and school bookings, partner sellers, and what guests read about the company.
// Every route is for managers and owners, reads and writes only its own company's rows, and writes what it changes into the audit log.

// ---- reports ----

/** reports cover at most this many days at once */
const MOST_DAYS = 366

/** what day it is for the reports: the run's own. For every run, the earliest and the latest day it is anywhere the company has a venue */
async function todayFor(c: Ctx, timezone: string | null): Promise<{ first: string; last: string }> {
  const zones = timezone ? [{ timezone }] : await c.db.query<{ timezone: string }>(sql`select distinct timezone from venues where org_id = ${c.orgId}`)
  const days = zones.map(z => todayIn(z.timezone, c.now)).sort()
  return { first: days[0] ?? todayIn('UTC', c.now), last: days.at(-1) ?? todayIn('UTC', c.now) }
}

/** the run and the days a report is asked for: ?run= (none = every run), ?from= and ?to= (the last 14 days when left out) */
export async function scopeOf(c: Ctx): Promise<Scope & { today: { first: string; last: string } }> {
  const asked = z.object({ run: zId.optional(), from: zDate.optional(), to: zDate.optional() }).safeParse({ run: c.query('run') || undefined, from: c.query('from') || undefined, to: c.query('to') || undefined })
  if (!asked.success) throw bad('invalid', 'use dates like 2027-01-15')
  const run = asked.data.run ? await runById(c.db, c.orgId, asked.data.run) : null
  const today = await todayFor(c, run?.timezone ?? null)
  const to = asked.data.to ?? today.last
  const from = asked.data.from ?? addDays(asked.data.to ?? today.first, -13)   // (the back office counts its days the same way: web/admin/ops/ui.tsx)
  if (!isDate(from) || !isDate(to)) throw bad('invalid', 'use dates like 2027-01-15')
  if (from > to) throw bad('invalid', 'the first day must be before the last day')
  if (daysBetween(from, to) >= MOST_DAYS) throw bad('too_long', 'choose a year or less')
  return { orgId: c.orgId, run, from, to, now: c.now, practice: c.config.practice, today }
}

const zShows = z.object({ seller: z.enum(SELLERS).default('all'), which: z.enum(['real', 'practice']).optional(), list: z.literal('all').optional() })
/** what "all shows" and its file are asked for. Without days: the last 30, counted from the show that is furthest behind, so that every venue has had all of them */
async function showsAsked(c: Ctx) {
  const asked = zShows.safeParse({ seller: c.query('seller') || undefined, which: c.query('which') || undefined, list: c.query('list') || undefined })
  if (!asked.success) throw bad('invalid', 'there is no such choice')
  // a venue that has no show yet has no say in it
  const s = await scopeOf(c), zones = c.query('from') || c.query('to') ? [] : await c.db.query<{ timezone: string }>(sql`select distinct v.timezone from runs r join venues v on v.id = r.venue_id where r.org_id = ${c.orgId}`)
  const days = zones.map(v => todayIn(v.timezone, c.now)).sort(), to = days.at(-1) ?? s.to
  return { ...asked.data, scope: { ...s, run: null, from: c.query('from') ? s.from : addDays(days[0] ?? to, -29), to } }
}

/** ?day= for the attendance report: one day inside the range; today when it is in the range, otherwise the last day. For every run it is the earliest today of all: the day that only the venue furthest ahead has reached has hardly begun */
function dayOf(c: Ctx, s: Scope & { today: { first: string; last: string } }): string {
  const asked = c.query('day'), inside = (day: string) => day >= s.from && day <= s.to
  return asked && isDate(asked) && inside(asked) ? asked : [s.today.first, s.today.last].find(inside) ?? s.to
}

/** ?partner= for the partner reports: one of this company's partners, or none for all of them */
async function partnerOf(c: Ctx): Promise<string | null> {
  const id = c.query('partner')
  return id ? (await getPartner(c.db, c.orgId, id)).id : null
}

// ---- gift vouchers ----

interface VoucherRow {
  id: string; code: string; currency: string; initial: number; balance: number; status: 'active' | 'void'
  purchaser_name: string | null; purchaser_email: string | null; recipient_name: string | null; recipient_email: string | null
  message: string | null; expires_on: string | null; order_id: string | null; created_at: Date; practice: boolean; order_number: string | null
}
const VOUCHERS = sql`
  select vc.id, vc.code, vc.currency, vc.initial, vc.balance, vc.status, vc.purchaser_name, vc.purchaser_email, vc.recipient_name, vc.recipient_email,
         vc.message, vc.expires_on, vc.order_id, vc.created_at, vc.practice, o.number as order_number
  from vouchers vc left join orders o on o.id = vc.order_id and o.org_id = vc.org_id`
const voucherRow = (v: VoucherRow, countries: Map<string, string | null>, practice: boolean): OpsVoucherRow => ({
  id: v.id, code: v.code, currency: v.currency, country: countries.get(v.currency) ?? null, initial: v.initial, balance: v.balance, status: v.status,
  purchaser_name: v.purchaser_name, purchaser_email: v.purchaser_email, recipient_name: v.recipient_name, recipient_email: v.recipient_email,
  source: v.order_id ? 'sold' : 'issued', order_number: v.order_number, created_at: v.created_at.toISOString(), practice_over: v.practice && !practice,
})
const countriesOf = async (c: Ctx) => new Map((await currenciesOf(c.db, c.orgId)).map(x => [x.currency, x.country]))
/** text someone typed, made safe to look for inside other text: % and _ mean themselves */
const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`

async function listVouchers(c: Ctx, f: { q?: string; status?: string; offset?: number }): Promise<OpsVoucherList> {
  const q = (f.q ?? '').trim().slice(0, 80)
  const offset = Math.trunc(Math.max(0, Math.min(100_000, f.offset || 0)))
  const where: Sql[] = [sql`vc.org_id = ${c.orgId}`]
  if (f.status === 'active' || f.status === 'void') where.push(sql`vc.status = ${f.status}`)
  if (q) {
    const bare = tidyCode(q).replace(/-/g, '')
    where.push(sql`(vc.code ilike ${like(q)} ${bare ? sql`or replace(vc.code, '-', '') ilike ${like(bare)}` : sql``}
      or vc.purchaser_name ilike ${like(q)} or vc.purchaser_email ilike ${like(q)} or vc.recipient_name ilike ${like(q)} or vc.recipient_email ilike ${like(q)})`)
  }
  const [rows, total, countries] = await Promise.all([
    c.db.query<VoucherRow>(sql`${VOUCHERS} where ${sql.join(where, sql` and `)} order by vc.created_at desc, vc.id limit 100 offset ${offset}`),
    c.db.one<{ n: number }>(sql`select count(*)::int as n from vouchers vc where ${sql.join(where, sql` and `)}`),
    countriesOf(c),
  ])
  return { rows: rows.map(v => voucherRow(v, countries, c.config.practice)), total: total?.n ?? 0 }
}

async function voucher(c: Ctx, id: string): Promise<OpsVoucher> {
  const v = await c.db.one<VoucherRow>(sql`${VOUCHERS} where vc.org_id = ${c.orgId} and vc.id = ${id}`)
  if (!v) throw notFound('that voucher does not exist')
  const [moves, said, order, countries] = await Promise.all([
    c.db.query<{ id: string; kind: OpsVoucherTx['kind']; amount: number; created_at: Date; order_id: string | null; order_number: string | null; order_token: string | null; by: string | null }>(sql`
      select x.id, x.kind, x.amount, x.created_at, o.id as order_id, o.number as order_number, o.token as order_token, s.name as by
      from voucher_tx x left join orders o on o.id = x.order_id and o.org_id = ${c.orgId} left join staff s on s.id = x.staff_id and s.org_id = ${c.orgId}
      where x.voucher_id = ${v.id} order by x.created_at, (x.kind <> 'issue'), x.id`),
    // why staff issued it, changed it or switched it off is in the audit log
    c.db.query<{ action: string; actor: string; at: Date; detail: { tx?: string; reason?: string } | null }>(sql`
      select action, actor, at, detail from audit_log where org_id = ${c.orgId} and entity = 'voucher' and entity_id = ${v.id} order by at`),
    v.order_id
      ? c.db.one<Omit<NonNullable<OpsVoucher['order']>, 'paid_at'> & { paid_at: Date | null }>(sql`
          select o.id, o.number, o.token, o.status, o.channel, o.buyer_name, o.buyer_email, o.total, o.paid_at, e.name as exhibition
          from orders o join runs r on r.id = o.run_id join exhibitions e on e.id = r.exhibition_id where o.id = ${v.order_id} and o.org_id = ${c.orgId}`)
      : undefined,
    countriesOf(c),
  ])
  const sign = { issue: 1, spend: -1, refund: 1, adjust: 1 }
  const off = v.status === 'void' ? said.filter(a => a.action === 'voucher.switched_off').at(-1) : undefined
  return {
    ...voucherRow(v, countries, c.config.practice), message: v.message, expires_on: v.expires_on,
    order: order ? { ...order, paid_at: order.paid_at ? order.paid_at.toISOString() : null } : null,
    history: moves.map((m): OpsVoucherTx => ({
      id: m.id, kind: m.kind, change: sign[m.kind] * m.amount, order_id: m.order_id, order_number: m.order_number, order_token: m.order_token, by: m.by,
      reason: said.find(a => a.detail?.tx === m.id)?.detail?.reason ?? null, at: m.created_at.toISOString(),
    })),
    switched_off: off ? { at: off.at.toISOString(), by: off.actor, reason: off.detail?.reason ?? null } : null,
  }
}

const zReason = z.string().trim().min(3, 'say why, in a few words').max(300, 'use 300 characters or fewer')
const zIssue = z.object({
  amount: z.number().int().min(1, 'an amount is needed').max(1_000_000_000, 'that is too much for one voucher'),
  currency: z.string().regex(/^[A-Z]{3}$/, 'choose a currency'),
  recipient_name: zName, recipient_email: zEmail, reason: zReason,
  message: z.string().trim().max(500, 'use 500 characters or fewer').optional(), locale: zLocale,
})

// ---- groups and partners: what may be sent ----

const zQuote = z.object({
  price_per_head: z.number().int().min(0, 'a price is needed').max(100_000_000, 'that is too much per person'),
  staff_notes: z.string().trim().max(1000).optional(), message: z.string().trim().max(1000, 'use 1,000 characters or fewer').optional(),
})
const zConfirm = z.object({
  date: zDate.optional(), time: zTime.optional(), size: z.number().int().min(1, 'at least one person').max(600, 'a booking holds up to 600 people'),
  pay: z.enum(['invoice', 'cash', 'card_terminal', 'comp']), reference: z.string().trim().max(80).optional(),
})
const zClose = z.object({ note: zReason })
const zPartner = z.object({
  name: z.string().trim().min(1, 'needed').max(80, 'use 80 characters or fewer'),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, 'use 2 to 20 letters, digits or dashes'),
  commission_bps: z.number().int().min(0, 'from 0 to 100').max(10_000, 'from 0 to 100'),
  active: z.boolean(),
})
const zImport = z.object({
  partner_id: zId, run_id: zId,
  csv: z.string().min(1, 'paste the list or choose a file').max(1_500_000, 'that file is too big: 5,000 rows is the most for one list'),
  filename: z.string().trim().max(200).optional(),
})

// ---- the company, as guests see it ----

async function companyPage(c: Ctx): Promise<CompanyPage> {
  const f = await companyFacts(c.db, c.orgId)
  return {
    name: f.name, postal_address: f.postal_address, support_email: f.support_email, privacy_url: f.privacy_url, remember_until_no: f.remember_until_no,
    missing: guestCompany(f, false).missing, can_change: ROLE_LEVEL[c.staff!.role] >= ROLE_LEVEL.owner,
  }
}
/** guests press it, so it has to be a whole address of an ordinary website, and a safe one */
function isWebAddress(text: string): boolean {
  if (!/^https:\/\//i.test(text) || !URL.canParse(text)) return false
  const url = new URL(text)
  return !url.username && !url.password && url.hostname.includes('.')
}
/** as the activity list names them; what stood there before and stands there now is not repeated */
const COMPANY_WORDS = { postal_address: 'postal address', privacy_url: 'privacy page', remember_until_no: 'remember where a guest came from until they say no' }
const zCompany: z.ZodType<CompanySettings> = z.object({
  // the news box and the foot of an email show it as one line
  postal_address: z.string().transform(t => t.trim().replace(/\s*,?\s*\n\s*/g, ', ')).pipe(z.string().max(300, 'use 300 characters or fewer')),
  privacy_url: z.string().trim().max(500, 'use 500 characters or fewer'), remember_until_no: z.boolean(),
})

export const adminOpsRoutes: Route[] = [
  // ---- pickers ----

  route('GET', '/api/admin/ops/runs', 'manager', async (c): Promise<OpsRun[]> =>
    (await allRuns(c.db, c.orgId)).map(r => ({
      id: r.id, slug: r.slug, name: r.name, short: r.short, venue: r.venue_name, city: r.city, country: r.country, currency: r.currency, timezone: r.timezone,
      today: todayIn(r.timezone, c.now), starts_on: r.starts_on, ends_on: r.ends_on, state: runState(r, c.now), status: r.status, is_example: r.is_example,
    }))),

  route('GET', '/api/admin/ops/currencies', 'manager', (c): Promise<OpsCurrency[]> => currenciesOf(c.db, c.orgId)),

  // ---- all shows side by side ----

  route('GET', '/api/admin/ops/shows', 'manager', async (c): Promise<ShowsReport> => { const a = await showsAsked(c); return showsReport(c.db, a.scope, a.seller, a.which, c.config) }),
  route('GET', '/api/admin/ops/shows.csv', 'manager', async c => { const a = await showsAsked(c); return csvAnswer(await showsCsv(c.db, a.scope, a.seller, a.which, a.list === 'all')) }),

  // ---- reports ----

  // the same reports as files. This one comes first: its address also fits the next route.
  route('GET', '/api/admin/ops/reports/:name.csv', 'manager', async c => {
    const name = c.params.name as CsvReport
    if (!CSV_REPORTS.includes(name)) throw notFound('there is no report with that name')
    const s = await scopeOf(c)
    const partnerId = name === 'partners' || name === 'partner-tickets' ? await partnerOf(c) : null
    return csvAnswer(await reportCsv(c.db, s, name, { day: name === 'attendance-day' ? dayOf(c, s) : null, partnerId }))
  }),

  route('GET', '/api/admin/ops/reports/:name', 'manager', async c => {
    const s = await scopeOf(c)
    switch (c.params.name) {
      case 'sales': return salesReport(c.db, s)
      case 'tickets': return itemsReport(c.db, s, 'ticket')
      case 'addons': return itemsReport(c.db, s, 'addon')
      case 'channels': return channelsReport(c.db, s)
      case 'payments': return paymentsReport(c.db, s)
      case 'attendance': return attendanceReport(c.db, s, dayOf(c, s))
      case 'promos': return promosReport(c.db, s)
      case 'vouchers': return vouchersReport(c.db, s)
      case 'partners': return partnersReport(c.db, s, await partnerOf(c))
      default: throw notFound('there is no report with that name')
    }
  }),

  // ---- gift vouchers ----

  // (a search word comes in the body, as in the list of orders: routes/admin.ts)
  route('GET', '/api/admin/ops/vouchers', 'manager', (c): Promise<OpsVoucherList> => listVouchers(c, { q: c.query('q'), status: c.query('status'), offset: Number(c.query('offset')) })),
  route('POST', '/api/admin/ops/vouchers/find', 'manager', async (c): Promise<OpsVoucherList> => listVouchers(c, await c.body(z.object({ q: z.string().optional(), status: z.string().optional(), offset: z.coerce.number().optional() })))),

  route('GET', '/api/admin/ops/vouchers/:id', 'manager', (c): Promise<OpsVoucher> => voucher(c, c.params.id)),

  // a voucher given without a sale: goodwill, or a prize. The reason is kept in the audit log.
  route('POST', '/api/admin/ops/vouchers', 'manager', async (c): Promise<OpsVoucher> => {
    const input = await c.body(zIssue)
    const countries = await countriesOf(c)
    if (!countries.has(input.currency)) throw bad('invalid', 'choose one of the currencies your venues use', { currency: 'not one of your venues’ currencies' })
    const id = newId('vch'), code = newVoucherCode(), tx = newId('vtx')
    await c.db.tx(async db => {
      const org = await db.one<{ name: string }>(sql`select name from orgs where id = ${c.orgId}`)
      // stamped by the database's own clock, like the spends and refunds the order code writes, so a voucher's history stays in order
      await db.run(sql`insert into vouchers (id, org_id, code, currency, initial, balance, recipient_name, recipient_email, message, practice)
        values (${id}, ${c.orgId}, ${code}, ${input.currency}, ${input.amount}, ${input.amount}, ${input.recipient_name}, ${input.recipient_email}, ${input.message || null}, ${c.config.practice})`)
      await db.run(sql`insert into voucher_tx (id, voucher_id, kind, amount, staff_id) values (${tx}, ${id}, 'issue', ${input.amount}, ${c.staff?.id ?? null})`)
      // it goes to somebody who did not ask for it. In practice mode there is nothing behind it, so it is never really sent
      await queueEmail(db, c.orgId, { ...voucherGift({
        code, amount: input.amount, currency: input.currency, country: countries.get(input.currency) ?? '', locale: input.locale, from: org?.name ?? c.config.orgName,
        to_name: input.recipient_name, to_email: input.recipient_email, message: input.message || null, title: input.locale === 'en' ? 'Gift voucher' : 'Tarjeta de regalo',
      }, c.baseUrl, c.config.practice), keep: c.config.practice })
      await audit(db, actorOf(c), 'voucher.issued', 'voucher', id, { code, amount: input.amount, currency: input.currency, reason: input.reason, tx })
    })
    await flushEmails(c.db, c.config)
    return voucher(c, id)
  }),

  // off: the voucher cannot be spent. on: it can again. The balance stays as it is.
  route('POST', '/api/admin/ops/vouchers/:id/status', 'manager', async (c): Promise<OpsVoucher> => {
    const input = await c.body(z.object({ status: z.enum(['active', 'void']), reason: z.string().trim().max(300).optional() }))
    await c.db.tx(async db => {
      const v = await db.one<{ id: string; code: string; status: string }>(sql`select id, code, status from vouchers where id = ${c.params.id} and org_id = ${c.orgId} for update`)
      if (!v) throw notFound('that voucher does not exist')
      if (v.status === input.status) return
      await db.run(sql`update vouchers set status = ${input.status} where id = ${v.id} and org_id = ${c.orgId}`)
      await audit(db, actorOf(c), input.status === 'void' ? 'voucher.switched_off' : 'voucher.switched_on', 'voucher', v.id, { code: v.code, reason: input.reason || null })
    })
    return voucher(c, c.params.id)
  }),

  // puts money on a voucher or takes some off, with a reason. The balance never goes below zero.
  route('POST', '/api/admin/ops/vouchers/:id/adjust', 'manager', async (c): Promise<OpsVoucher> => {
    const input = await c.body(z.object({
      amount: z.number().int().min(-1_000_000_000).max(1_000_000_000).refine(n => n !== 0, 'an amount is needed'), reason: zReason,
    }))
    await c.db.tx(async db => {
      const v = await db.one<{ id: string; code: string; currency: string; balance: number }>(sql`select id, code, currency, balance from vouchers where id = ${c.params.id} and org_id = ${c.orgId} for update`)
      if (!v) throw notFound('that voucher does not exist')
      const after = await db.one<{ balance: number }>(sql`
        update vouchers set balance = balance + ${input.amount} where id = ${v.id} and org_id = ${c.orgId} and balance + ${input.amount} >= 0 and balance + ${input.amount} <= 2000000000 returning balance`)
      if (!after) {
        throw conflict('below_zero', input.amount < 0
          ? `there is only ${formatMoney(v.balance, v.currency, 'en')} on this voucher: you cannot take off more than that`
          : 'that is more than one voucher can hold')
      }
      const tx = newId('vtx')
      // stamped after everything already in the voucher's history, so two changes inside one tick of the clock still read in the order they were made
      await db.run(sql`insert into voucher_tx (id, voucher_id, kind, amount, staff_id, created_at)
        values (${tx}, ${v.id}, 'adjust', ${input.amount}, ${c.staff?.id ?? null}, greatest(now(), (select max(created_at) from voucher_tx where voucher_id = ${v.id}) + interval '1 millisecond'))`)
      await audit(db, actorOf(c), 'voucher.adjusted', 'voucher', v.id, { code: v.code, amount: input.amount, currency: v.currency, from: v.balance, to: after.balance, reason: input.reason, tx })
    })
    return voucher(c, c.params.id)
  }),

  // ---- groups and schools ----

  route('GET', '/api/admin/ops/groups', 'manager', (c): Promise<OpsGroupList> => {
    const status = c.query('status')
    if (status && !GROUP_STATUSES.includes(status as GroupStatus)) throw bad('invalid', 'there is no such status')
    return listGroups(c.db, c.orgId, (status as GroupStatus) || null)
  }),

  route('GET', '/api/admin/ops/groups/:id', 'manager', (c): Promise<OpsGroup> => getGroup(c.db, c.orgId, c.params.id, c.now)),

  // what is free on one date, the way the box office may sell it: for choosing the group's entry time
  route('GET', '/api/admin/ops/groups/:id/day', 'manager', async (c): Promise<DayView> => {
    const date = c.query('date')
    if (!isDate(date)) throw bad('invalid', 'use a date like 2027-01-15')
    const g = await getGroup(c.db, c.orgId, c.params.id, c.now)
    return dayView(c.db, await runById(c.db, c.orgId, g.run_id), date, c.now, true)
  }),

  route('POST', '/api/admin/ops/groups/:id/quote', 'manager', async (c): Promise<OpsGroup> => {
    const input = await c.body(zQuote)
    await quoteGroup(c.db, actorOf(c), c.params.id, input, { now: c.now, practice: c.config.practice })
    await flushEmails(c.db, c.config)
    return getGroup(c.db, c.orgId, c.params.id, c.now)
  }),

  route('POST', '/api/admin/ops/groups/:id/confirm', 'manager', async (c): Promise<OpsGroup> => {
    const input = await c.body(zConfirm)
    await confirmGroup(c.db, actorOf(c), c.params.id, input, acting(c))
    await flushEmails(c.db, c.config)
    return getGroup(c.db, c.orgId, c.params.id, c.now)
  }),

  route('POST', '/api/admin/ops/groups/:id/decline', 'manager', async (c): Promise<OpsGroup> => {
    const { note } = await c.body(zClose)
    await closeGroup(c.db, actorOf(c), c.params.id, 'declined', note, c.now)
    return getGroup(c.db, c.orgId, c.params.id, c.now)
  }),

  route('POST', '/api/admin/ops/groups/:id/cancel', 'manager', async (c): Promise<OpsGroup> => {
    const { note } = await c.body(zClose)
    await closeGroup(c.db, actorOf(c), c.params.id, 'cancelled', note, c.now)
    return getGroup(c.db, c.orgId, c.params.id, c.now)
  }),

  // ---- partner sellers ----

  route('GET', '/api/admin/ops/partners', 'manager', (c): Promise<OpsPartner[]> => listPartners(c.db, c.orgId)),
  route('GET', '/api/admin/ops/partners/:id', 'manager', (c): Promise<OpsPartner> => getPartner(c.db, c.orgId, c.params.id)),
  route('POST', '/api/admin/ops/partners', 'manager', async (c): Promise<OpsPartner> => createPartner(c.db, actorOf(c), await c.body(zPartner))),
  route('PATCH', '/api/admin/ops/partners/:id', 'manager', async (c): Promise<OpsPartner> => updatePartner(c.db, actorOf(c), c.params.id, await c.body(zPartner.partial()))),

  // what a list would do, without saving anything
  route('POST', '/api/admin/ops/partner-imports/check', 'manager', async (c): Promise<ImportOutcome> => {
    const input = await c.body(zImport)
    return checkImport(c.db, c.orgId, await runById(c.db, c.orgId, input.run_id), input, c.now)
  }),

  route('POST', '/api/admin/ops/partner-imports', 'manager', async (c): Promise<ImportDone> => {
    const input = await c.body(zImport)
    return runImport(c.db, actorOf(c), await runById(c.db, c.orgId, input.run_id), input, c.now)
  }),

  route('GET', '/api/admin/ops/partner-imports', 'manager', async (c): Promise<OpsImportRow[]> => listImports(c.db, c.orgId, await partnerOf(c))),
  route('GET', '/api/admin/ops/partner-imports/:id', 'manager', (c): Promise<OpsImport> => getImport(c.db, c.orgId, c.params.id)),
  route('POST', '/api/admin/ops/partner-imports/:id/undo', 'manager', (c): Promise<OpsImport> => undoImport(c.db, actorOf(c), c.params.id)),

  // ---- the company, as guests see it ----

  route('GET', '/api/admin/marketing/company', 'manager', companyPage),
  route('PUT', '/api/admin/marketing/company', 'owner', async (c): Promise<CompanyPage> => {
    const input = await c.body(zCompany)
    const wrong = 'that is not a web address. it starts with https://'
    if (input.privacy_url && !isWebAddress(input.privacy_url)) throw bad('not_an_address', wrong, { privacy_url: wrong })
    await c.db.tx(async tx => {
      await tx.run(sql`select 1 from orgs where id = ${c.orgId} for update`)
      const before = await companyFacts(tx, c.orgId)
      const changed = (Object.keys(COMPANY_WORDS) as (keyof CompanySettings)[]).filter(k => before[k] !== input[k]).map(k => COMPANY_WORDS[k])
      if (!changed.length) return
      await tx.run(sql`update orgs set settings = coalesce(settings, '{}'::jsonb) || ${sql.json({ postal_address: input.postal_address, privacy_url: input.privacy_url, remember_until_no: input.remember_until_no })} where id = ${c.orgId}`)
      await audit(tx, actorOf(c), 'company.changed', 'org', c.orgId, { changed })
    })
    return companyPage(c)
  }),

  // ---- example sales ----

  // fills the example exhibitions with invented sales, once: it does nothing when the company already has an order
  route('POST', '/api/admin/ops/example-sales', 'owner', async c => {
    if (!c.config.practice) throw conflict('practice_only', 'example sales can only be loaded in practice mode')
    const started = Date.now()
    const orders = await seedExampleSales(c.db, c.orgId, c.now)
    await seedExampleMarketing(c.db, c.orgId, c.now)   // the links and fever's sales that go with them
    if (orders) await audit(c.db, actorOf(c), 'example_sales.loaded', 'org', c.orgId, { orders })
    return { orders, ms: Date.now() - started }
  }),
]
