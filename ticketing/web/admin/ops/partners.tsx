import { useState, type ChangeEvent, type FormEvent } from 'react'
import type { ImportDone, ImportOutcome, ImportProblem, OpsImport, OpsImportRow, OpsPartner, OpsRun, PartnerInput } from '../../../shared/api-ops'
import { api, qs } from '../../lib/api'
import { useAction, useLoad } from '../../lib/hooks'
import { Link, matchPath, navigate, useQuery } from '../../lib/router'
import { Badge, Button, Field, Icon, Note, Select, Sheet, TextArea, TextInput, useToast } from '../../ui/kit'
import type { AdminPageProps } from '../types'
import { atHere, count, Empty, Facts, Kpis, LinkButton, Num, OpsPage, percentOf, plural, Share, TableCard, Tabs, useProblems, Waiting, yourClock } from './ui'

// Partner sellers: other companies sell tickets on their own systems, and their lists are imported so those tickets scan at our door.
// /admin/partners           the partners            /admin/partners/new, /admin/partners/<id>   add or change one
// /admin/partners/import    check and import a list
// /admin/partners/imports   lists imported so far   /admin/partners/imports/<id>                one list, its problems, undo

export default function Partners({ rest }: AdminPageProps) {
  const a = matchPath('/:a/*', rest)?.a, b = matchPath('/:a/:b/*', rest)?.b
  if (!a) return <List />
  if (a === 'new') return <PartnerForm />
  if (a === 'import') return <ImportList />
  if (a === 'imports') return b ? <OneImport key={b} id={b} /> : <Imports />
  return <PartnerForm key={a} id={a} />
}

const views = (on: 'partners' | 'imports') => (
  <Tabs label="partner sellers" items={[
    { to: '/admin/partners', label: 'partners', on: on === 'partners' },
    { to: '/admin/partners/imports', label: 'imported lists', on: on === 'imports' },
    { to: '/admin/reports/partners', label: 'how many came', on: false },
  ]} />
)
const OnOff = ({ on }: { on: boolean }) => <Badge tone={on ? 'ok' : 'off'} line={!on}>{on ? 'on' : 'off'}</Badge>

// ---- the partners ----

