import type { MarketingLine, MarketingToday, PlaceKind, PlacesConflict, RunMarketing } from '../../shared/api-marketing'
import { clock } from '../../shared/format'
import { sql, type Db, type Sql } from '../db/index'
import { newId } from '../lib/ids'
import { addDays, minutesOf, todayIn, utcToZoned } from '../lib/tz'
import { allRuns, hallOf, hoursOn, releaseExpiredHolds, runState, slotTimesOn, type RunRow } from './catalog'
import { companyFacts } from './marketing'

// Two sellers, one hall. Each has places of its own, so nobody has to ask what the other sold a minute ago: runs.kept_* says how many places fever sells.
// slots.capacity_override stays what it always was, how many WE may sell at one time, so nothing that sells has to change (capacityOf in catalog.ts).
// For a time with numbers of its own, slots.hall says how many people come in and slots.kept how many of them fever sells (empty: as the run).
// Whenever one of the numbers changes, capacity_override is worked out again from them.

/** the hall a time "s" has of its own, else null. In rows from before there was a column for it, what we sell says it: that was all of it */
export const OWN_HALL = sql`coalesce(s.hall, case when s.kept is null then s.capacity_override end)`
/** the numbers that hold now at a time "s" of its run "r": how many people come in, and how many of them fever sells */
const HALL = sql`coalesce(${OWN_HALL}, case s.kind when 'slot' then r.slot_capacity when 'day' then coalesce(r.day_capacity, 0) else coalesce(r.open_capacity, 0) end)`
const FEVER = sql`coalesce(s.kept, case s.kind when 'slot' then r.kept_slot when 'day' then r.kept_day else r.kept_open end)`
const KEPT_COLUMN: Record<PlaceKind, Sql> = { slot: sql`kept_slot`, day: sql`kept_day`, open: sql`kept_open` }

export interface At { kind: PlaceKind; date: string; time: string }
type Here = { date: string; time: string }
/** what the clock at each run's venue says */
const clocks = (runs: RunRow[], now: Date): Map<string, Here> => new Map(runs.map(r => [r.id, utcToZoned(now, r.timezone)]))
/** an entry time is over when the next one begins, a day at midnight, open tickets with the run: all by the venue's own clock */
const isOver = (run: RunRow, at: At, here: Here): boolean =>
  at.kind === 'open' ? here.date > run.ends_on : at.date < here.date || (at.kind === 'slot' && at.date === here.date && minutesOf(at.time) + run.slot_minutes <= minutesOf(here.time))
/** the opening hours still have it. Times that were changed once stay in the table for ever */
const isOffered = (run: RunRow, at: At): boolean => at.kind === 'open' || (at.kind === 'day' ? hoursOn(run, at.date).length > 0 : slotTimesOn(run, at.date).includes(at.time))

/** holds a run's numbers still until the transaction is over. A sale never waits for it: it only asks that the run stays there */
export const lockRun = (tx: Db, run: Pick<RunRow, 'id' | 'org_id'>) => tx.run(sql`select id from runs where id = ${run.id} and org_id = ${run.org_id} for no key update`)

/** how many places fever sells at every time that has no number of its own. Call it in a transaction, with the run locked */
export async function keepForFever(tx: Db, run: Pick<RunRow, 'id' | 'org_id'>, kind: PlaceKind, places: number): Promise<void> {
  await tx.run(sql`update runs set ${KEPT_COLUMN[kind]} = ${places} where id = ${run.id} and org_id = ${run.org_id}`)
  await tx.run(sql`update slots s set hall = ${OWN_HALL}, capacity_override = greatest(0, ${OWN_HALL} - ${places}::int)
    where s.run_id = ${run.id} and s.kind = ${kind} and s.kept is null and s.capacity_override is not null`)
}

