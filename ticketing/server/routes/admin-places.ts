import { z } from 'zod'
import type { CapacityDay } from '../../shared/api-admin'
import type { MarketingToday, PlaceKind, PlacesChanged, PlacesConflict, RunMarketing } from '../../shared/api-marketing'
import { capacityDay, checkTime } from '../domain/admin'
import { actorOf, audit } from '../domain/audit'
import { hallOf, hoursOn, releaseExpiredHolds, runById, runState, slotTimesOn, type RunRow } from '../domain/catalog'
import { agreeWithFever, clashes, dayWords, feverSold, keepForFever, keptNow, lockRun, marketingToday, ownNumbers, runMarketing, setPlaces, soldAhead, soldTooMany, timeWords, type At } from '../domain/places'
import { sql, type Db } from '../db/index'
import { bad, conflict, route, zDate, zTime, type Ctx, type Route } from '../lib/http'
import { todayIn } from '../lib/tz'

// How many places fever sells, for a whole run and for one time, and what of it somebody has to know today.

const KINDS = ['slot', 'day', 'open'] as const
const zKind = z.enum(KINDS, 'choose one')
const zPlaces = z.number('use a whole number').int('use a whole number').min(0, 'use 0 or more').max(10_000_000, 'that is too many')

/** how the log and a sentence name each kind */
const KIND: Record<PlaceKind, string> = { slot: 'entry times', day: 'day tickets', open: 'open tickets' }

/** refuses fewer places for fever than it has sold already: the rest would be sold a second time. change: what becomes of its places at that time, null = nothing */
async function refuseSoldAlready(db: Db, run: RunRow, c: Ctx, field: (kind: PlaceKind) => string, change: (at: At) => { from: number; to: number } | null | undefined): Promise<void> {
  const sold = await feverSold(db, [run], { from: todayIn(run.timezone, c.now) }, c.config.practice), keptAt = await keptNow(db, [run])
  // the question today's page asks, with the numbers as they would be
  const [most] = (await soldTooMany(db, [run], c.now, sold, (r, at) => change(at)?.to ?? keptAt(r, at))).flatMap(s => {
    // of some fever told the day only. In a run without day tickets they need a place at any of its entry times
    const anyTime = s.kind === 'day' && run.day_capacity == null, times = anyTime ? slotTimesOn(run, s.date).map((time): At => ({ kind: 'slot', date: s.date, time })) : [s]
    const lower = times.flatMap(at => { const n = change(at); return n ? [{ ...n, time: at.time }] : [] })
    if (s.closed || !lower.some(n => n.to < n.from)) return []   // we are closed then and sell nothing: no number of places helps, and today's page says so
    const least = lower[0].to + Math.ceil((s.sold - s.kept) / lower.length), day = dayWords(s.date), untold = anyTime ? sold.find(x => x.kind === 'day' && x.date === s.date)!.people : 0
    const what = anyTime ? `${s.sold} for ${day}, ${untold < s.sold ? `${untold} of them ` : ''}without telling us an entry time` : s.kind === 'slot' ? `${s.sold} for ${timeWords(s.time)} on ${day}` : s.kind === 'day' ? `${s.sold} day tickets for ${day}` : `${s.sold} open tickets`
    return [{ kind: anyTime ? 'slot' as const : s.kind, least, words: `fever has already sold ${what}. keep at least ${least}${!anyTime ? '' : lower.length > 1 ? ' at each entry time' : ` at ${timeWords(lower[0].time)}`}.` }]
  }).sort((a, b) => b.least - a.least)
  if (most) throw bad('fever_sold_more', most.words, { [field(most.kind)]: most.words })
}
const refuseTooBig = (field: string, words: string): never => { throw bad('too_big', `${words}. fever cannot sell more than that.`, { [field]: `${words}. fever cannot sell more than that.` }) }

/** told apart: those where we have sold too many ourselves, and those whose hall is smaller than fever's part */
async function tooFull(db: Db, run: RunRow, c: Ctx): Promise<{ too_many: PlacesConflict[]; too_small: PlacesConflict[] }> {
  await releaseExpiredHolds(db, run.id, c.now)
  const all = await clashes(db, [run], c.now), sold = all.length ? await soldAhead(db, [run], c.now, c.config.practice) : []
  const full = all.map(({ run_id: _, ...rest }): PlacesConflict => ({ ...rest, sold: sold.find(s => s.kind === rest.kind && s.date === (rest.date ?? '') && s.time === (rest.time ?? ''))?.people ?? 0 }))
  return { too_many: full.filter(f => f.hall >= f.fever), too_small: full.filter(f => f.hall < f.fever) }
}
/** own: the times that keep another number for fever, whatever the run's is */
type Changed = PlacesChanged & { own: (At & { kept: number })[] }
const changed = async (db: Db, c: Ctx, id: string): Promise<Changed> => {
  const run = await runById(db, c.orgId, id)
  return { run: await runMarketing(db, run, c.config.practice), ...await tooFull(db, run, c), own: await ownNumbers(db, run, c.now) }
}
/** a date with both sellers, and how many places fever sells wherever nothing else was said: a time with a number of its own does not tell that one */
type BothSellers = CapacityDay & { kept: Record<PlaceKind, number> }
const oneDay = async (c: Ctx, run: RunRow, date: string): Promise<BothSellers> =>
  ({ ...await capacityDay(c.db, run, date, c.now, c.config.practice), kept: { slot: run.kept_slot, day: run.kept_day, open: run.kept_open } })

