import type { Access, L } from '../../shared/api'
import type { ImportDone, ImportOutcome, ImportProblem, OpsImport, OpsImportRow, OpsPartner, PartnerInput } from '../../shared/api-ops'
import { codeFromScan } from '../../shared/codes'
import { sql, type Db } from '../db/index'
import { bad, conflict, notFound } from '../lib/http'
import { newId } from '../lib/ids'
import { isDate } from '../lib/tz'
import { audit } from './audit'
import { capacityOf, hoursOn, releaseExpiredHolds, runState, slotTimesOn, ticketTypesOf, type RunRow } from './catalog'

// Partner sellers: other companies sell tickets on their own systems and send us the list, so their tickets scan at our door.
// A list is checked first (nothing is saved), then imported: every good row becomes a ticket of ours with the partner's own code.
// Every one takes its places from the same entry time, day or limit for open tickets as everything we sell ourselves.

export const MOST_ROWS = 5000
/** how many skipped rows are listed; the count of skipped rows is always exact */
const MOST_PROBLEMS = 500
const DEFAULT_LABEL: L = { en: 'Partner ticket', es: 'Entrada de socio' }

type Who = { orgId: string; staffId?: string | null; actor: string }

// ---- partners ----

interface PartnerRow { id: string; name: string; code: string; commission_bps: number; active: boolean; created_at: Date; imported: number; used: number }
const PARTNERS = (orgId: string) => sql`
  select p.id, p.name, p.code, p.commission_bps, p.active, p.created_at, coalesce(n.imported, 0)::int as imported, coalesce(n.used, 0)::int as used
  from partners p left join (
    select partner_id, count(*) as imported, count(*) filter (where status = 'used') as used
    from tickets where org_id = ${orgId} and source = 'partner' and status <> 'void' group by partner_id
  ) n on n.partner_id = p.id
  where p.org_id = ${orgId}`
const partnerView = (p: PartnerRow): OpsPartner => ({ id: p.id, name: p.name, code: p.code, commission_bps: p.commission_bps, active: p.active, created_at: p.created_at.toISOString(), imported: p.imported, used: p.used })

export async function listPartners(db: Db, orgId: string): Promise<OpsPartner[]> {
  return (await db.query<PartnerRow>(sql`${PARTNERS(orgId)} order by p.active desc, lower(p.name)`)).map(partnerView)
}
export async function getPartner(db: Db, orgId: string, id: string): Promise<OpsPartner> {
  const p = await db.one<PartnerRow>(sql`${PARTNERS(orgId)} and p.id = ${id}`)
  if (!p) throw notFound('that partner does not exist')
  return partnerView(p)
}
async function codeFree(db: Db, orgId: string, code: string, except: string | null): Promise<void> {
  const taken = await db.one(sql`select 1 as x from partners where org_id = ${orgId} and code = ${code} ${except ? sql`and id <> ${except}` : sql``}`)
  if (taken) throw conflict('code_taken', `another partner already has the code ${code.toLowerCase()}`)
}
export async function createPartner(db: Db, who: Who, input: PartnerInput): Promise<OpsPartner> {
  return db.tx(async tx => {
    await codeFree(tx, who.orgId, input.code, null)
    const id = newId('ptn')
    await tx.run(sql`insert into partners (id, org_id, name, code, commission_bps, active) values (${id}, ${who.orgId}, ${input.name}, ${input.code}, ${input.commission_bps}, ${input.active})`)
    await audit(tx, who, 'partner.created', 'partner', id, { ...input })
    return getPartner(tx, who.orgId, id)
  })
}
export async function updatePartner(db: Db, who: Who, id: string, input: Partial<PartnerInput>): Promise<OpsPartner> {
  return db.tx(async tx => {
    const before = await tx.one<{ name: string; code: string; commission_bps: number; active: boolean }>(sql`select name, code, commission_bps, active from partners where id = ${id} and org_id = ${who.orgId} for update`)
    if (!before) throw notFound('that partner does not exist')
    const after = { ...before }
    if (input.name !== undefined) after.name = input.name
    if (input.code !== undefined) after.code = input.code
    if (input.commission_bps !== undefined) after.commission_bps = input.commission_bps
    if (input.active !== undefined) after.active = input.active
    if (after.code !== before.code) await codeFree(tx, who.orgId, after.code, id)
    await tx.run(sql`update partners set name = ${after.name}, code = ${after.code}, commission_bps = ${after.commission_bps}, active = ${after.active} where id = ${id} and org_id = ${who.orgId}`)
    const changed = Object.fromEntries((Object.keys(before) as (keyof typeof before)[]).filter(k => before[k] !== after[k]).map(k => [k, { from: before[k], to: after[k] }]))
    if (Object.keys(changed).length) await audit(tx, who, 'partner.changed', 'partner', id, { name: after.name, changed })
    return getPartner(tx, who.orgId, id)
  })
}

