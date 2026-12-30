import type { FeverFileCheck, FeverFileInput, FeverOrderIn, FeverPage, FeverStep } from '../../shared/api-marketing'
import { sql } from '../db/index'
import { actorOf, audit } from '../domain/audit'
import { auditMatch, checkFile, feedCompany, feedRow, feverPage, matchShow, MOST_ORDERS, saveFilePart, takeFileBack } from '../domain/fever'
import { feedStands, feverStep } from '../domain/fever-feed'
import { bad, conflict, route, z, zDate, zId, type Ctx, type Route } from '../lib/http'
import { addDays } from '../lib/tz'

// Fever's sales: the page, its files, and asking fever itself. For managers and owners.
// Only the shape of an order is checked here. A value that is none is left out and named by the domain, so that one of them does not stop the other 499.

/** the longest file the page takes */
const MOST_ROWS = 20_000

const text = (most: number) => z.string().max(most), word = text(300).nullable(), amount = z.number()
const zOrder: z.ZodType<FeverOrderIn> = z.object({
  ref: text(200), parent_ref: text(200).nullable(), show: z.object({ ref: text(300), name: text(1000), city: word, timezone: word }),
  sold_at: text(40), currency: text(10), paid: amount.nullable(), paid_back: z.array(z.object({ at: text(40).nullable(), amount })).max(200),
  source: word, medium: word, campaign: word, content: word, term: word, site: text(1000).nullable(), channel: word, own_shop: z.boolean(), promo: word, news: z.boolean().nullable(), changed_at: text(40).nullable(),
  tickets: z.array(z.object({
    ref: text(200), name: text(1000), kind: z.enum(['ticket', 'extra', 'fee']), free: z.boolean(), qty: amount, price: amount.nullable(), discount: amount, fee: amount.nullable(),
    visit_date: text(10).nullable(), visit_time: text(5).nullable(), state: z.enum(['valid', 'used', 'cancelled', 'moved']), door_code: text(300).nullable(),
  })).max(2000),
})
const zOrders = z.array(zOrder).max(MOST_ORDERS)
const few = <T>(most: number, value: z.ZodType<T>) => z.record(text(200), value).refine(o => Object.keys(o).length <= most, `${most} at most`)
const zPart: z.ZodType<FeverFileInput> = z.object({
  filename: text(300), columns: few(60, text(200)), words: few(60, z.enum(['back', 'cancelled', 'valid'])), zone: z.enum(['venue', 'utc']), dates: z.enum(['dmy', 'mdy']).nullable(), price_is: z.enum(['each', 'row']).nullable(),
  shows: z.array(z.object({ ref: text(300), name: text(1000), run_id: zId.nullable() })).max(200), left_out: z.array(z.object({ row: z.number().int().min(0).max(1_000_000), reason: text(300) })).max(500),
  rows: z.number().int().min(0).max(MOST_ROWS), file_id: zId.optional(), last: z.boolean(), orders: zOrders,
})
const zShow = z.object({ run_id: zId.nullable().optional(), ignored: z.boolean().optional(), people: z.object({ ticket: text(1000).min(1), people: z.number().int().min(1).max(100) }).optional() })

const page = (c: Ctx): Promise<FeverPage> => feverPage(c, feedStands)

async function latest(c: Ctx): Promise<FeverStep> {
  const asked = await c.body(z.object({ pressed: z.boolean().optional(), first_day: zDate.optional() })), today = c.now.toISOString().slice(0, 10), day = asked.first_day
  if (!c.config.fever || (await feedCompany(c.db, c.config))?.id !== c.orgId) throw conflict('no_feed', 'fever\'s name and password are not set on the server')
  if (day && day > addDays(today, 1)) throw bad('invalid', 'that day has not come yet', { first_day: 'choose a day that has been' })
  if (day && day < addDays(today, -3660)) throw bad('invalid', 'choose a day in the last ten years', { first_day: 'choose a later day' })
  const before = day ? (await feedRow(c.db, c.orgId))?.first_day : null, began = Date.now()
  const step = await feverStep(c.db, c.config, () => new Date(+c.now + Date.now() - began), asked)
  if (day && day !== before && (await feedRow(c.db, c.orgId))?.first_day === day) await audit(c.db, actorOf(c), 'fever_sales.asked_for', 'fever', undefined, { from: day })
  return step
}

const PATH = '/api/admin/marketing/fever'
export const adminFeverRoutes: Route[] = [
  route('GET', PATH, 'manager', page),
  route('POST', `${PATH}/latest`, 'manager', latest),
  route('POST', `${PATH}/file/check`, 'manager', async (c): Promise<FeverFileCheck> => {
    // which exhibition each event is, when staff have just chosen it: then orders that fever has sent itself are known by it
    const asked = await c.body(z.object({ orders: zOrders, shows: z.array(z.object({ ref: text(300), run_id: zId.nullable() })).max(200).optional() }))
    return checkFile(c.db, c.orgId, asked.orders, asked.shows ?? [], c.now)
  }),
  route('POST', `${PATH}/file`, 'manager', async c => saveFilePart(c.db, actorOf(c), await c.body(zPart), c.now)),
  route('POST', `${PATH}/files/:id/take-back`, 'manager', async c => {
    await c.body(z.object({}))
    return c.db.tx(async tx => {
      const file = await tx.one<{ filename: string }>(sql`select filename from fever_files where id = ${c.params.id} and org_id = ${c.orgId}`)
      const removed = await takeFileBack(tx, c.orgId, c.params.id)
      await audit(tx, actorOf(c), 'fever_file.taken_back', 'fever', c.params.id, { filename: file?.filename, removed })
      return { removed }
    })
  }),
  route('POST', `${PATH}/shows/:id`, 'manager', async c => {
    const input = await c.body(zShow)
    await c.db.tx(async tx => {
      await matchShow(tx, c.orgId, c.params.id, input)
      if (input.run_id !== undefined || input.ignored !== undefined) await auditMatch(tx, actorOf(c), c.params.id)
      if (input.people) {
        const event = await tx.one<{ name: string }>(sql`select name from fever_shows where id = ${c.params.id} and org_id = ${c.orgId}`)
        await audit(tx, actorOf(c), 'fever_ticket.counted', 'fever', c.params.id, { event: event?.name, ...input.people })
      }
    })
    return page(c)
  }),
]