/**
 * The hall of the whole run has this size now. A time for which only fever's number was set goes along, up and down, and one with a hall of its own stays as it is. Without this we would
 * go on selling there what was left of the old hall, and both sellers would sell the difference. Call it in a transaction, with the run locked
 */
export async function followHall(tx: Db, run: Pick<RunRow, 'id'>, kind: 'slot' | 'day', hall: number): Promise<void> {
  await tx.run(sql`update slots set capacity_override = greatest(0, ${hall}::int - kept) where run_id = ${run.id} and kind = ${kind} and kept is not null and hall is null`)
}

export interface Clash extends Omit<PlacesConflict, 'sold'> { run_id: string }
/**
 * Times to come where the hall gets too full when fever sells all its places, and times whose hall is smaller than fever's part.
 * over: how many people too many. most: the most fever may still sell there.
 */
export async function clashes(db: Db, runs: RunRow[], now: Date): Promise<Clash[]> {
  if (!runs.length) return []
  const rows = await db.query<At & { run_id: string; taken: number; hall: number; fever: number }>(sql`
    select s.run_id, s.kind, s.date, s.time, s.sold + s.held as taken, ${HALL} as hall, ${FEVER} as fever from slots s join runs r on r.id = s.run_id
    where s.run_id in ${sql.in(runs.map(r => r.id))} and ${FEVER} > 0 and s.sold + s.held + ${FEVER} > ${HALL} order by s.date, s.time, s.kind`)
  const here = clocks(runs, now)
  return rows.flatMap(r => {
    const run = runs.find(x => x.id === r.run_id)!
    if (!hallOf(run, r.kind) || isOver(run, r, here.get(run.id)!) || (!r.taken && !isOffered(run, r))) return []
    return [{ run_id: r.run_id, kind: r.kind, date: r.date || null, time: r.time || null, over: r.taken + r.fever - r.hall, most: Math.max(0, r.hall - r.taken), hall: r.hall, fever: r.fever }]
  })
}

/**
 * Staff have set the smaller numbers at fever: write them down here for exactly those times. seen: the numbers they had before them, which is what fever sells there now; without it,
 * the ones that fit now. Our own sales cannot have grown there meanwhile, because nothing is left for us, and a number is only ever made smaller here.
 */
export async function agreeWithFever(tx: Db, run: RunRow, kind: PlaceKind, now: Date, seen?: Pick<PlacesConflict, 'date' | 'time' | 'most'>[]): Promise<{ date: string; time: string; kept: number }[]> {
  const list = seen ?? (await clashes(tx, [run], now)).filter(c => c.kind === kind)
  if (!list.length) return []
  if (kind === 'open') {
    if (list[0].most >= run.kept_open) return []
    await keepForFever(tx, run, 'open', list[0].most)
    return [{ date: '', time: '', kept: list[0].most }]
  }
  return tx.query(sql`with n (date, time, most) as (values ${sql.rows(list.map(t => [t.date ?? '', t.time ?? '', sql`${t.most}::int`]))})
    update slots s set hall = ${OWN_HALL}, kept = n.most, capacity_override = greatest(0, ${HALL} - n.most)
    from runs r, n where r.id = s.run_id and s.run_id = ${run.id} and s.kind = ${kind} and s.date = n.date and s.time = n.time and n.most < ${FEVER} returning s.date, s.time, s.kept`)
}

/**
 * Numbers of its own for one time. hall: how many people come in, fever: how many of them fever sells; null = as the run. Both null: back to the run's. Call it in a transaction.
 * Open tickets belong to no time, so there the run's own number changes: one beside it would leave the number on the run's tab without any effect.
 */
