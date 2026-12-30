import { cityRank, cityWords, each, isListed, stays, tickets, type CityState, type NextDays, type ShowCity, type ShowLine, type ShowsReport } from '../../shared/all-shows'
import type { Access } from '../../shared/api'
import type { PlaceKind, Seller } from '../../shared/api-marketing'
import type { Config } from '../config'
import { sql, type Db } from '../db/index'
import { addDays, daysBetween, todayIn } from '../lib/tz'
import { allRuns, capacityOf, hallOf, hoursOn, isComing, isOver, runState, slotTimesOn, type RunRow } from './catalog'
import { feverSold, OWN_HALL } from './places'
import { money, n, toCsv, type Cell, type Scope } from './reports'
import { feverNotes, feverState, sourceParts, sourceScope, whichSales, type Which } from './sources'

// All shows side by side. What was sold comes from the same statements as "where sales came from" (sourceParts), so the two pages can never disagree.

/** today, and the 13 days after it */
const NEXT_DAYS = 14

function stateOf(run: RunRow, now: Date): CityState {
  if (isOver(run, now)) return 'ended'
  if (isComing(run, now)) return 'coming'
  if (run.status !== 'on_sale') return run.status === 'paused' ? 'paused' : 'draft'
  return runState(run, now) === 'open' ? 'now' : 'soon'
}

// ---- places ----

interface Taken { kind: PlaceKind; time: string; override: number | null; hall: number | null; kept: number | null; closed: boolean; sold: number; /** with a ticket of fever's */ people: number }
const ACCESS: Record<PlaceKind, Access> = { slot: 'timed', day: 'day', open: 'open' }

/**
 * Who is booked in the next days and how many places there are then, by the same rules as the shop and the page "today". A time that is closed, or that the opening hours do not have
 * any more, takes nobody new: it counts with the people it holds. Where more people come than there are places, there are as many places as people.
 */
async function nextDays(db: Db, runs: RunRow[], s: Scope, seller: Seller, which: Which): Promise<(run: RunRow) => NextDays | null> {
  const today = new Map(runs.map(r => [r.id, todayIn(r.timezone, s.now)])), days = [...today.values()].sort()
  if (!days.length) return () => null
  const ids = sql.in(runs.map(r => r.id)), from = days[0], to = addDays(days[days.length - 1], NEXT_DAYS - 1)
  // a place holds whoever has a ticket for it, practised or real. In practice mode only the kind that was asked for is counted; once it is off, the others hold none any more
  const others = sql`left join (select t.slot_id, sum(t.admits)::int as n from tickets t join orders o on o.id = t.order_id and o.practice <> ${which === 'practice'}
      where t.org_id = ${s.orgId} and t.run_id in ${ids} and t.slot_id is not null and t.status <> 'void' and (t.visit_date is null or t.visit_date between ${from} and ${to}) group by t.slot_id) x on x.slot_id = s.id`
  const [slots, types, fever] = await Promise.all([
    db.query<Omit<Taken, 'people'> & { run_id: string; date: string }>(sql`select s.run_id, s.kind, s.date, s.time, s.capacity_override as override, ${OWN_HALL} as hall, s.kept, s.closed,
        ${s.practice ? sql`greatest(0, s.sold - coalesce(x.n, 0))` : sql`s.sold`} as sold from slots s ${s.practice ? others : sql``}
      where s.run_id in ${ids} and (s.kind = 'open' or (s.date >= ${from} and s.date <= ${to}))`),
    db.query<{ run_id: string; access: Access }>(sql`select distinct run_id, access from ticket_types where org_id = ${s.orgId} and run_id in ${ids} and active`),
    seller === 'ours' ? [] : feverSold(db, runs, { from, to }, which === 'practice' && 'examples'),
  ])
  const sells = new Set(types.map(t => `${t.run_id} ${t.access}`)), found = new Map<string, Map<string, Taken>>()
  const at = (run: string, date: string): Map<string, Taken> => { let m = found.get(`${run} ${date}`); if (!m) found.set(`${run} ${date}`, m = new Map()); return m }
  for (const { run_id, date, ...x } of slots) at(run_id, date).set(`${x.kind} ${x.time}`, { ...x, people: 0 })
  for (const f of fever) {
    const day = at(f.run_id, f.date), key = `${f.kind} ${f.time}`, had = day.get(key)
    if (had) had.people += f.people
    else day.set(key, { kind: f.kind, time: f.time, override: null, hall: null, kept: null, closed: false, sold: 0, people: f.people })
  }

  return run => {
    /** one time, one day's day tickets, or the open tickets: who has a ticket, and how many there may be. offered: it can be booked at all */
    const count = (kind: PlaceKind, offered: boolean, t: Taken | undefined) => {
      const mine = seller === 'fever' || !sells.has(`${run.id} ${ACCESS[kind]}`) ? 0 : t?.override ?? capacityOf(run, kind)
      const theirs = seller === 'ours' ? 0 : Math.min(t?.kept ?? run[`kept_${kind}`], t?.hall ?? hallOf(run, kind))
      return { ours: seller === 'fever' ? 0 : t?.sold ?? 0, fever: t?.people ?? 0, room: offered && !t?.closed ? mine + theirs : 0 }
    }
    let ours = 0, fever = 0, places = 0, rooms = 0
    for (let i = 0; i < NEXT_DAYS; i++) {
      const date = addDays(today.get(run.id)!, i), taken = found.get(`${run.id} ${date}`), open = hoursOn(run, date).length > 0
      const offered = new Set<string>(slotTimesOn(run, date).map(time => `slot ${time}`))
      if (open && run.day_capacity) offered.add('day ')
      let free = 0, anyTime = 0
      for (const key of new Set([...offered, ...(taken?.keys() ?? [])])) {
        const kind = key.startsWith('day') ? 'day' : 'slot', x = count(kind, offered.has(key), taken?.get(key)), booked = x.ours + x.fever
        ours += x.ours; fever += x.fever; rooms += x.room
        // fever told a day and no time, and the run has no day tickets: these people take any place that is free that day
        if (kind === 'day' && open && run.day_capacity == null) { places += x.ours; anyTime += x.fever; continue }
        places += Math.max(x.room, booked); free += Math.max(0, x.room - booked)
      }
      places += Math.max(0, anyTime - free)
    }
    const o = count('open', run.open_capacity != null, found.get(`${run.id} `)?.get('open ')), withOpen = o.ours + o.fever
    if (!places && !withOpen && !o.room) return null
    return {
      ours, fever, places: seller === 'fever' && !rooms ? null : places,
      open: withOpen || o.room ? { ours: o.ours, fever: o.fever, places: o.room ? Math.max(o.room, withOpen) : null } : null,
    }
  }
}

