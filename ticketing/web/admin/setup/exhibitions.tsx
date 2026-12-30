import { useState } from 'react'
import type { Art, L } from '../../../shared/api'
import type { AdminExhibition, ExhibitionInput } from '../../../shared/api-admin'
import { currencyDigits } from '../../../shared/money'
import { api, ApiFailure, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, matchPath, navigate } from '../../lib/router'
import { Button, Field, Note, TextArea, TextInput, useToast } from '../../ui/kit'
import { Both, BothList, emptyL, Empty, MainButton, NumberField, Page, Problem, SaveBar, Section, SpanishNote, Switch, useForm, Waiting, wholeFrom, type Errors } from '../parts/parts'
import { WhenShared } from '../parts/share'
import { money, moneyFrom, moneyText, plural } from '../parts/words'
import type { AdminPageProps } from '../types'

/** /admin/exhibitions is the list · /admin/exhibitions/new a new one · /admin/exhibitions/<id> one exhibition */
export default function Exhibitions({ rest }: AdminPageProps) {
  const first = matchPath('/:first/*', rest)?.first
  if (!first) return <ExhibitionList />
  if (first === 'new') return <Page crumb={{ to: '/admin/exhibitions', label: 'exhibitions' }} title="new exhibition" sub="what it is called and what the store says about it. where and when it is shown is a run."><ExhibitionForm existing={null} /></Page>
  return <Existing key={first} id={first} />
}