export async function setPlaces(tx: Db, run: Pick<RunRow, 'id' | 'org_id'>, at: At, hall: number | null, fever: number | null): Promise<void> {
  if (at.kind === 'open') return fever === null ? undefined : keepForFever(tx, run, 'open', fever)
  // worked out from the run's numbers as they are now, and nobody changes them until this is saved: from old ones it could sell places that have become fever's
  const own = await tx.one<Parameters<typeof hallOf>[0] & Pick<RunRow, 'kept_slot' | 'kept_day' | 'kept_open'>>(sql`
    select slot_capacity, day_capacity, open_capacity, kept_slot, kept_day, kept_open from runs where id = ${run.id} and org_id = ${run.org_id} for share`)
  if (!own) return
  const ours = hall === null && fever === null ? null : Math.max(0, (hall ?? hallOf(own, at.kind)) - (fever ?? own[`kept_${at.kind}`]))
  await tx.run(sql`insert into slots (id, run_id, kind, date, time, hall, kept, capacity_override) values (${newId('slt')}, ${run.id}, ${at.kind}, ${at.date}, ${at.time}, ${hall}, ${fever}, ${ours})
    on conflict (run_id, kind, date, time) do update set hall = excluded.hall, kept = excluded.kept, capacity_override = excluded.capacity_override`)
}

/** times to come for which fever has another number than the run's. It was set for just that time, so it does not follow when the run's changes */
export async function ownNumbers(db: Db, run: RunRow, now: Date): Promise<(At & { kept: number })[]> {
  const rows = await db.query<At & { kept: number }>(sql`select kind, date, time, kept from slots where run_id = ${run.id} and kept is not null order by date, time`), here = utcToZoned(now, run.timezone)
  return rows.filter(r => r.kept !== run[`kept_${r.kind}`] && hallOf(run, r.kind) && isOffered(run, r) && !isOver(run, r, here))
}

// ---- what fever has sold ----

/**
 * Which of fever's sales count, for an event "w" and its orders "o". With practice mode off the invented ones are gone.
 * In practice mode they give way as soon as there is a real sale for the same exhibition: the two are never added up. 'examples': only the invented ones, for a page that shows them by themselves.
 */
const counted = (practice: boolean | 'examples'): Sql => (practice === 'examples' ? sql`and o.is_example` : practice
  ? sql`and (not o.is_example or not exists (select 1 from fever_shows rw join fever_orders ro on ro.show_id = rw.id where rw.org_id = w.org_id and rw.run_id is not distinct from w.run_id and not rw.ignored and not ro.is_example))`
  : sql`and not o.is_example`)

/** the runs that sell tickets for an entry time. One without any ticket type yet will */
async function withEntryTimes(db: Db, runs: RunRow[]): Promise<Set<string>> {
  const types = await db.query<{ run_id: string; access: string; active: boolean }>(sql`select distinct run_id, access, active from ticket_types where run_id in ${sql.in(runs.map(r => r.id))}`)
  return new Set(runs.filter(run => {
    const all = types.filter(t => t.run_id === run.id), now = all.filter(t => t.active)
    return !all.length || run.kept_slot > 0 || (now.length ? now : all).some(t => t.access === 'timed')
  }).map(r => r.id))
}

export interface FeverSold extends At { run_id: string; people: number }
/**
 * How many people fever has sold tickets to, each put where their place is: at our latest entry time before theirs, because fever may sell a time that we do not have; with the day
 * tickets, when fever told only a day; with the open tickets, when it told none. A run without entry times has only days or open tickets, so there the time fever tells says nothing.
 * A ticket counts one person until somebody has said how many it lets in.
 */
