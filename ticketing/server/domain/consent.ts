import type { PrivacyInput } from '../../shared/api-marketing'
import { askText, keptText } from '../../shared/guest-words'
import { sql } from '../db/index'
import { conflict, cookie, type Ctx } from '../lib/http'
import { newId } from '../lib/ids'
import { companyFacts, guestMarketing, inBoth, makersInUse, wordsKnown } from './marketing'
import { arrivalFrom, keepVisit, mayKeepSource, newerArrival, OK_COOKIE, OK_NO_DAYS, OK_YES_DAYS, readArrival, visitDay, visitorOf, writeAnswer } from './source'

/**
 * A visitor answers the question, at the foot of a page or one choice at a time on /privacy. The answer goes into a cookie that no script can read,
 * and the visit it came with is kept or taken away in the same moment. Both cookies go into c.setHeaders.
 */
export async function answerPrivacy(c: Ctx, input: PrivacyInput): Promise<{ ok: true }> {
  // the makers before the texts: one that is added in between stands in the words and not in the cookie, and then the visitor is asked again
  const makers = await makersInUse(c.db, c.orgId, await companyFacts(c.db, c.orgId), c.config.adTrackers)
  const { company, privacy } = await guestMarketing(c)
  const { signal, from } = visitorOf(c), today = visitDay(c.now)
  // a browser that asks not to be tracked has said no, whatever was pressed; and nobody can allow what was not offered
  const said = { link: !signal && input.link, stats: !signal && input.stats && privacy.stats, ads: !signal && input.ads && privacy.ads.length > 0 }
  const yes = said.link || said.stats || said.ads

  // a yes counts for the words of today only. A no to everything is taken with any words of ours: nobody has to read a new text to be left alone.
  // Without trackers there are two questions, and the cookie that says which one is put may have come, or gone, since this one was
  const other = makers.length ? [] : [await inBoth(c, 'ask', l => (privacy.kept ? askText(l, company.name, makers) : keptText(l)))]
  const words = [privacy.words, privacy.choices, ...other].flatMap(t => [t.en.id, t.es.id])
  if (!words.includes(input.words) && (yes || !await wordsKnown(c.db, c.orgId, 'ask', input.words))) throw conflict('words_old', 'the text has changed since it was shown: read it once more, then answer')
  // the proof that somebody was asked, and what was answered. Nothing in it says who it was
  await c.db.run(sql`insert into privacy_answers (id, org_id, words_id, link, stats, ads, practice, at)
    values (${newId('prv')}, ${c.orgId}, ${input.words}, ${said.link}, ${said.stats}, ${said.ads}, ${c.config.practice}, ${c.now})`)

  c.setHeaders.append('set-cookie', cookie(OK_COOKIE, writeAnswer(said, makers, today), { maxAgeSec: (yes ? OK_YES_DAYS : OK_NO_DAYS) * 86_400, secure: c.url.protocol === 'https:', path: '/api' }))
  const may = mayKeepSource({ answer: said, signal, country: null, untilNo: false })
  const visit = newerArrival(readArrival(from, today), input.arrival ? arrivalFrom(input.arrival, new URL(c.baseUrl).host) : null, may, today)
  if (visit) keepVisit(c, visit)
  else if (!said.link) keepVisit(c, null)
  return { ok: true }
}