// ---- reading a list ----

/**
 * Splits CSV text into rows of cells. Fields may be quoted, and a quoted field may hold the separator, line breaks and doubled quotes.
 * Lines may end in any of the usual ways; a byte-order mark at the start is dropped. A blank line comes back as a row with one empty cell.
 */
export function parseCsv(input: string, separator: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false     // inside a quoted field
  let wasQuoted = false  // the field being read began with a quote
  let i = 0
  const endCell = () => { row.push(wasQuoted ? cell : cell.trim()); cell = ''; wasQuoted = false }
  const endRow = () => { endCell(); rows.push(row); row = [] }
  while (i < text.length) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue }
        quoted = false; i++; continue
      }
      cell += ch; i++; continue
    }
    if (ch === '"' && !wasQuoted && cell.trim() === '') { quoted = true; wasQuoted = true; cell = ''; i++; continue }
    if (ch === separator) { endCell(); i++; continue }
    if (ch === '\r' || ch === '\n') { endRow(); i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1; continue }
    if (!wasQuoted || ch.trim() !== '') cell += ch   // spaces after a closing quote are dropped
    i++
  }
  if (quoted) throw bad('open_quote', `row ${rows.length + 1} opens a quote (") that is never closed: fix that row and try again`)
  if (cell !== '' || wasQuoted || row.length) endRow()
  return rows
}

/** commas, semicolons or tabs: whichever the first line with anything on it uses most, counting only outside quotes */
export function separatorOf(input: string): string {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const first = text.split(/\r\n|\r|\n/).find(line => line.trim() !== '') ?? ''
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const ch of first) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && ch in counts) counts[ch]++
  }
  return counts[';'] > counts[','] && counts[';'] >= counts['\t'] ? ';' : counts['\t'] > counts[','] ? '\t' : ','
}

interface Good { row: number; code: string; holder: string | null; label: L; admits: number; access: Access; date: string | null; time: string | null }
interface Read { total: number; good: Good[]; problems: ImportProblem[] }

const COLUMNS = ['code', 'name', 'date', 'time', 'type', 'admits'] as const
const CODE_OK = /^[A-Z0-9._-]{4,64}$/
/** the first so many characters: never half an emoji, which the database refuses */
const cut = (s: string, most: number): string => [...s].slice(0, most).join('')

/**
 * Reads a partner's list against one run: which rows are good tickets, and what is wrong with the others.
 * Row numbers are the ones a spreadsheet shows: the header is row 1, and blank lines count.
 */