// ---- the report ----

export async function showsReport(db: Db, s: Scope, seller: Seller, asked: Which | undefined, config: Pick<Config, 'fever'>): Promise<ShowsReport> {
  const [{ which, both }, runs] = await Promise.all([whichSales(db, s.orgId, s.practice, asked), allRuns(db, s.orgId)]), practice = which === 'practice'
  const scope = sourceScope(s, seller, practice, null), days = runs.map(r => todayIn(r.timezone, s.now)).sort()
  // a day that has not begun at a venue has no sales yet: setting it against a whole one would make every show look worse. So each city is compared by the days it has had
  const had = new Map(runs.map(r => { const today = todayIn(r.timezone, s.now); return [r.id, Math.max(0, daysBetween(s.from, today < s.to ? today : s.to) + 1)] }))
  const [parts, shop, places, notes, fever, ...before] = await Promise.all([
    sourceParts(db, scope),
    db.query<{ run_id: string }>(sql`select distinct run_id from ticket_types where org_id = ${s.orgId} and active and online`),
    nextDays(db, runs, s, seller, which), feverNotes(db, scope), feverState(db, s, practice, !!config.fever),
    // each length is asked of its own venues only, so that two of them take no longer than one
    ...[...new Set(had.values())].filter(n => n > 0).map(n => sourceParts(db, { ...scope, runs: runs.filter(r => had.get(r.id) === n).map(r => r.id), days: { from: addDays(s.from, -n), to: addDays(s.from, -1) } })),
  ])

  const online = new Set(shop.map(t => t.run_id)), cities = new Map<string, ShowCity>(), shows = new Map<string, ShowLine>()
  for (const run of runs) {
    const state = stateOf(run, s.now), next = state === 'ended' ? null : places(run), waits = state === 'draft' || state === 'coming'
    const city: ShowCity = {
      run_id: run.id, city: run.city, venue: run.venue_name, currency: run.currency, is_example: run.is_example, state, can_buy: (state === 'now' || state === 'soon') && online.has(run.id),
      starts_on: run.starts_on, ends_on: run.ends_on, ours: 0, fever: 0, before: had.get(run.id) ? 0 : null, money: [],
      // nobody can fill the places of a show that is not on sale yet
      next: next && waits && !next.ours && !next.fever && !next.open?.ours && !next.open?.fever ? null : next,
    }
    cities.set(run.id, city)
    const show = shows.get(run.exhibition_id)
    if (show) show.cities.push(city)
    else shows.set(run.exhibition_id, { id: run.exhibition_id, name: run.name, short: run.short, cities: [city] })
  }
  for (const p of parts) {
    // somebody may have made a run after we read which there are: it is on the page the next time
    const c = cities.get(p.run_id)
    if (!c) continue
    c[p.seller] += p.tickets
    let m = c.money.find(x => x.currency === p.currency)
    if (!m) c.money.push(m = { currency: p.currency, ours: 0, fever: 0, taken: 0, back: 0, tickets: 0 })
    m[p.seller] += p.taken - p.back; m.taken += p.taken; m.back += p.back; m.tickets += p.tickets - p.untold
  }
  for (const p of before.flat()) cities.get(p.run_id)!.before! += p.tickets
  for (const c of cities.values()) {
    // fever's orders in another currency than the exhibition's are tickets without money: there is nothing to show in that currency
    c.money = c.money.filter(m => m.currency === c.currency || m.taken || m.back).sort((a, b) => +(b.currency === c.currency) - +(a.currency === c.currency) || a.currency.localeCompare(b.currency))
  }
  for (const show of shows.values()) show.cities.sort((a, b) => cityRank(a) - cityRank(b) || a.starts_on.localeCompare(b.starts_on) || a.city.localeCompare(b.city))
  return {
    range: { from: s.from, to: s.to }, today: { first: days[0] ?? todayIn('UTC', s.now), last: days[days.length - 1] ?? todayIn('UTC', s.now) },
    sellers: seller, which, both, practice: s.practice, shows: [...shows.values()], fever, without_amount: notes.reduce((sum, x) => sum + x.without_amount, 0),
  }
}