export async function feverSold(db: Db, runs: RunRow[], days: { from: string; to?: string }, practice: boolean | 'examples'): Promise<FeverSold[]> {
  if (!runs.length) return []
  const rows = await db.query<{ run_id: string; date: string; time: string; people: number }>(sql`
    select w.run_id, coalesce(t.visit_date, '') as date, coalesce(t.visit_time, '') as time, sum(t.qty * coalesce((w.people->>t.name)::int, 1))::int as people
    from fever_shows w join fever_orders o on o.show_id = w.id join fever_tickets t on t.order_id = o.id
    where w.org_id = ${runs[0].org_id} and w.run_id in ${sql.in(runs.map(r => r.id))} and not w.ignored ${counted(practice)} and t.kind = 'ticket' and t.state in ('valid', 'used')
      and (t.visit_date is null or (t.visit_date >= ${days.from} ${days.to ? sql`and t.visit_date <= ${days.to}` : sql``})) group by 1, 2, 3`)
  if (!rows.length) return []
  const timed = await withEntryTimes(db, runs), out = new Map<string, FeverSold>()
  for (const r of rows) {
    const run = runs.find(x => x.id === r.run_id)!
    let at: At = { kind: 'open', date: '', time: '' }
    if (r.date && timed.has(run.id) && r.time) {
      const times = slotTimesOn(run, r.date)
      at = { kind: 'slot', date: r.date, time: times.filter(t => t <= r.time).pop() ?? times[0] ?? r.time }
    } else if (r.date && (timed.has(run.id) || run.day_capacity != null)) at = { kind: 'day', date: r.date, time: '' }
    const key = `${run.id} ${at.kind} ${at.date} ${at.time}`, had = out.get(key)
    if (had) had.people += r.people
    else out.set(key, { run_id: run.id, ...at, people: r.people })
  }
  return [...out.values()].sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1))
}

/** the same for times to come only */
export async function soldAhead(db: Db, runs: RunRow[], now: Date, practice: boolean): Promise<FeverSold[]> {
  const here = clocks(runs, now), from = [...here.values()].map(h => h.date).sort()[0]
  return (await feverSold(db, runs, { from }, practice)).filter(s => !isOver(runs.find(r => r.id === s.run_id)!, s, here.get(s.run_id)!))
}

/** how many places fever sells at one time: the number that was set for it, else the run's */
type KeptAt = (run: RunRow, at: At) => number
export async function keptNow(db: Db, runs: RunRow[]): Promise<KeptAt> {
  const own = await db.query<At & { run_id: string; kept: number }>(sql`select run_id, kind, date, time, kept from slots where run_id in ${sql.in(runs.map(r => r.id))} and kept is not null`)
  const ownAt = new Map(own.map(o => [`${o.run_id} ${o.kind} ${o.date} ${o.time}`, o.kept]))
  return (run, at) => ownAt.get(`${run.id} ${at.kind} ${at.date} ${at.time}`) ?? run[`kept_${at.kind}`]
}

export interface Short extends At { run: RunRow; sold: number; /** places kept for fever then */ kept: number; /** the exhibition is not open then */ closed: boolean }
/**
 * Times to come for which fever has sold more tickets than places are kept for it, the next one first, whatever the reason was: another number set at fever, or a sale in the same
 * second as a change. sold: what feverSold says about these runs from today on. keptAt: the numbers as they would be after a change, to ask before it is saved.
 */
export async function soldTooMany(db: Db, runs: RunRow[], now: Date, sold: FeverSold[], keptAt?: KeptAt): Promise<Short[]> {
  if (!sold.length) return []
  const places = keptAt ?? await keptNow(db, runs), here = clocks(runs, now)
  return sold.flatMap((s): Short[] => {
    const run = runs.find(r => r.id === s.run_id), at: At = { kind: s.kind, date: s.date, time: s.time }
    if (!run || isOver(run, at, here.get(run.id)!)) return []
    const closed = s.kind !== 'open' && !hoursOn(run, s.date).length
    let people = s.people, kept = places(run, at)
    if (s.kind === 'open' && run.open_capacity == null && (run.kept_slot || run.kept_day)) return []   // tickets without a day, in a run that has none: the day's page shows them
    if (s.kind === 'day' && run.day_capacity == null) {
      // fever told a day and no time, in a run that has no day tickets: everybody of that day is held against all that is kept on it
      people = sold.reduce((n, x) => n + (x.run_id === run.id && x.date === s.date ? x.people : 0), 0)
      kept = slotTimesOn(run, s.date).reduce((n, time) => n + places(run, { kind: 'slot', date: s.date, time }), 0)
    }
    return people > kept || closed ? [{ run, ...at, sold: people, kept, closed }] : []
  })
}