function ExhibitionList() {
  const list = useLoad(() => api.get<AdminExhibition[]>('/api/admin/exhibitions'), [])
  const [busy, setBusy] = useState('')
  const toast = useToast()
  const flip = async (e: AdminExhibition, active: boolean) => {
    setBusy(e.id)
    try { const saved = await api.patch<AdminExhibition>(`/api/admin/exhibitions/${e.id}`, { active }); list.set((list.data ?? []).map(x => (x.id === saved.id ? saved : x))) }
    catch (err) { toast(err instanceof ApiFailure ? err.message : 'that could not be saved', true) }
    finally { setBusy('') }
  }
  return (
    <Page title="exhibitions" sub="the shows themselves: their names, texts and pictures. an exhibition is put on sale by giving it a run at a venue."
      actions={<MainButton icon="plus" onClick={() => navigate('/admin/exhibitions/new')}>add an exhibition</MainButton>}>
      <Waiting of={list}>{rows => (!rows.length ? <Empty>no exhibitions yet. add the first one.</Empty> : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th>exhibition</th><th className="bo-wide-only">a visit takes</th><th>runs</th><th className="bo-wide-only">gift vouchers</th><th>on</th></tr></thead>
            <tbody>
              {rows.map(e => (
                <tr key={e.id} className={`click ${e.active ? '' : 'bo-off'}`} onClick={() => navigate(`/admin/exhibitions/${e.id}`)}>
                  <td>
                    <div className="bo-two-line">
                      <Link to={`/admin/exhibitions/${e.id}`} className="strong" onClick={ev => ev.stopPropagation()}>{e.name}</Link>
                      <small>{e.short} · <span className="mono">{e.slug}</span></small>
                    </div>
                  </td>
                  <td className="bo-wide-only bo-nowrap">{e.duration_minutes} minutes</td>
                  <td className="bo-nowrap"><div className="bo-two-line"><span>{plural(e.runs, 'run')}</span>{e.runs_on_sale ? <small>{e.runs_on_sale} on sale</small> : null}</div></td>
                  <td className="bo-wide-only">{e.voucher ? plural(e.voucher.amounts.length, 'amount') : <span className="faint">none</span>}</td>
                  <td onClick={ev => ev.stopPropagation()}><Switch on={e.active} disabled={busy === e.id} label={<span className="sr">{e.name} on</span>} onChange={on => flip(e, on)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}</Waiting>
    </Page>
  )
}

function Existing({ id }: { id: string }) {
  const one = useLoad(() => api.get<AdminExhibition>(`/api/admin/exhibitions/${encodeURIComponent(id)}`), [id])
  return (
    <Waiting of={one}>{e => (
      <Page crumb={{ to: '/admin/exhibitions', label: 'exhibitions' }} title={e.name} sub={`${plural(e.runs, 'run')}${e.runs_on_sale ? ` · ${e.runs_on_sale} on sale` : ''}`}
        actions={<Link className="btn small ghost" to={`/admin/runs${qs({ q: e.name })}`}>its runs</Link>}>
        <ExhibitionForm existing={e} onSaved={one.set} />
      </Page>
    )}</Waiting>
  )
}

interface Fields {
  name: string; short: string; slug: string; duration: string; tint: string; active: boolean
  tagline: L; description: L; ages: L; highlights: L[]; good_to_know: L[]; faq: { q: L; a: L }[]
  art: Art
  gift: boolean; gift_title: L; gift_blurb: L; amounts: string[]
}
const blank = (): Fields => ({
  name: '', short: '', slug: '', duration: '60', tint: '#2a211a', active: true,
  tagline: emptyL(), description: emptyL(), ages: emptyL(), highlights: [], good_to_know: [], faq: [],
  art: { hero: '', card: '', tall: '', voucher: '' },
  gift: false, gift_title: emptyL(), gift_blurb: emptyL(), amounts: [],
})
const fromExhibition = (e: AdminExhibition, currency: string): Fields => ({
  name: e.name, short: e.short, slug: e.slug, duration: String(e.duration_minutes), tint: e.tint, active: e.active,
  tagline: e.content.tagline, description: e.content.description, ages: e.content.ages ?? emptyL(), highlights: e.content.highlights ?? [], good_to_know: e.content.good_to_know ?? [], faq: e.content.faq ?? [],
  art: { hero: e.art?.hero ?? '', card: e.art?.card ?? '', tall: e.art?.tall ?? '', voucher: e.art?.voucher ?? '' },
  gift: !!e.voucher, gift_title: e.voucher?.title ?? emptyL(), gift_blurb: e.voucher?.blurb ?? emptyL(), amounts: (e.voucher?.amounts ?? []).map(a => moneyText(a, currency)),
})
const slugify = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const filled = (l: L): boolean => !!(l.en.trim() || l.es.trim())
const PICTURES: { key: keyof Art; label: string; hint: string }[] = [
  { key: 'hero', label: 'hero', hint: 'wide: the top of the exhibition\'s page' },
  { key: 'card', label: 'card', hint: 'in the store\'s lists' },
  { key: 'tall', label: 'tall', hint: 'upright: tickets and narrow screens' },
  { key: 'voucher', label: 'voucher', hint: 'on the gift voucher' },
]

function ExhibitionForm({ existing, onSaved }: { existing: AdminExhibition | null; onSaved?: (e: AdminExhibition) => void }) {
  // voucher amounts are typed and shown in the money of the venues the exhibition runs at
  const currency = existing?.currencies[0] ?? 'USD'
  const mixed = !!existing && new Set(existing.currencies.map(currencyDigits)).size > 1
  const [f, setF] = useState<Fields>(() => (existing ? fromExhibition(existing, currency) : blank()))
  const [slugTouched, setSlugTouched] = useState(!!existing)
  const [nextAmount, setNextAmount] = useState('')
  const [amountProblem, setAmountProblem] = useState<string | null>(null)
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()

  const addAmount = (): void => {
    if (!nextAmount.trim()) return
    const local: Errors = {}
    const n = moneyFrom(nextAmount, currency, 'amount', local, { min: 1 })
    if (n === null) { setAmountProblem(local.amount); return }
    const text = moneyText(n, currency)
    setF(now => (now.amounts.includes(text) ? now : { ...now, amounts: [...now.amounts, text] }))
    setNextAmount(''); setAmountProblem(null)
  }

  const save = () => form.run(async (problems, check) => {
    if (!f.name.trim()) problems.name = 'needed'
    if (!f.short.trim()) problems.short = 'needed'
    if (!f.slug.trim()) problems.slug = 'needed'
    if (!f.tagline.en.trim()) problems['content.tagline.en'] = 'needed'
    if (!f.description.en.trim()) problems['content.description.en'] = 'needed'
    // rows left completely empty are dropped; a row with only spanish needs its english
    const highlights = f.highlights.filter(filled)
    const good_to_know = f.good_to_know.filter(filled)
    const faq = f.faq.filter(x => filled(x.q) || filled(x.a))
    highlights.forEach((h, i) => { if (!h.en.trim()) problems[`content.highlights.${i}.en`] = 'the english is needed' })
    good_to_know.forEach((h, i) => { if (!h.en.trim()) problems[`content.good_to_know.${i}.en`] = 'the english is needed' })
    faq.forEach((x, i) => { if (!x.q.en.trim()) problems[`content.faq.${i}.q.en`] = 'the question is needed in english'; else if (!x.a.en.trim()) problems[`content.faq.${i}.a.en`] = 'the answer is needed in english' })
    let amounts: number[] = []
    if (f.gift) {
      if (!f.gift_title.en.trim()) problems['voucher.title.en'] = 'needed'
      if (!f.gift_blurb.en.trim()) problems['voucher.blurb.en'] = 'needed'
      // an amount typed but not yet added counts too
      const typed = nextAmount.trim() ? [...f.amounts, nextAmount] : f.amounts
      amounts = [...new Set(typed.map(a => moneyFrom(a, currency, 'voucher.amounts', problems, { min: 1 })).filter((n): n is number => n !== null))].sort((a, b) => a - b)
      if (!amounts.length) problems['voucher.amounts'] ??= 'add at least one amount'
      else if (amounts.length > 8) problems['voucher.amounts'] ??= 'at most 8 amounts'
    }
    const body: ExhibitionInput = {
      slug: f.slug.trim(), name: f.name.trim(), short: f.short.trim(),
      content: { tagline: f.tagline, description: f.description, highlights, ages: f.ages, good_to_know, faq },
      art: f.art, tint: f.tint.trim().toLowerCase(), duration_minutes: wholeFrom(f.duration, 'duration_minutes', problems, { min: 5, max: 600 }) ?? 0,
      voucher: f.gift ? { title: f.gift_title, blurb: f.gift_blurb, amounts } : null, active: f.active,
    }
    if (!/^#[0-9a-f]{6}$/.test(body.tint)) problems.tint = 'use a colour like #2a211a'
    check()
    set({ highlights, good_to_know, faq })
    if (existing) {
      const saved = await api.put<AdminExhibition>(`/api/admin/exhibitions/${existing.id}`, body)
      setF(fromExhibition(saved, currency)); setNextAmount(''); setAmountProblem(null); onSaved?.(saved)
      toast('saved')
    } else {
      const made = await api.post<AdminExhibition>('/api/admin/exhibitions', body)
      toast('saved: give it a run to put it on sale')
      navigate(`/admin/exhibitions/${made.id}`, { replace: true })
    }
  })

  return (
    <>
      <Section title="the basics">
        <div className="admin-form">
          <Field label="name" error={form.say('name')} hint="as guests see it, like Titanic: The Exhibition">
            <TextInput value={f.name} bad={!!form.err('name')} onChange={e => { const name = e.target.value; set(slugTouched ? { name } : { name, slug: slugify(name) }) }} />
          </Field>
          <Field label="short name" error={form.say('short')} hint="for tight places like tickets and lists, like Titanic">
            <TextInput value={f.short} bad={!!form.err('short')} onChange={e => set({ short: e.target.value })} />
          </Field>
          <Field label="short address" error={form.say('slug')} hint={<>its page in the store, where guests choose the city, is <span className="keep">/e/{f.slug || '…'}</span>. small letters, numbers and dashes. a run's own address starts from it.{existing ? ' changing it breaks links people already have.' : ''}</>}>
            <TextInput value={f.slug} bad={!!form.err('slug')} onChange={e => { setSlugTouched(true); set({ slug: e.target.value }) }} />
          </Field>
          <NumberField label="a visit takes about" unit="minutes" value={f.duration} onChange={duration => set({ duration })} error={form.say('duration_minutes')} />
          <div className="stack bo-field" style={{ gap: 6 }}>
            <span className="label small muted" style={{ fontWeight: 500 }}>tint colour</span>
            <div className="bo-colour">
              <input type="color" aria-label="pick the tint colour" value={/^#[0-9a-fA-F]{6}$/.test(f.tint) ? f.tint : '#000000'} onChange={e => set({ tint: e.target.value })} />
              <TextInput aria-label="tint colour as a code" value={f.tint} bad={!!form.err('tint')} onChange={e => set({ tint: e.target.value })} style={{ maxWidth: 160 }} />
            </div>
            {form.err('tint') ? <Problem>{form.say('tint')}</Problem> : <span className="bo-help">a dark colour that washes over the exhibition's pages in the store.</span>}
          </div>
          <div className="stack bo-field" style={{ gap: 6 }}>
            <Switch on={f.active} onChange={active => set({ active })} label="switched on" hint={f.active ? 'its runs can be on sale' : 'switched off: none of its runs can go on sale'} />
            <Problem>{form.say('active')}</Problem>
          </div>
        </div>
      </Section>

      <Section title="what the store says" hint="english on the left, spanish on the right.">
        <div className="admin-form">
          <SpanishNote />
          <Both label="tagline" value={f.tagline} onChange={tagline => set({ tagline })} error={form.say('content.tagline')} hint="one line under the name" />
          <Both label="description" area rows={6} value={f.description} onChange={description => set({ description })} error={form.say('content.description')} />
          <Both label="ages" optional value={f.ages} onChange={ages => set({ ages })} error={form.say('content.ages')} hint="like all ages, or 8 and up" />
          <BothList label="highlights" hint="short lines about what there is to see. up to 12." add="add a highlight" value={f.highlights} onChange={highlights => set({ highlights })} error={i => form.say(`content.highlights.${i}`)} />
          {!f.highlights.length ? <Problem full>{form.say('content.highlights')}</Problem> : null}
          <BothList label="good to know" hint="practical things: bags, wheelchairs, photos. up to 12." add="add a thing to know" value={f.good_to_know} onChange={good_to_know => set({ good_to_know })} error={i => form.say(`content.good_to_know.${i}`)} />
          <div className="stack full" style={{ gap: 10 }}>
            <div><div className="bo-group-label">questions and answers</div><div className="bo-help">shown at the foot of the exhibition's page. up to 30.</div></div>
            {f.faq.map((x, i) => {
              const problem = form.say(`content.faq.${i}`)
              const change = (part: 'q' | 'a', lang: 'en' | 'es', text: string) => set({ faq: f.faq.map((y, j) => (j === i ? { ...y, [part]: { ...y[part], [lang]: text } } : y)) })
              return (
                <div key={i} className="bo-list-row qa bo-field">
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="bo-two">
                      <Field label={`question ${i + 1} · english`}><TextInput lang="en" value={x.q.en} onChange={e => change('q', 'en', e.target.value)} /></Field>
                      <Field label="spanish"><TextInput lang="es" value={x.q.es} onChange={e => change('q', 'es', e.target.value)} /></Field>
                    </div>
                    <div className="bo-two">
                      <Field label="answer · english"><TextArea lang="en" rows={2} style={{ minHeight: 76 }} value={x.a.en} onChange={e => change('a', 'en', e.target.value)} /></Field>
                      <Field label="spanish"><TextArea lang="es" rows={2} style={{ minHeight: 76 }} value={x.a.es} onChange={e => change('a', 'es', e.target.value)} /></Field>
                    </div>
                    <Problem>{problem}</Problem>
                  </div>
                  <Button size="small" icon="trash" aria-label={`remove question ${i + 1}`} onClick={() => set({ faq: f.faq.filter((_y, j) => j !== i) })} />
                </div>
              )
            })}
            <div><Button size="small" icon="plus" onClick={() => set({ faq: [...f.faq, { q: emptyL(), a: emptyL() }] })}>add a question</Button></div>
          </div>
        </div>
      </Section>

      <Section title="pictures" hint="each is the address of a picture file on this site, like /exhibits/titanic/hero.jpg. pictures are added with the site's own files; there is no upload here. left empty, the store shows a plain tinted panel.">
        <div className="admin-form">
          {PICTURES.map(p => (
            <Field key={p.key} label={p.label} error={form.say(`art.${p.key}`)} hint={p.hint}>
              <span className="bo-pic">
                <span className="thumb">{f.art[p.key].startsWith('/') ? <img src={f.art[p.key]} alt="" onError={e => { e.currentTarget.style.visibility = 'hidden' }} onLoad={e => { e.currentTarget.style.visibility = 'visible' }} /> : 'none'}</span>
                <TextInput value={f.art[p.key]} bad={!!form.err(`art.${p.key}`)} placeholder={`/exhibits/${f.slug || 'name'}/${p.key}.jpg`} onChange={e => set({ art: { ...f.art, [p.key]: e.target.value } })} />
              </span>
            </Field>
          ))}
        </div>
      </Section>

      {existing ? <WhenShared exhibition={existing.id} saved={existing} /> : null}

      <Section title="gift vouchers" hint="a voucher is bought for a fixed amount and then spent like money on any later order in the same currency.">
        <Switch on={f.gift} onChange={gift => set({ gift })} label="sell gift vouchers with this exhibition's design" hint={f.gift ? 'offered in the store' : 'not offered'} />
        {f.gift ? (
          <div className="admin-form">
            <Both label="title" value={f.gift_title} onChange={gift_title => set({ gift_title })} error={form.say('voucher.title')} hint="like a night at the Titanic" />
            <Both label="a line about it" area rows={2} value={f.gift_blurb} onChange={gift_blurb => set({ gift_blurb })} error={form.say('voucher.blurb')} />
            <div className="stack full bo-field" style={{ gap: 8 }}>
              <div><div className="bo-group-label">amounts to choose from</div><div className="bo-help">in the money of the venue it is bought at{existing?.currencies.length ? ` (${existing.currencies.join(', ')})` : ''}. up to 8.</div></div>
              {f.amounts.length ? (
                <div className="bo-chips">
                  {f.amounts.map(a => {
                    const n = moneyFrom(a, currency, 'x', {})
                    return <span key={a} className="bo-chip num">{n === null ? a : money(n, currency)}<button type="button" aria-label={`remove ${a}`} onClick={() => set({ amounts: f.amounts.filter(x => x !== a) })}>×</button></span>
                  })}
                </div>
              ) : null}
              <div className="bo-inline">
                <span className="bo-with-unit" style={{ width: 200 }}>
                  <TextInput className="small" inputMode="decimal" aria-label="an amount to add" placeholder={moneyText(2500, currency)} value={nextAmount} bad={!!(form.err('voucher.amounts') ?? amountProblem)}
                    onChange={e => { setNextAmount(e.target.value); setAmountProblem(null) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addAmount() } }} />
                  <span>{currency}</span>
                </span>
                <Button size="small" icon="plus" disabled={!nextAmount.trim() || f.amounts.length >= 8} onClick={() => addAmount()}>add amount</Button>
              </div>
              <Problem>{form.say('voucher.amounts') ?? amountProblem}</Problem>
              {mixed ? <Note tone="warn">this exhibition runs in currencies that count differently ({existing!.currencies.join(', ')}). the same numbers are offered in each, so check they make sense in every one.</Note> : null}
            </div>
          </div>
        ) : null}
      </Section>

      <SaveBar form={form} onSave={save} cancelTo={existing ? undefined : '/admin/exhibitions'} label={existing ? 'save' : 'add exhibition'} />
    </>
  )
}