export function readList(csv: string, run: RunRow, kinds: Set<Access>): Read {
  const rows = parseCsv(csv, separatorOf(csv)).map((cells, i) => ({ row: i + 1, cells }))
  const filled = rows.filter(r => r.cells.some(c => c !== ''))
  const header = filled[0]
  if (!header) throw bad('empty', 'that list is empty')
  const at: Partial<Record<(typeof COLUMNS)[number], number>> = {}
  header.cells.forEach((name, i) => {
    const key = name.trim().toLowerCase() as (typeof COLUMNS)[number]
    if (COLUMNS.includes(key) && at[key] === undefined) at[key] = i
  })
  if (at.code === undefined) throw bad('no_code_column', 'the first row must name the columns, and one of them must be "code". the others can be name, date, time, type and admits')
  const data = filled.slice(1)
  if (!data.length) throw bad('empty', 'that list has a header and no tickets under it')
  if (data.length > MOST_ROWS) throw bad('too_many_rows', `that list has ${data.length.toLocaleString('en')} rows. ${MOST_ROWS.toLocaleString('en')} is the most for one list: split it into smaller files`)

  const good: Good[] = []
  const problems: ImportProblem[] = []
  const seen = new Map<string, number>()
  const cell = (r: { cells: string[] }, key: (typeof COLUMNS)[number]) => (at[key] === undefined ? '' : (r.cells[at[key]!] ?? '').trim())
  for (const r of data) {
    const raw = cell(r, 'code')
    const code = codeFromScan(raw)
    const skip = (problem: string) => { problems.push({ row: r.row, code: cut(code || raw, 80) || null, problem }) }
    if (!code) { skip('no code'); continue }
    if (!CODE_OK.test(code)) { skip('a code is 4 to 64 letters and digits (and - _ .)'); continue }
    const first = seen.get(code)
    if (first !== undefined) { skip(`the same code is already in row ${first}`); continue }
    seen.set(code, r.row)

    let admits = 1
    const a = cell(r, 'admits')
    if (a !== '') {
      if (!/^\d{1,2}$/.test(a) || +a < 1 || +a > 20) { skip('admits must be a whole number from 1 to 20'); continue }
      admits = +a
    }
    const date = cell(r, 'date')
    let time = cell(r, 'time')
    let access: Access = 'open'
    if (date === '' && time !== '') { skip('a time needs a date'); continue }
    if (date !== '') {
      if (!isDate(date)) { skip('write the date like 2027-03-15'); continue }
      if (date < run.starts_on || date > run.ends_on) { skip(`${date} is outside the exhibition's dates (${run.starts_on} to ${run.ends_on})`); continue }
      if (!hoursOn(run, date).length) { skip(`the exhibition is closed on ${date}`); continue }
      if (time !== '') {
        const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time)
        if (!m || +m[1] > 23 || +m[2] > 59) { skip('write the time like 14:30'); continue }
        time = `${m[1].padStart(2, '0')}:${m[2]}`
        if (!kinds.has('timed')) { skip('this exhibition has no entry times: leave the time out'); continue }
        if (!slotTimesOn(run, date).includes(time)) { skip(`there is no entry at ${time} on ${date}`); continue }
        access = 'timed'
      } else {
        if (!kinds.has('day') || !run.day_capacity) { skip(kinds.has('timed') ? 'this exhibition has no day tickets: add an entry time' : 'this exhibition has no day tickets: leave the date out'); continue }
        access = 'day'
      }
    } else if (!kinds.has('open') || !run.open_capacity) {
      skip(`this exhibition has no open tickets: add a date${kinds.has('day') && run.day_capacity ? '' : ' and an entry time'}`); continue
    }
    const type = cut(cell(r, 'type'), 80)
    good.push({ row: r.row, code, holder: cut(cell(r, 'name'), 120) || null, label: type ? { en: type, es: type } : DEFAULT_LABEL, admits, access, date: date || null, time: access === 'timed' ? time : null })
  }
  return { total: data.length, good, problems }
}

/**
 * Takes out the rows whose code is already a ticket: ours, this partner's or anyone's.
 * The one kind of ticket that may be replaced is a cancelled one from a partner's list of this company: only undoing its list
 * cancels it, before anyone used it, so that the list can be put right and go in again.
 */
async function dropExisting(db: Db, orgId: string, list: Good[], problems: ImportProblem[]): Promise<Good[]> {
  const taken = new Set<string>()
  for (let i = 0; i < list.length; i += 1000) {
    // on purpose not narrowed to this company: a ticket code is one of a kind across the whole system
    const rows = await db.query<{ code: string }>(sql`select code from tickets where code in ${sql.in(list.slice(i, i + 1000).map(g => g.code))}
      and not (org_id = ${orgId} and source = 'partner' and status = 'void')`)
    for (const r of rows) taken.add(r.code)
  }
  for (const g of list) if (taken.has(g.code)) problems.push({ row: g.row, code: g.code, problem: 'a ticket with this code already exists' })
  return list.filter(g => !taken.has(g.code))
}

const kindOf = (access: Access): 'slot' | 'day' | 'open' => (access === 'timed' ? 'slot' : access)
const full = (g: Good): string => (g.access === 'timed' ? `not enough places left at ${g.time}` : g.access === 'day' ? 'not enough places left on that day' : 'not enough open tickets left')
const shut = (g: Good): string => (g.access === 'timed' ? `entry at ${g.time} is closed` : g.access === 'day' ? 'that day is closed' : 'open tickets are closed')