export interface Crowd extends At { run: RunRow; /** how many people too many */ over: number }
/** Times to come for which more people have tickets than the hall takes, ours and fever's together, the next one first. Whatever anybody sells from now on, somebody has to move. sold: as above */
export async function crowded(db: Db, runs: RunRow[], now: Date, sold: FeverSold[]): Promise<Crowd[]> {
  const here = clocks(runs, now), ahead = sold.flatMap(s => { const run = runs.find(r => r.id === s.run_id); return run && hallOf(run, s.kind) && !isOver(run, s, here.get(run.id)!) ? [{ ...s, run }] : [] })
  if (!ahead.length) return []
  const rows = await db.query<At & { run_id: string; taken: number; hall: number }>(sql`
    select s.run_id, s.kind, s.date, s.time, s.sold + s.held as taken, ${HALL} as hall from slots s join runs r on r.id = s.run_id
    where s.run_id in ${sql.in([...new Set(ahead.map(s => s.run_id))])} and s.date in ${sql.in([...new Set(ahead.map(s => s.date))])}`)
  const ours = new Map(rows.map(r => [`${r.run_id} ${r.kind} ${r.date} ${r.time}`, r]))
  return ahead.flatMap(({ run, people, kind, date, time }) => {
    const row = ours.get(`${run.id} ${kind} ${date} ${time}`), over = people + (row?.taken ?? 0) - (row?.hall ?? hallOf(run, kind))
    return over > 0 ? [{ run, kind, date, time, over }] : []
  })
}

// ---- one run: the tab "guests and fever" ----

export async function runMarketing(db: Db, run: RunRow, practice: boolean): Promise<RunMarketing> {
  const timed = await withEntryTimes(db, [run])
  const [event, waiting] = await Promise.all([
    db.one(sql`select 1 as yes from fever_shows w where w.org_id = ${run.org_id} and w.run_id = ${run.id} and not w.ignored ${practice ? sql`` : sql`and not w.is_example`} limit 1`),
    db.one<{ n: number }>(sql`select count(*)::int as n from waiting w where w.org_id = ${run.org_id} and w.run_id = ${run.id} and ${stillWaiting(practice)}`),
  ])
  const part = (kind: PlaceKind) => ({ hall: hallOf(run, kind), fever: run[`kept_${kind}`] })
  return {
    run_id: run.id, status: run.status, announced: run.announced, fever_sells: !!event, waiting: waiting?.n ?? 0,
    places: { slot: timed.has(run.id) ? part('slot') : null, day: run.day_capacity == null ? null : part('day'), open: run.open_capacity == null ? null : part('open') },
  }
}
/** people "w" who left their address and have not been told yet. Those of practice mode and real ones are never counted together */
const stillWaiting = (practice: boolean): Sql => sql`w.told_at is null and w.stopped_at is null and w.practice = ${practice} ${practice ? sql`` : sql`and not w.is_example`}`

// ---- today ----

/** "3 january" */
export const dayWords = (date: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)).toLowerCase()
export const timeWords = (time: string): string => clock(time, 'en')
/** the examples say what they are wherever their name stands */
const nameOf = (run: RunRow): string => `${run.short}, ${run.city}${run.is_example ? ' (example)' : ''}`.toLowerCase()
const count = (n: number, one: string, more = one + 's'): string => `${n} ${n === 1 ? one : more}`
const HOUR = 3_600_000