/** the same as a file: one row for each city, so that every column can be added up within a currency. A city with money in a second currency has a second row for it, with nothing else in it */
export async function showsCsv(db: Db, s: Scope, seller: Seller, asked: Which | undefined, everything: boolean): Promise<{ filename: string; text: string }> {
  const r = await showsReport(db, s, seller, asked, { fever: null }), rows: Cell[][] = []
  for (const show of r.shows) {
    for (const c of show.cities.filter(c => everything || isListed(c))) {
      const [own, ...more] = c.money.some(m => m.currency === c.currency) ? c.money : [undefined, ...c.money], d = c.next, per = each(own)
      const cash = (m: typeof own, currency: string): Cell[] => [money(m?.taken ?? 0, currency), money(m?.back ?? 0, currency), money(m ? stays(m) : 0, currency)]
      rows.push([
        show.name, c.city, c.venue, cityWords(c, r.today.last), c.starts_on, c.ends_on, n(tickets(c)), n(c.ours), n(c.fever), c.before === null ? '' : n(c.before),
        c.currency, ...cash(own, c.currency), per === null ? '' : money(per, c.currency),
        d ? n(d.ours + d.fever) : '', d?.places == null ? '' : n(d.places), d?.open ? n(d.open.ours + d.open.fever) : '',
      ])
      for (const m of more) if (m) rows.push([show.name, c.city, c.venue, ...Array<Cell>(7).fill(''), m.currency, ...cash(m, m.currency), '', '', '', ''])
    }
  }
  const of = seller === 'ours' ? 'our-own-sales-' : seller === 'fever' ? 'fever-' : ''
  return {
    filename: `all-shows-${r.which === 'practice' ? 'practice-' : ''}${of}${s.from}-${s.to}.csv`,
    text: toCsv(['show', 'city', 'venue', 'status', 'first day', 'last day', 'tickets', 'sold by us', 'sold by fever', 'tickets on as many days before', 'currency', 'taken', 'paid back', 'after refunds', 'per ticket',
      `booked, next ${NEXT_DAYS} days`, `places, next ${NEXT_DAYS} days`, 'open tickets booked'], rows),
  }
}