/** the rows by where they take their places from: an entry time, a day, or the run's one limit for open tickets; in the order of the file */
function byPlace(list: Good[]): Map<string, Good[]> {
  const out = new Map<string, Good[]>()
  for (const g of list) {
    const key = `${kindOf(g.access)}|${g.date ?? ''}|${g.time ?? ''}`
    const at = out.get(key)
    if (at) at.push(g); else out.set(key, [g])
  }
  return out
}

/** as many rows as fit into the places that are left, in the order of the file; the others are reported */
function fit(rows: Good[], left: number, closed: boolean, problems: ImportProblem[]): Good[] {
  const fits: Good[] = []
  for (const g of rows) {
    if (!closed && g.admits <= left) { fits.push(g); left -= g.admits } else problems.push({ row: g.row, code: g.code, problem: closed ? shut(g) : full(g) })
  }
  return fits
}

function outcome(total: number, made: Good[], problems: ImportProblem[]): ImportOutcome {
  problems.sort((a, b) => a.row - b.row)
  const by_access: Record<Access, number> = { timed: 0, day: 0, open: 0 }
  for (const g of made) by_access[g.access]++
  return { total, created: made.length, skipped: total - made.length, people: made.reduce((n, g) => n + g.admits, 0), by_access, problems: problems.slice(0, MOST_PROBLEMS) }
}

async function ready(db: Db, orgId: string, partnerId: string, run: RunRow, now: Date): Promise<{ partner: OpsPartner; kinds: Set<Access> }> {
  const partner = await getPartner(db, orgId, partnerId)
  if (!partner.active) throw conflict('partner_off', `${partner.name.toLowerCase()} is switched off: switch the partner on before importing a list`)
  if (run.status === 'ended' || runState(run, now) === 'ended') throw conflict('ended', 'that exhibition has ended')
  return { partner, kinds: new Set((await ticketTypesOf(db, run.id)).map(t => t.access)) }
}

/** what importing this list would do. Nothing is saved or changed. */
export async function checkImport(db: Db, orgId: string, run: RunRow, input: { partner_id: string; csv: string }, now: Date): Promise<ImportOutcome> {
  const { kinds } = await ready(db, orgId, input.partner_id, run, now)
  const list = readList(input.csv, run, kinds)
  const places = byPlace(await dropExisting(db, orgId, list.good, list.problems))
  const made: Good[] = []
  if (places.size) {
    const [slots, stale] = await Promise.all([
      db.query<{ id: string; kind: string; date: string; time: string; capacity_override: number | null; sold: number; held: number; closed: boolean }>(
        sql`select id, kind, date, time, capacity_override, sold, held, closed from slots where run_id = ${run.id}`),
      // places still held for orders whose time to pay has run out: they come back as soon as anyone looks, so they do not count
      db.query<{ slot_id: string; n: number }>(sql`select slot_id, sum(places)::int as n from orders
        where org_id = ${orgId} and run_id = ${run.id} and status = 'pending' and hold_expires_at < ${now} and slot_id is not null group by slot_id`),
    ])
    for (const [key, rows] of places) {
      const kind = kindOf(rows[0].access)
      const s = slots.find(x => `${x.kind}|${x.date}|${x.time}` === key)
      const held = s ? Math.max(0, s.held - (stale.find(x => x.slot_id === s.id)?.n ?? 0)) : 0
      made.push(...fit(rows, (s?.capacity_override ?? capacityOf(run, kind)) - (s?.sold ?? 0) - held, !!s?.closed, list.problems))
    }
  }
  return outcome(list.total, made, list.problems)
}

/**
 * Imports a list: every good row becomes a valid ticket with the partner's own code, and the import is written down.
 * Places are taken the way the order code takes them: the entry time's count only goes up if the new total still fits.
 * It all happens together or not at all.
 */