/** what somebody has to know about guests and fever today. feed: fever's name and password are set. Each line stands there as long as it is true, the worst one first */
export async function marketingToday(db: Db, orgId: string, now: Date, o: { practice: boolean; feed: boolean }): Promise<MarketingToday> {
  const here = (await allRuns(db, orgId)).filter(r => (r.status === 'on_sale' || r.status === 'paused') && runState(r, now) !== 'ended')
  const today = new Map(here.map(r => [r.id, todayIn(r.timezone, now)]))
  const [events, sold, waiting, feed, file, facts] = await Promise.all([
    db.query<{ run_id: string | null; is_example: boolean; events: number; orders: number; got: Date | null; by_feed: boolean }>(sql`
      select w.run_id, o.is_example, count(distinct w.id)::int as events, count(*) filter (where o.first_id is null and o.lines > 0)::int as orders, max(o.got) as got, bool_or(o.via = 'feed') as by_feed
      from fever_shows w join fever_orders o on o.show_id = w.id where w.org_id = ${orgId} and not w.ignored ${counted(o.practice)} group by w.run_id, o.is_example`),
    feverSold(db, here, { from: [...today.values()].sort()[0] }, o.practice),
    db.query<{ run_id: string; n: number }>(sql`select w.run_id, count(*)::int as n from waiting w where w.org_id = ${orgId} and ${stillWaiting(o.practice)} group by w.run_id`),
    db.one<{ last_ok_at: Date | null; last_error: string | null }>(sql`select last_ok_at, last_error from fever_feed where org_id = ${orgId}`),
    db.one<{ at: Date | null }>(sql`select max(coalesce(finished_at, created_at)) as at from fever_files where org_id = ${orgId} and not is_example`),
    o.practice ? null : companyFacts(db, orgId),
  ])
  const short = await soldTooMany(db, here, now, sold), look = () => Promise.all([crowded(db, here, now, sold), clashes(db, here, now)])
  let [many, full] = await look()
  // an order that was started and never paid for keeps nobody from a place: only asked where it would make a difference
  const unsure = new Set([...many.map(m => m.run.id), ...full.map(c => c.run_id)])
  for (const id of unsure) await releaseExpiredHolds(db, id, now)
  if (unsure.size) [many, full] = await look()

  const lines: MarketingLine[] = []
  const ask = (text: string, to: string) => { lines.push({ text, to, tone: 'ask' }) }, info = (text: string, to: string) => { lines.push({ text, to, tone: 'info' }) }
  /** "for 2 pm tomorrow", "for 3 january" */
  const forWhen = (s: Pick<Short, 'run' | 'kind' | 'date' | 'time'>): string => {
    const now0 = today.get(s.run.id)!, day = s.date === now0 ? 'today' : s.date === addDays(now0, 1) ? 'tomorrow' : dayWords(s.date)
    return s.kind === 'slot' ? `for ${timeWords(s.time)} ${/^\d/.test(day) ? 'on ' : ''}${day}` : `for ${day}`
  }
  const when = (s: Short): string => (s.kind === 'open' ? ' open tickets' : `${s.kind === 'day' && s.run.day_capacity != null ? ' day tickets' : ''} ${forWhen(s)}`)
  const andMore = (n: number): string => (n ? ` · and at ${count(n, 'more time')}` : ''), dayOf = (s: Pick<Short, 'run' | 'date'>): string => `/admin/runs/${s.run.id}/capacity${s.date ? `?date=${s.date}` : ''}`
  for (const run of here) {
    const [first, ...more] = many.filter(m => m.run.id === run.id)
    if (first) ask(`there ${first.over === 1 ? 'is' : 'are'} ${count(first.over, 'person', 'people')} too many ${first.kind === 'open' ? 'with open tickets' : forWhen(first)} at ${nameOf(run)}${andMore(more.length)}`, dayOf(first))
  }
  // where a run keeps nothing at all for fever, that is the thing to say, and not the first time it shows at
  const none = (s: Short) => !s.closed && !s.kept && !s.run[`kept_${s.kind}`]
  for (const run of here) {
    const [first, ...more] = short.filter(s => s.run.id === run.id && !none(s))
    if (!first) continue
    const why = first.closed ? 'the exhibition is closed then' : first.kept ? `only ${count(first.kept, 'place is', 'places are')} kept` : 'no places are kept'
    ask(`fever has sold ${first.sold}${when(first)} at ${nameOf(run)}, and ${why}${andMore(more.length)}`, dayOf(first))
  }
  for (const run of here) {
    const mine = full.filter(c => c.run_id === run.id), times = mine.filter(c => c.kind === 'slot').length, days = mine.filter(c => c.kind === 'day').length
    if (mine.length) ask(`${nameOf(run)} gets too full${[times ? ` at ${count(times, 'time')}` : '', days ? ` on ${count(days, 'day')}` : ''].filter(Boolean).join(' and')} if fever sells all its places`, `/admin/runs/${run.id}/marketing`)
  }
  for (const run of here) {
    const kinds = new Set(short.filter(s => s.run.id === run.id && none(s)).map(s => s.kind))
    if (!kinds.size) continue
    const what = run.kept_slot + run.kept_day + run.kept_open === 0 ? null : [...kinds].map(k => ({ slot: 'tickets with an entry time', day: 'day tickets', open: 'open tickets' })[k]).join(' and ')
    ask(`fever sells ${what ? `${what} for ` : ''}${nameOf(run)}, and no places are kept for ${what ? 'them' : 'it'}`, `/admin/runs/${run.id}/marketing`)
  }
  for (const e of events.filter(e => !e.run_id && e.orders)) ask(`${count(e.events, 'fever event')}${e.is_example ? ' (example)' : ''} ${e.events === 1 ? 'has' : 'have'} no exhibition yet · ${count(e.orders, 'order is', 'orders are')} waiting`, '/admin/fever')
  if (o.feed && feed?.last_error === 'login') ask('fever did not accept our name and password', '/admin/fever')
  // only while fever still sells something for us, and never about the invented file, which nobody brings up to date
  const selling = events.some(e => !e.is_example && (!e.run_id || here.some(r => r.id === e.run_id)))
  const since = o.feed ? feed?.last_ok_at : file?.at, old = since ? Math.floor((now.getTime() - new Date(since).getTime()) / (24 * HOUR)) : 0
  if (selling && old >= (o.feed ? 2 : 8)) info(`fever's figures are ${old} days old`, '/admin/fever')
  for (const run of here.filter(r => r.status === 'on_sale')) {
    const n = waiting.find(w => w.run_id === run.id)?.n
    if (n) ask(`tickets for ${nameOf(run)} are on sale · ${count(n, 'person is', 'people are')} waiting to be told`, '/admin/news')
  }
  if (facts) {
    const missing = [facts.postal_address ? '' : 'the company\'s address', facts.support_email ? '' : 'the support email', facts.privacy_url ? '' : 'the privacy page'].filter(Boolean), last = missing.pop()
    if (last) info(`guests cannot ask for news yet: ${missing.length ? `${missing.join(', ')} and ${last} are` : `${last} is`} missing`, '/admin/settings')
  }

  return {
    lines, ask_fever: o.feed && feed?.last_error !== 'login' && !(feed?.last_ok_at && now.getTime() - new Date(feed.last_ok_at).getTime() < HOUR),
    runs: here.flatMap(run => {
      const event = events.find(e => e.run_id === run.id), kept = run.kept_slot || null, kept_day = run.kept_day || null
      if (!event && !kept && !kept_day) return []
      // the feed that had nothing new for this run has told us so all the same
      const got = [event?.got, event?.by_feed && o.feed ? feed?.last_ok_at : null].filter(d => d != null).map(d => new Date(d).toISOString()).sort().pop() ?? null
      return [{ run_id: run.id, people: sold.reduce((n, s) => n + (s.run_id === run.id && s.date === today.get(run.id) ? s.people : 0), 0), got, kept, kept_day }]
    }),
  }
}
