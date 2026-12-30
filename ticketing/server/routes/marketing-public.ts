import { HEARD, type PrivacyInput } from '../../shared/api-marketing'
import { answerPrivacy } from '../domain/consent'
import { saveHeard } from '../domain/heard'
import { openLink } from '../domain/links'
import { answerNews, newsByToken } from '../domain/news'
import { rememberVisit } from '../domain/source'
import { tellSale, trackersFor } from '../domain/trackers'
import { joinWaiting } from '../domain/waiting'
import { route, z, zEmail, zLocale, type Route } from '../lib/http'

// What guests' browsers call because of marketing. Every address here is open to anybody, so this file checks what comes in and the domain files decide what it means.

const TEN_MINUTES = 600
/**
 * For what every visitor's browser asks, and every sale at a venue. A whole station or phone network can stand behind one internet address, and so do all the desks of
 * a venue with its guest wifi. Over a limit a visit would be lost, and a guest could answer the question about privacy neither with yes nor with no.
 * The lower limits below still let 25 families through, like those in public.ts
 */
const CROWD = 600
/** the id of a text we have shown, server/domain/marketing.ts keepWords */
const zWords = z.string().max(64)
const zSlugName = z.string().max(120)
/** how a visit began: everything after the question mark, and the website before. Too long is no reason to refuse it, or the answer it comes with: arrivalFrom reads so much of it and no more */
export const zArrival = z.object({ query: z.string(), site: z.string().nullable() })
const zPrivacy: z.ZodType<PrivacyInput> = z.object({ link: z.boolean(), stats: z.boolean(), ads: z.boolean(), words: zWords, arrival: zArrival.optional() })

export const marketingPublicRoutes: Route[] = [
  // Printed codes and links in emails lead here. No limit on tries: a whole station can stand behind one internet address, and a guest who meets a limit would see
  // a line of raw text instead of the exhibition. What openLink counts has a limit of its own.
  route('GET', '/go/:code', 'public', c => openLink(c, c.params.code, 'own')),
  route('GET', '/go/:code/fever', 'public', c => openLink(c, c.params.code, 'fever')),

  route('POST', '/api/from', 'public', async c => rememberVisit(c, await c.body(zArrival.extend({ run: zSlugName.optional() }))), { name: 'from', max: CROWD, windowSec: TEN_MINUTES }),
  route('POST', '/api/privacy', 'public', async c => answerPrivacy(c, await c.body(zPrivacy)), { name: 'privacy', max: CROWD, windowSec: TEN_MINUTES }),
  route('GET', '/api/trackers', 'public', c => trackersFor(c, c.query('run') || undefined), { name: 'trackers', max: CROWD, windowSec: TEN_MINUTES }),
  route('POST', '/api/orders/:token/told', 'public', c => tellSale(c, c.params.token), { name: 'told', max: 60, windowSec: TEN_MINUTES }),
  route('POST', '/api/orders/:token/heard', 'public', async c => saveHeard(c, c.params.token, (await c.body(z.object({ heard: z.enum(HEARD).nullable() }))).heard), { name: 'heard', max: CROWD, windowSec: TEN_MINUTES }),
  route('POST', '/api/waiting', 'public', async c =>
    joinWaiting(c, await c.body(z.object({ run: zSlugName, email: zEmail, locale: zLocale, words: zWords, news: zWords.optional() }))), { name: 'waiting', max: 30, windowSec: TEN_MINUTES }),
  route('GET', '/api/news/:token', 'public', c => newsByToken(c, c.params.token), { name: 'news', max: 60, windowSec: TEN_MINUTES }),
  route('POST', '/api/news/:token', 'public', async c =>
    answerNews(c, c.params.token, await c.body(z.union([z.object({ yes: z.literal(true), words: zWords }), z.object({ yes: z.literal(false) })]))), { name: 'news_answer', max: 30, windowSec: TEN_MINUTES }),
]