function List() {
  const partners = useLoad(() => api.get<OpsPartner[]>('/api/admin/ops/partners'), [])
  const some = !!partners.data?.some(p => p.active)
  return (
    <OpsPage title="partner sellers" sub="companies that sell tickets on their own systems. import their lists so their tickets scan at the door like yours."
      actions={some ? <><LinkButton to="/admin/partners/new" icon="plus">add a partner</LinkButton><LinkButton to="/admin/partners/import" variant="primary" icon="download">import a list</LinkButton></>
        : <LinkButton to="/admin/partners/new" variant="primary" icon="plus">add a partner</LinkButton>}>
      {views('partners')}
      <Waiting of={partners}>
        {list => !list.length ? <Empty>no partner sellers yet. add the first one, then import a list of the tickets they sold.</Empty> : (
          <TableCard>
            <table className="table">
              <thead><tr><th>partner</th><th>code</th><th className="right">commission</th><th className="right">tickets imported</th><th className="right">used</th><th>used so far</th><th>state</th></tr></thead>
              <tbody>
                {list.map(p => (
                  <tr key={p.id} className="click" onClick={() => navigate(`/admin/partners/${p.id}`)}>
                    <td><Link to={`/admin/partners/${p.id}`} className="strong keep" onClick={e => e.stopPropagation()}>{p.name}</Link></td>
                    <td className="mono">{p.code}</td>
                    <td className="right num">{percentOf(p.commission_bps)} %</td>
                    <td className="right num"><Num value={p.imported} /></td>
                    <td className="right num"><Num value={p.used} /></td>
                    <td style={{ width: '20%' }}>{p.imported ? <Share part={p.used / p.imported} label={`${p.used} of ${p.imported} used`} /> : null}</td>
                    <td><OnOff on={p.active} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- add or change a partner ----

function PartnerForm({ id }: { id?: string }) {
  const partner = useLoad<OpsPartner | null>(() => (id ? api.get<OpsPartner>(`/api/admin/ops/partners/${encodeURIComponent(id)}`) : Promise.resolve(null)), [id])
  return (
    <Waiting of={partner}>
      {p => <PartnerFields key={p?.id ?? 'new'} partner={p} />}
    </Waiting>
  )
}

function PartnerFields({ partner }: { partner: OpsPartner | null }) {
  const toast = useToast()
  const [f, setF] = useState({ name: partner?.name ?? '', code: partner?.code ?? '', commission: partner ? percentOf(partner.commission_bps) : '', active: partner?.active ?? true })
  const send = useAction(async (input: PartnerInput) => {
    const saved = partner ? await api.patch<OpsPartner>(`/api/admin/ops/partners/${partner.id}`, input) : await api.post<OpsPartner>('/api/admin/ops/partners', input)
    toast(partner ? 'saved' : 'partner added')
    navigate('/admin/partners')
  })
  const problems = useProblems(send.error, ['name', 'code', 'commission_bps'])
  const set = (change: Partial<typeof f>) => { setF(v => ({ ...v, ...change })); problems.touch(...Object.keys(change).map(k => (k === 'commission' ? 'commission_bps' : k))) }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const found: Record<string, string> = {}
    if (!f.name.trim()) found.name = 'needed'
    if (!/^[A-Za-z0-9-]{2,20}$/.test(f.code.trim())) found.code = 'use 2 to 20 letters, digits or dashes'
    const percent = f.commission.trim() === '' ? 0 : Number(f.commission.trim().replace(',', '.'))
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) found.commission_bps = 'from 0 to 100'
    if (!problems.check(found)) return
    void send.run({ name: f.name.trim(), code: f.code.trim().toUpperCase(), commission_bps: Math.round(percent * 100), active: f.active })
  }
  const err = problems.of
  const says = problems.says
  return (
    <OpsPage title={partner ? <span className="keep">{partner.name}</span> : 'add a partner'} sub={partner ? `${plural(partner.imported, 'ticket')} imported · ${count(partner.used)} used` : 'a company that sells your tickets on its own system'} crumb={{ to: '/admin/partners', label: 'partner sellers' }}>
      <form className="admin-ops-card admin-ops-form" onSubmit={submit} noValidate>
        <div className="admin-form">
          <div className="full"><Field label="name" error={err('name')}><TextInput value={f.name} bad={!!err('name')} maxLength={80} autoFocus={!partner} onChange={e => set({ name: e.target.value })} /></Field></div>
          <Field label="short code" hint="2 to 20 letters, digits or dashes: how reports and files name them" error={err('code')}>
            <TextInput className="mono" value={f.code} bad={!!err('code')} maxLength={20} autoCapitalize="characters" onChange={e => set({ code: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="commission" hint="the share of each ticket the partner keeps, for your own records" error={err('commission_bps')}>
            <span className="admin-ops-unit"><TextInput inputMode="decimal" value={f.commission} bad={!!err('commission_bps')} placeholder="0" onChange={e => set({ commission: e.target.value })} /><span>%</span></span>
          </Field>
          <label className="check full" style={{ alignItems: 'center', minHeight: 44 }}>
            <input type="checkbox" checked={f.active} onChange={e => set({ active: e.target.checked })} />
            <span><span className="strong" style={{ color: '#fff' }}>on</span> · lists can be imported for this partner. switching it off stops new lists; tickets already imported keep working.</span>
          </label>
        </div>
        {/fever/i.test(f.name) ? <Note tone="warn">fever's sales go in on the <Link className="link" to="/admin/fever">fever page</Link>. loaded here as well, they would take places twice.</Note> : null}
        {says ? <Note tone="bad">{says}</Note> : null}
        <div className="admin-ops-foot">
          <LinkButton to="/admin/partners" variant="ghost">cancel</LinkButton>
          <Button type="submit" variant="primary" busy={send.busy}>{partner ? 'save' : 'add the partner'}</Button>
        </div>
      </form>
    </OpsPage>
  )
}

// ---- import a list: check first, then import ----

const MOST_CHARS = 1_500_000
/** "3 timed entry · 1 open ticket": the kinds of ticket that are in a list */
export const kindsIn = ({ timed, day, open }: ImportOutcome['by_access']): string =>
  [timed && `${count(timed)} timed entry`, day && plural(day, 'day ticket'), open && plural(open, 'open ticket')].filter(Boolean).join(' · ')

function Problems({ problems, skipped }: { problems: ImportProblem[]; skipped: number }) {
  if (!problems.length) return null
  return (
    <div className="stack" style={{ gap: 8 }}>
      <TableCard>
        <table className="table">
          <thead><tr><th className="right">row</th><th>code</th><th>why it was left out</th></tr></thead>
          <tbody>
            {problems.map((p, i) => <tr key={`${p.row}:${i}`}><td className="right num">{p.row}</td><td className="mono">{p.code ?? <span className="admin-ops-zero">–</span>}</td><td className="wrap keep">{p.problem}</td></tr>)}
          </tbody>
        </table>
      </TableCard>
      {skipped > problems.length ? <p className="admin-ops-help">the first {count(problems.length)} of {count(skipped)} rows left out are shown.</p> : null}
      <p className="admin-ops-help">row numbers are the ones a spreadsheet shows: the headings are row 1.</p>
    </div>
  )
}

function Outcome({ outcome, done }: { outcome: ImportOutcome; done?: boolean }) {
  const kinds = kindsIn(outcome.by_access)
  return (
    <div className="stack" style={{ gap: 14 }}>
      <Kpis items={[
        { label: 'rows in the list', value: count(outcome.total), lead: true }, { label: done ? 'tickets made' : 'tickets it would make', value: count(outcome.created), lead: true },
        { label: 'rows left out', value: count(outcome.skipped), lead: true }, { label: 'people those tickets let in', value: count(outcome.people), lead: true },
      ]} />
      {kinds ? <p className="muted small">{kinds}</p> : null}
      <Problems problems={outcome.problems} skipped={outcome.skipped} />
    </div>
  )
}

function ImportList() {
  const toast = useToast()
  const partners = useLoad(() => api.get<OpsPartner[]>('/api/admin/ops/partners'), [])
  const runs = useLoad(() => api.get<OpsRun[]>('/api/admin/ops/runs'), [])
  const [partner, setPartner] = useState('')
  const [run, setRun] = useState('')
  const [csv, setCsv] = useState('')
  const [filename, setFilename] = useState('')
  const [checked, setChecked] = useState<{ key: string; outcome: ImportOutcome } | null>(null)
  const key = `${partner}\n${run}\n${csv}`
  const outcome = checked?.key === key ? checked.outcome : null
  const body = () => ({ partner_id: partner, run_id: run, csv, filename: filename || undefined })
  const check = useAction(async () => { setChecked({ key, outcome: await api.post<ImportOutcome>('/api/admin/ops/partner-imports/check', body()) }) })
  const save = useAction(async () => {
    const made = await api.post<ImportDone>('/api/admin/ops/partner-imports', body())
    toast(`${plural(made.created, 'ticket')} imported`)
    navigate(`/admin/partners/imports/${made.id}`)
  })
  const problems = useProblems(save.error ?? check.error, ['partner_id', 'run_id', 'csv'])
  /** something was changed: what was said about the list as it was no longer holds */
  const changed = (name: string) => { problems.touch(name); check.clear(); save.clear() }
  const ready = (): boolean => {
    const found: Record<string, string> = {}
    if (!partner) found.partner_id = 'choose the partner'
    if (!run) found.run_id = 'choose the exhibition'
    if (!csv.trim()) found.csv = 'paste the list or choose a file'
    else if (csv.length > MOST_CHARS) found.csv = 'that is too big: 5,000 rows is the most for one list'
    return problems.check(found)
  }
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''   // so the same file can be chosen again after it is changed
    if (!file) return
    if (file.size > MOST_CHARS * 2) { problems.check({ csv: 'that file is too big: 5,000 rows is the most for one list' }); return }
    setCsv(await file.text()); setFilename(file.name); changed('csv')
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready()) return
    void (outcome && outcome.created > 0 ? save.run() : check.run())
  }
  const err = problems.of
  const says = problems.says
  const active = (partners.data ?? []).filter(p => p.active)
  const lines = csv ? csv.split(/\r\n|\r|\n/).filter(l => l.trim()).length : 0

  return (
    <OpsPage title="import a list" sub="the tickets a partner sold on its own system. nothing is saved until you have seen what the list would do." crumb={{ to: '/admin/partners', label: 'partner sellers' }}>
      <Waiting of={partners}>
        {() => !active.length ? <Empty>add a partner and switch it on first. <Link className="link" to="/admin/partners/new">add a partner</Link></Empty> : (
          <form className="stack" style={{ gap: 20 }} onSubmit={submit} noValidate>
            <div className="admin-ops-card">
              <div className="admin-form">
                <Field label="partner" error={err('partner_id')}>
                  <Select value={partner} onChange={e => { setPartner(e.target.value); changed('partner_id') }}>
                    <option value="">choose…</option>
                    {active.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                </Field>
                <Field label="exhibition" error={err('run_id')}>
                  <Select value={run} onChange={e => { setRun(e.target.value); changed('run_id') }}>
                    <option value="">choose…</option>
                    {[...(runs.data ?? [])].filter(r => r.state !== 'ended').sort((a, b) => a.name.localeCompare(b.name)).map(r => <option key={r.id} value={r.id}>{r.name} · {r.city}{r.is_example ? ' · example' : ''}</option>)}
                  </Select>
                </Field>
              </div>
              <Field label="the list" error={err('csv')}
                hint={<>a csv file with a heading row. the columns, in any order: <code>code</code> (needed), <code>name</code>, <code>date</code> (2027-01-15), <code>time</code> (14:30), <code>type</code>, <code>admits</code> (1 to 20). a date and a time make a timed ticket, a date alone a day ticket, neither an open ticket. commas or semicolons both work.</>}>
                <TextArea className="admin-ops-paste" value={csv} spellCheck={false} placeholder={'code,name,date,time,type,admits\nCP-1001,Example Guest 1,2027-01-15,14:30,Adult,1'} onChange={e => { setCsv(e.target.value); setFilename(''); changed('csv') }} />
              </Field>
              <div className="row wrapping between">
                <span className="btn ghost admin-ops-file"><Icon name="list" />choose a file<input type="file" accept=".csv,.txt,text/csv,text/plain" aria-label="choose a csv file" onChange={e => void pick(e)} /></span>
                <span className="muted small">{filename ? <><span className="keep">{filename}</span> · </> : null}{lines ? `${count(Math.max(0, lines - 1))} rows under the headings` : 'or paste the list above'}</span>
              </div>
            </div>

            {outcome ? (
              <section className="admin-section">
                <h2>what this list would do</h2>
                <Outcome outcome={outcome} />
                {outcome.created ? null : <Note tone="warn">nothing in this list can be imported. put right what is listed above and check it again.</Note>}
              </section>
            ) : null}
            {says ? <Note tone="bad">{says}</Note> : null}
            <div className="admin-ops-foot">
              <span className="says">{outcome ? (outcome.created ? `importing makes ${plural(outcome.created, 'ticket')} that scan at the door, and takes their places from the same entry times as your own sales.` : '') : 'checking changes nothing.'}</span>
              <LinkButton to="/admin/partners" variant="ghost">cancel</LinkButton>
              {outcome && outcome.created > 0
                ? <Button type="submit" variant="primary" icon="check" busy={save.busy}>import {plural(outcome.created, 'ticket')}</Button>
                : <Button type="submit" variant="primary" icon="search" busy={check.busy}>check the list</Button>}
            </div>
          </form>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- lists imported so far ----

const ImportState = ({ i }: { i: OpsImportRow }) => (i.undone ? <Badge tone="off" line>undone</Badge> : i.used ? <Badge tone="ok">in use</Badge> : <Badge tone="off">not used yet</Badge>)

function Imports() {
  const partner = useQuery().get('partner') ?? ''
  const partners = useLoad(() => api.get<OpsPartner[]>('/api/admin/ops/partners'), [])
  const list = useLoad(() => api.get<OpsImportRow[]>(`/api/admin/ops/partner-imports${qs({ partner })}`), [partner])
  const some = !!partners.data?.some(p => p.active)
  return (
    <OpsPage title="partner sellers" sub="every list imported, the newest first. open one to see what was left out, or to undo it."
      actions={some ? <LinkButton to="/admin/partners/import" variant="primary" icon="download">import a list</LinkButton> : null}>
      {views('imports')}
      <div className="admin-ops-filters">
        <Field label="partner">
          <Select value={partner} onChange={e => navigate(`/admin/partners/imports${qs({ partner: e.target.value })}`, { replace: true, keepScroll: true })}>
            <option value="">every partner</option>
            {(partners.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
      </div>
      <Waiting of={list}>
        {rows => !rows.length ? <Empty>no lists imported yet.</Empty> : (
          <TableCard dim={list.loading}>
            <table className="table admin-ops-list">
              <thead><tr><th>imported (your clock)</th><th>partner</th><th>exhibition</th><th className="admin-ops-wide">file</th><th className="right">tickets made</th><th className="right admin-ops-wide">left out</th><th className="right">used</th><th>state</th></tr></thead>
              <tbody>
                {rows.map(i => (
                  <tr key={i.id} className="click" onClick={() => navigate(`/admin/partners/imports/${i.id}`)}>
                    <td><div className="admin-ops-two"><Link to={`/admin/partners/imports/${i.id}`} className="strong" onClick={e => e.stopPropagation()}>{atHere(i.created_at)}</Link><small className="keep">{i.by ? `by ${i.by}` : ''}</small></div></td>
                    <td className="keep">{i.partner}</td>
                    <td className="wrap"><div className="admin-ops-two"><span>{i.run}</span><small>{i.city}</small></div></td>
                    <td className="admin-ops-wide keep">{i.filename ?? <span className="admin-ops-zero">pasted</span>}</td>
                    <td className="right num">{count(i.created)}</td>
                    <td className="right num admin-ops-wide"><Num value={i.skipped} /></td>
                    <td className="right num"><Num value={i.used} /></td>
                    <td><ImportState i={i} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableCard>
        )}
      </Waiting>
    </OpsPage>
  )
}

// ---- one list ----

function OneImport({ id }: { id: string }) {
  const toast = useToast()
  const one = useLoad(() => api.get<OpsImport>(`/api/admin/ops/partner-imports/${encodeURIComponent(id)}`), [id])
  const [asking, setAsking] = useState(false)
  const undo = useAction(async () => { one.set(await api.post<OpsImport>(`/api/admin/ops/partner-imports/${encodeURIComponent(id)}/undo`)); setAsking(false); toast('list undone: its tickets are cancelled and their places are free') })
  return (
    <Waiting of={one}>
      {i => (
        <OpsPage
          title={<>list from <span className="keep">{i.partner}</span></>}
          sub={<span className="row wrapping" style={{ gap: 10 }}><span>{i.run} · {i.city} · imported {yourClock(i.created_at)}</span><ImportState i={i} /></span>}
          crumb={{ to: '/admin/partners/imports', label: 'imported lists' }}
          actions={i.can_undo ? <Button variant="ghost" icon="undo" onClick={() => setAsking(true)}>undo this list</Button> : null}
        >
          {i.undone ? <Note>this list was undone: its tickets are cancelled and no longer scan, and their places are free again.</Note>
            : !i.can_undo ? <Note>{plural(i.used, 'ticket')} from this list {i.used === 1 ? 'has' : 'have'} been used at the door, so it can no longer be undone.</Note>
            : <Note>none of these tickets has been used yet, so the list can still be undone.</Note>}
          <Kpis items={[
            { label: 'rows in the list', value: count(i.total), lead: true }, { label: 'tickets made', value: count(i.created), lead: true }, { label: 'rows left out', value: count(i.skipped), lead: true },
            { label: 'used at the door', value: count(i.used), lead: true }, { label: 'cancelled', value: count(i.voided), lead: true },
          ]} />
          <div className="admin-ops-card">
            <Facts rows={[
              ['partner', <Link className="link keep" to={`/admin/partners/${i.partner_id}`}>{i.partner}</Link>],
              ['exhibition', `${i.run} · ${i.city}`],
              ['file', <span className="keep">{i.filename ?? 'pasted'}</span>],
              ['imported by', <span className="keep">{i.by ?? '–'}</span>],
              ['imported', yourClock(i.created_at)],
            ]} />
          </div>
          {i.problems.length ? (
            <section className="admin-section"><h2>rows left out</h2><Problems problems={i.problems} skipped={i.skipped} /></section>
          ) : <p className="admin-ops-help">every row of the list became a ticket.</p>}
          <Sheet open={asking} onClose={() => setAsking(false)} title="undo this list?">
            <div className="stack" style={{ gap: 16 }}>
              <p className="muted">its {plural(i.created - i.voided, 'ticket')} will be cancelled and will no longer scan at the door. their places go back on sale. this cannot be put back: you would import the list again.</p>
              {undo.error ? <Note tone="bad">{undo.error.message}</Note> : null}
              <div className="admin-ops-foot"><Button variant="ghost" onClick={() => setAsking(false)}>keep the list</Button><Button variant="primary" icon="undo" busy={undo.busy} onClick={() => void undo.run()}>undo: cancel {plural(i.created - i.voided, 'ticket')}</Button></div>
            </div>
          </Sheet>
        </OpsPage>
      )}
    </Waiting>
  )
}
