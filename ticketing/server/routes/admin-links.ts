import { LINK_PLACES, SELLERS, type LinkChange, type LinkInput } from '../../shared/api-marketing'
import { actorOf, audit } from '../domain/audit'
import { makeLink } from '../domain/link-maker'
import { changeLink, linkCode, linkPage, linksPage } from '../domain/links'
import { shareCard } from '../domain/preview'
import { cameFrom, sourcesCsv, sourcesReport } from '../domain/sources'
import { bad, csvAnswer, notFound, route, z, type Ctx, type Route } from '../lib/http'
import { scopeOf } from './admin-ops'

// Named links, their qr codes, how a shared link looks, and the report "where sales came from". Every route is for managers and owners.

const LONG = 'use 120 characters or fewer', CODE_LONG = 'use 40 characters or fewer'
const zLinkName = z.string('give it a name').trim().min(1, 'give it a name').max(120, LONG)
const zPromo = z.string().trim().max(40, CODE_LONG).nullable()
const zInput: z.ZodType<LinkInput> = z.object({
  run_id: z.string().min(1).max(64).nullable(), place: z.enum(LINK_PLACES, 'choose where people will see it'), detail: z.string().trim().max(120, LONG).nullable(), name: zLinkName,
  opens: z.enum(['own', 'fever', 'both'], 'choose where it should open'), fever_url: z.string().max(4000).nullable(), promo: zPromo,
})
const zChange: z.ZodType<LinkChange> = z.object({ name: zLinkName.optional(), promo: zPromo.optional(), active: z.boolean().optional() })

/** one of the words an address may ask for, or what counts when it asks for none */
function choice<T extends string>(c: Ctx, name: string, words: readonly T[]): T | undefined {
  const asked = c.query(name) || undefined
  if (asked !== undefined && !(words as readonly string[]).includes(asked)) throw bad('invalid', `there is no such choice: ${name}`)
  return asked as T | undefined
}
const which = (c: Ctx) => choice(c, 'which', ['real', 'practice'])
const page = (c: Ctx) => choice(c, 'page', ['own', 'fever']) ?? 'own'
const seller = (c: Ctx) => choice(c, 'seller', SELLERS) ?? 'all'

export const adminLinkRoutes: Route[] = [
  route('GET', '/api/admin/marketing/links', 'manager', c => linksPage(c, { run: c.query('run') || null, away: c.query('away') === '1', which: which(c) })),
  route('POST', '/api/admin/marketing/links', 'manager', async c => {
    const input = await c.body(zInput)
    return linkPage(c, await c.db.tx(tx => makeLink(tx, actorOf(c), input)))
  }),
  route('GET', '/api/admin/marketing/links/:id', 'manager', c => linkPage(c, c.params.id, which(c))),
  route('PATCH', '/api/admin/marketing/links/:id', 'manager', async c => {
    await changeLink(c, actorOf(c), c.params.id, await c.body(zChange))
    return linkPage(c, c.params.id, which(c))
  }),
  route('GET', '/api/admin/marketing/links/:id/qr.png', 'manager', async c => {
    const { filename, png } = await linkCode(c, c.params.id, page(c))
    return new Response(png, { headers: { 'content-type': 'image/png', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
  }),
  route('GET', '/api/admin/marketing/preview', 'manager', c => shareCard(c, { run: c.query('run') || null, exhibition: c.query('exhibition') || null })),

  route('GET', '/api/admin/marketing/sources', 'manager', async c => sourcesReport(c.db, await scopeOf(c), seller(c), which(c), c.config)),
  route('GET', '/api/admin/marketing/sources.csv', 'manager', async c => {
    const s = await scopeOf(c), file = await sourcesCsv(c.db, s, seller(c), which(c))
    await audit(c.db, actorOf(c), 'sources.downloaded', undefined, undefined, { from: s.from, to: s.to, rows: file.rows })
    return csvAnswer(file)
  }),
  route('GET', '/api/admin/marketing/orders/:id/source', 'manager', async c => {
    const found = await cameFrom(c.db, c.orgId, c.params.id)
    if (!found) throw notFound('that order does not exist')
    return found
  }),
]