export async function runImport(db: Db, who: Who, run: RunRow, input: { partner_id: string; csv: string; filename?: string }, now: Date): Promise<ImportDone> {
  const orgId = who.orgId
  return db.tx(async tx => {
    const { partner, kinds } = await ready(tx, orgId, input.partner_id, run, now)
    const list = readList(input.csv, run, kinds)
    const fresh = await dropExisting(tx, orgId, list.good, list.problems)
    await releaseExpiredHolds(tx, run.id, now)

    const made: Good[] = []
    const slotOf = new Map<Good, string>()
    for (const rows of byPlace(fresh).values()) {
      const kind = kindOf(rows[0].access)
      const date = rows[0].date ?? '', time = rows[0].time ?? ''
      const capacity = capacityOf(run, kind)
      await tx.run(sql`insert into slots (id, run_id, kind, date, time) values (${newId('slt')}, ${run.id}, ${kind}, ${date}, ${time}) on conflict (run_id, kind, date, time) do nothing`)
      // the one statement that decides: the count goes up only if everything still fits
      const take = (n: number) => tx.one<{ id: string }>(sql`
        update slots set sold = sold + ${n}
        where run_id = ${run.id} and kind = ${kind} and date = ${date} and time = ${time} and not closed
          and sold + held + ${n} <= coalesce(capacity_override, ${capacity})
        returning id`)
      let fits = rows
      let slot = await take(rows.reduce((n, g) => n + g.admits, 0))
      if (!slot) {
        // not all of them fit. Hold the row still, see what is left, and take as many as fit, in the order of the file.
        const s = (await tx.one<{ capacity_override: number | null; sold: number; held: number; closed: boolean }>(sql`
          select capacity_override, sold, held, closed from slots where run_id = ${run.id} and kind = ${kind} and date = ${date} and time = ${time} for update`))!
        fits = fit(rows, (s.capacity_override ?? capacity) - s.sold - s.held, s.closed, list.problems)
        const n = fits.reduce((sum, g) => sum + g.admits, 0)
        slot = n ? await take(n) : undefined
        if (n && !slot) throw conflict('busy', 'places changed while this list was being imported: nothing was saved. try again')
      }
      for (const g of fits) slotOf.set(g, slot!.id)
      made.push(...fits)
    }
    if (!made.length) throw bad('nothing_to_import', 'none of these rows can be imported: check the list to see why')
    made.sort((a, b) => a.row - b.row)

    const id = newId('imp')
    let written = 0
    for (let i = 0; i < made.length; i += 400) {
      const rows = made.slice(i, i + 400).map(g => [newId('tkt'), orgId, run.id, g.code, sql.json(g.label), g.admits, g.access, slotOf.get(g) ?? null, g.date, g.time, 'valid', 'partner', partner.id, id, g.holder, now])
      const done = await tx.query<{ code: string }>(sql`
        insert into tickets (id, org_id, run_id, code, label, admits, access, slot_id, visit_date, visit_time, status, source, partner_id, import_id, holder_name, created_at)
        values ${sql.rows(rows)}
        on conflict (code) do update set run_id = excluded.run_id, label = excluded.label, admits = excluded.admits, access = excluded.access, slot_id = excluded.slot_id,
          visit_date = excluded.visit_date, visit_time = excluded.visit_time, status = excluded.status, partner_id = excluded.partner_id, import_id = excluded.import_id,
          holder_name = excluded.holder_name, created_at = excluded.created_at
        where tickets.org_id = excluded.org_id and tickets.source = 'partner' and tickets.status = 'void'
        returning code`)
      written += done.length
    }
    // a ticket that is not from an undone list is never overwritten: if someone made one with one of these codes in the same moment, start again
    if (written !== made.length) throw conflict('busy', 'some of these codes were taken while the list was being imported: nothing was saved. check the list again')

    const result = outcome(list.total, made, list.problems)
    await tx.run(sql`insert into partner_imports (id, org_id, partner_id, run_id, filename, total, created, skipped, problems, staff_id, created_at)
      values (${id}, ${orgId}, ${partner.id}, ${run.id}, ${input.filename?.trim().slice(0, 200) || null}, ${result.total}, ${result.created}, ${result.skipped}, ${sql.json(result.problems)}, ${who.staffId ?? null}, ${now})`)
    await audit(tx, who, 'partner.imported', 'partner_import', id, { partner: partner.name, run: run.slug, filename: input.filename ?? null, total: result.total, created: result.created, skipped: result.skipped, people: result.people })
    return { id, ...result }
  })
}

// ---- past imports ----