export const adminPlaceRoutes: Route[] = [
  // with the times that get too full now: the line on today's page leads here
  route('GET', '/api/admin/marketing/runs/:id', 'manager', async (c): Promise<RunMarketing & Omit<Changed, 'run'>> => {
    const { run, ...rest } = await changed(c.db, c, c.params.id)
    return { ...run, ...rest }
  }),
  route('PUT', '/api/admin/marketing/runs/:id', 'manager', async (c): Promise<Changed> => {
    const id = (await runById(c.db, c.orgId, c.params.id)).id
    const b = await c.body(z.object({ announced: z.boolean('use yes or no').optional(), fever: z.object({ slot: zPlaces, day: zPlaces, open: zPlaces }).partial().optional() }))
    if (b.announced === undefined && !KINDS.some(k => b.fever?.[k] !== undefined)) throw bad('nothing', 'say what to change')
    return c.db.tx(async tx => {
      await lockRun(tx, { id, org_id: c.orgId })
      const run = await runById(tx, c.orgId, id), { places } = await runMarketing(tx, run, c.config.practice)
      const next = KINDS.flatMap(kind => { const to = b.fever?.[kind], from = run[`kept_${kind}`]; return to === undefined || to === from ? [] : [{ kind, from, to }] })
      for (const n of next) {
        if (!places[n.kind] && n.to) throw bad('not_sold', `this run does not sell ${n.kind === 'slot' ? 'tickets for an entry time' : KIND[n.kind]}`, { [n.kind]: 'this run does not sell these' })
        const hall = hallOf(run, n.kind)
        if (n.to > hall) refuseTooBig(n.kind, n.kind === 'slot' ? `the hall takes ${hall} at each time` : n.kind === 'day' ? `there are ${hall} day tickets for each day` : `there are ${hall} open tickets`)
      }
      if (next.some(n => n.to < n.from)) {
        const own = new Set((await tx.query<{ at: string }>(sql`select kind || ' ' || date || ' ' || time as at from slots where run_id = ${run.id} and kept is not null`)).map(r => r.at))
        await refuseSoldAlready(tx, run, c, kind => kind, s => (own.has(`${s.kind} ${s.date} ${s.time}`) ? null : next.find(n => n.kind === s.kind)))
      }
      for (const n of next) {
        await keepForFever(tx, run, n.kind, n.to)
        await audit(tx, actorOf(c), 'fever_places.changed', 'run', run.id, { run: run.slug, kind: KIND[n.kind], from: n.from, to: n.to })
      }
      if (b.announced !== undefined && b.announced !== run.announced) {
        if (b.announced && run.status === 'on_sale') throw conflict('on_sale', 'tickets are on sale already, so it is not coming soon any more.')
        if (b.announced && (run.status === 'ended' || runState(run, c.now) === 'ended')) throw conflict('over', 'this exhibition is over, so it is not coming soon any more.')
        if (b.announced && !(await tx.one<{ active: boolean }>(sql`select active from exhibitions where id = ${run.exhibition_id} and org_id = ${c.orgId}`))?.active) throw conflict('switched_off', 'this exhibition is switched off. switch it on first.')
        await tx.run(sql`update runs set announced = ${b.announced} where id = ${run.id} and org_id = ${c.orgId}`)
        await audit(tx, actorOf(c), 'run.announced', 'run', run.id, { run: run.slug, on: b.announced })
      }
      return changed(tx, c, run.id)
    })
  }),
  // seen: the numbers staff had before them when they set them at fever. Without it, the ones that fit now
  route('POST', '/api/admin/marketing/runs/:id/places/agreed', 'manager', async (c): Promise<Changed> => {
    const id = (await runById(c.db, c.orgId, c.params.id)).id
    const b = await c.body(z.object({ kind: zKind, seen: z.array(z.object({ date: zDate.nullable(), time: zTime.nullable(), most: zPlaces })).max(5_000, 'that is too many times').optional() }))
    return c.db.tx(async tx => {
      await lockRun(tx, { id, org_id: c.orgId })
      const run = await runById(tx, c.orgId, id)
      await releaseExpiredHolds(tx, run.id, c.now)
      const set = await agreeWithFever(tx, run, b.kind, c.now, b.seen)
      if (set.length) await audit(tx, actorOf(c), 'fever_places.changed', 'run', run.id, {
        run: run.slug, kind: KIND[b.kind], set_at_fever: set.sort((x, y) => (x.date + x.time < y.date + y.time ? -1 : 1)).slice(0, 40).map(t => `${[t.date && dayWords(t.date), t.time && timeWords(t.time)].filter(Boolean).join(' ')}: ${t.kept}`.replace(/^: /, '')),
        ...(set.length > 40 ? { and_more: set.length - 40 } : {}),
      })
      return changed(tx, c, run.id)
    })
  }),
  // one date with both sellers, and numbers of its own for one time of it. Open tickets have no time: there it is the run's own number for fever, and the date only says which day to answer with
  route('GET', '/api/admin/marketing/runs/:id/places', 'manager', async (c): Promise<BothSellers> => {
    const run = await runById(c.db, c.orgId, c.params.id), date = zDate.safeParse(c.query('date'))
    if (!date.success) throw bad('invalid', 'use a date like 2027-01-15', { date: 'use a date like 2027-01-15' })
    return oneDay(c, run, date.data)
  }),
  route('PUT', '/api/admin/marketing/runs/:id/places', 'manager', async (c): Promise<BothSellers> => {
    const id = (await runById(c.db, c.orgId, c.params.id)).id
    const b = await c.body(z.object({ kind: zKind, date: zDate.nullable(), time: zTime.nullable(), hall: zPlaces.max(1_000_000, 'that is too many').nullable().optional(), fever: zPlaces.nullable() }))
    if (b.kind !== 'open' && !b.date) throw bad('invalid', 'say which day', { date: 'say which day' })
    if (b.kind === 'slot' && !b.time) throw bad('invalid', 'say which entry time', { time: 'say which entry time' })
    if (b.kind === 'open' && typeof b.hall === 'number') throw bad('invalid', 'how many open tickets there are is set in the run\'s details', { hall: 'how many open tickets there are is set in the run\'s details' })
    if (b.kind === 'open' && b.fever === null) throw bad('nothing', 'say what to change')
    const at = { kind: b.kind, date: b.kind === 'open' ? '' : b.date!, time: b.kind === 'slot' ? b.time! : '' }
    const run = await c.db.tx(async tx => {
      await lockRun(tx, { id, org_id: c.orgId })
      const run = await runById(tx, c.orgId, id), row = await checkTime(tx, run, at)
      const own = b.hall === undefined ? row?.hall ?? null : b.hall, hall = own ?? hallOf(run, b.kind), to = b.fever ?? run[`kept_${b.kind}`], from = row?.kept ?? run[`kept_${b.kind}`]
      if (b.fever !== null && to > hall) refuseTooBig('fever', b.kind === 'slot' ? `the hall takes ${hall} at that time` : `there are ${hall} ${KIND[b.kind]}${b.kind === 'day' ? ' for that day' : ''}`)
      await refuseSoldAlready(tx, run, c, () => 'fever', s => (s.kind === at.kind && s.date === at.date && s.time === at.time ? { from, to } : null))
      await setPlaces(tx, run, at, own, b.fever)
      // two numbers can come in one go: each has a line of its own, and only when it is another one now
      const back = 'back to the run\'s own', here = { run: run.slug, ...(b.kind === 'open' ? {} : { date: at.date }), ...(b.kind === 'slot' ? { time: at.time } : {}) }
      if (hall !== (row?.hall ?? hallOf(run, b.kind))) await audit(tx, actorOf(c), 'capacity.changed', 'run', run.id, { ...here, ...(b.kind === 'day' ? { day_tickets: true } : {}), capacity: own ?? back })
      if (to !== from) await audit(tx, actorOf(c), 'fever_places.changed', 'run', run.id, { ...here, ...(b.kind === 'slot' ? {} : { kind: KIND[b.kind] }), ...(b.kind === 'open' ? { from, to } : { fever: b.fever ?? back }) })
      return runById(tx, c.orgId, id)
    })
    return oneDay(c, run, b.date ?? todayIn(run.timezone, c.now))
  }),
  route('GET', '/api/admin/marketing/today', 'manager', (c): Promise<MarketingToday> => marketingToday(c.db, c.orgId, c.now, { practice: c.config.practice, feed: !!c.config.fever })),
]