interface ImportRow { id: string; partner_id: string; partner: string; run_id: string; run: string; city: string; filename: string | null; total: number; created: number; skipped: number; problems: ImportProblem[]; by: string | null; created_at: Date; used: number; voided: number; live: number }
const IMPORTS = (orgId: string) => sql`
  select i.id, i.partner_id, p.name as partner, i.run_id, e.name as run, v.city, i.filename, i.total, i.created, i.skipped, i.problems, s.name as by, i.created_at,
         coalesce(n.used, 0)::int as used, coalesce(n.voided, 0)::int as voided, coalesce(n.live, 0)::int as live
  from partner_imports i
    join partners p on p.id = i.partner_id and p.org_id = i.org_id
    join runs r on r.id = i.run_id and r.org_id = i.org_id join venues v on v.id = r.venue_id join exhibitions e on e.id = r.exhibition_id
    left join staff s on s.id = i.staff_id and s.org_id = i.org_id
    left join (
      select import_id, count(*) filter (where status = 'used') as used, count(*) filter (where status = 'void') as voided, count(*) filter (where status = 'valid') as live
      from tickets where org_id = ${orgId} and source = 'partner' group by import_id
    ) n on n.import_id = i.id
  where i.org_id = ${orgId}`
const importRow = (i: ImportRow): OpsImportRow => {
  const undone = i.created > 0 && i.live === 0 && i.used === 0
  return {
    id: i.id, partner_id: i.partner_id, partner: i.partner, run_id: i.run_id, run: i.run, city: i.city, filename: i.filename, total: i.total, created: i.created, skipped: i.skipped,
    // undoing cancels every ticket of a list, also those that have since gone in again with a later one
    used: i.used, voided: undone ? i.created : i.voided, by: i.by, created_at: i.created_at.toISOString(),
    undone, can_undo: i.used === 0 && i.live > 0,
  }
}

export async function listImports(db: Db, orgId: string, partnerId: string | null): Promise<OpsImportRow[]> {
  const rows = await db.query<ImportRow>(sql`${IMPORTS(orgId)} ${partnerId ? sql`and i.partner_id = ${partnerId}` : sql``} order by i.created_at desc, i.id limit 200`)
  return rows.map(importRow)
}
export async function getImport(db: Db, orgId: string, id: string): Promise<OpsImport> {
  const i = await db.one<ImportRow>(sql`${IMPORTS(orgId)} and i.id = ${id}`)
  if (!i) throw notFound('that import does not exist')
  return { ...importRow(i), problems: i.problems ?? [] }
}

/** takes an import back, while none of its tickets has been used: the tickets are cancelled and their places go back on sale */
export async function undoImport(db: Db, who: Who, id: string): Promise<OpsImport> {
  const orgId = who.orgId
  return db.tx(async tx => {
    const imp = await tx.one<{ id: string; partner_id: string; run_id: string }>(sql`select id, partner_id, run_id from partner_imports where id = ${id} and org_id = ${orgId} for update`)
    if (!imp) throw notFound('that import does not exist')
    const gone = await tx.query<{ slot_id: string | null; admits: number }>(sql`
      update tickets set status = 'void' where org_id = ${orgId} and import_id = ${id} and source = 'partner' and status = 'valid' returning slot_id, admits`)
    // looked at after the tickets were cancelled, so a scan at the door in the same moment cannot slip through
    const used = (await tx.one<{ n: number }>(sql`select count(*)::int as n from tickets where org_id = ${orgId} and import_id = ${id} and status = 'used'`))!.n
    if (used) throw conflict('used', `${used === 1 ? 'one of these tickets has' : `${used} of these tickets have`} already been used at the door, so this list cannot be undone`)
    if (!gone.length) throw conflict('undone', 'this list has already been undone')
    const back = new Map<string, number>()
    for (const t of gone) if (t.slot_id) back.set(t.slot_id, (back.get(t.slot_id) ?? 0) + t.admits)
    for (const [slotId, n] of back) await tx.run(sql`update slots set sold = greatest(0, sold - ${n}) where id = ${slotId} and run_id = ${imp.run_id}`)
    await audit(tx, who, 'partner.import_undone', 'partner_import', id, { tickets: gone.length, people: gone.reduce((n, t) => n + t.admits, 0) })
    return getImport(tx, orgId, id)
  })
}
