import { useMemo, useState } from 'react'
import type { L, Locale, TaxRule } from '../../../shared/api'
import type { AdminVenue, VenueInput } from '../../../shared/api-admin'
import { api, qs } from '../../lib/api'
import { useLoad } from '../../lib/hooks'
import { Link, navigate } from '../../lib/router'
import { Field, Segmented, TextInput, useToast } from '../../ui/kit'
import { Both, Empty, MainButton, NumberField, Page, SaveBar, Section, SpanishNote, useForm, Waiting } from '../parts/parts'
import { money, plural } from '../parts/words'
import type { AdminPageProps } from '../types'

/** /admin/venues is the list · /admin/venues/new a new one · /admin/venues/<id> one venue */
export default function Venues({ rest }: AdminPageProps) {
  const [first] = rest.split('/').filter(Boolean)
  if (!first) return <VenueList />
  if (first === 'new') return <Page crumb={{ to: '/admin/venues', label: 'venues' }} title="new venue" sub="a place an exhibition is shown: it sets the clock, the money and the tax for everything sold there."><VenueForm existing={null} /></Page>
  return <Existing key={first} id={decodeURIComponent(first)} />
}

const TAX_MODE: Record<TaxRule['mode'], string> = { none: 'no tax', included: 'included in prices', added: 'added at checkout' }
const percent = (bps: number): string => String(bps / 100)
const taxWords = (t: TaxRule): string => (t.mode === 'none' ? 'no tax' : `${percent(t.rate_bps)}% ${t.label.en || 'tax'}, ${TAX_MODE[t.mode]}`)

function VenueList() {
  const list = useLoad(() => api.get<AdminVenue[]>('/api/admin/venues'), [])
  return (
    <Page title="venues" sub="where exhibitions are shown. a venue sets the time zone, the currency and the tax for its runs."
      actions={<MainButton icon="plus" onClick={() => navigate('/admin/venues/new')}>add a venue</MainButton>}>
      <Waiting of={list}>{rows => (!rows.length ? <Empty>no venues yet. add the first one.</Empty> : (
        <div className="bo-table-card scroll-x">
          <table className="table">
            <thead><tr><th>venue</th><th>clock</th><th>money</th><th className="bo-wide-only">tax</th><th className="right">runs</th></tr></thead>
            <tbody>
              {rows.map(v => (
                <tr key={v.id} className="click" onClick={() => navigate(`/admin/venues/${v.id}`)}>
                  <td><div className="bo-two-line"><Link to={`/admin/venues/${v.id}`} className="strong" onClick={e => e.stopPropagation()}>{v.name}</Link><small>{[v.city, v.region, v.country].filter(Boolean).join(', ')}</small></div></td>
                  <td className="keep">{v.timezone}</td>
                  <td className="keep">{v.currency}</td>
                  <td className="bo-wide-only">{taxWords(v.tax)}</td>
                  <td className="right num">{v.runs}</td>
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
  const one = useLoad(() => api.get<AdminVenue>(`/api/admin/venues/${encodeURIComponent(id)}`), [id])
  return (
    <Waiting of={one}>{v => (
      <Page crumb={{ to: '/admin/venues', label: 'venues' }} title={v.name} sub={`${[v.city, v.region, v.country].filter(Boolean).join(', ')} · ${plural(v.runs, 'run')}`}
        actions={v.runs ? <Link className="btn small ghost" to={`/admin/runs${qs({ q: v.name })}`}>its runs</Link> : null}>
        <VenueForm existing={v} onSaved={one.set} />
      </Page>
    )}</Waiting>
  )
}

interface Fields { name: string; city: string; region: string; country: string; address: string; timezone: string; currency: string; locale: Locale; tax_mode: TaxRule['mode']; rate: string; tax_label: L }
const blank = (): Fields => ({ name: '', city: '', region: '', country: '', address: '', timezone: '', currency: '', locale: 'en', tax_mode: 'none', rate: '', tax_label: { en: '', es: '' } })
const fromVenue = (v: AdminVenue): Fields => ({
  name: v.name, city: v.city, region: v.region ?? '', country: v.country, address: v.address, timezone: v.timezone, currency: v.currency, locale: v.locale,
  tax_mode: v.tax.mode, rate: v.tax.rate_bps ? percent(v.tax.rate_bps) : '', tax_label: v.tax.label ?? { en: '', es: '' },
})

/** the time somewhere right now, or null when the browser does not know that time zone */
function clockIn(timezone: string): string | null {
  if (!/^[A-Za-z]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(timezone.trim())) return null
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: timezone.trim(), weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date()) } catch { return null }
}
/** how a currency writes an amount, or null when the browser does not know that currency */
function moneyExample(currency: string): string | null {
  const code = currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(code)) return null
  try { if (!Intl.supportedValuesOf('currency').includes(code)) return null } catch { /* an older browser: let the server decide */ }
  try { return money(code === 'JPY' || code === 'KRW' ? 2500 : 250000, code).replace(/\s+/g, ' ') } catch { return null }
}
function countryName(code: string): string | null {
  if (!/^[A-Za-z]{2}$/.test(code.trim())) return null
  try { const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code.trim().toUpperCase()); return name && name.toUpperCase() !== code.trim().toUpperCase() ? name : null } catch { return null }
}

function VenueForm({ existing, onSaved }: { existing: AdminVenue | null; onSaved?: (v: AdminVenue) => void }) {
  const [f, setF] = useState<Fields>(() => (existing ? fromVenue(existing) : blank()))
  const set = (change: Partial<Fields>) => setF(now => ({ ...now, ...change }))
  const form = useForm()
  const toast = useToast()
  const zones = useMemo<string[]>(() => { try { return Intl.supportedValuesOf('timeZone') } catch { return [] } }, [])
  const clock = f.timezone.trim() ? clockIn(f.timezone) : null
  const example = f.currency.trim() ? moneyExample(f.currency) : null
  const country = f.country.trim() ? countryName(f.country) : null
  const currencyLocked = !!existing?.has_orders

  const save = () => form.run(async (problems, check) => {
    if (!f.name.trim()) problems.name = 'needed'
    if (!f.city.trim()) problems.city = 'needed'
    if (!f.country.trim()) problems.country = 'needed'
    else if (!country) problems.country = 'use a two-letter country code, like US or MX'
    if (!f.timezone.trim()) problems.timezone = 'needed'
    else if (!clock) problems.timezone = 'that is not a time zone we know: use one like America/Chicago'
    if (!f.currency.trim()) problems.currency = 'needed'
    else if (!example) problems.currency = 'use a three-letter currency code, like USD or EUR'
    let rate_bps = 0
    if (f.tax_mode !== 'none') {
      const text = f.rate.trim().replace(',', '.').replace(/%$/, '').trim()
      if (!text) problems['tax.rate_bps'] = 'say what the rate is, or choose "no tax"'
      else if (!/^\d{1,2}(\.\d{1,2})?$/.test(text)) problems['tax.rate_bps'] = 'use a percentage like 8.25'
      else {
        rate_bps = Math.round(Number(text) * 100)
        if (rate_bps <= 0) problems['tax.rate_bps'] = 'more than zero, or choose "no tax"'
        else if (rate_bps > 5000) problems['tax.rate_bps'] = 'at most 50%'
      }
      if (!f.tax_label.en.trim()) problems['tax.label.en'] = 'say what the tax is called, like sales tax or VAT'
    }
    const body: VenueInput = {
      name: f.name.trim(), city: f.city.trim(), region: f.region.trim() || null, country: f.country.trim().toUpperCase(), address: f.address.trim(),
      timezone: f.timezone.trim(), currency: f.currency.trim().toUpperCase(), locale: f.locale,
      tax: { mode: f.tax_mode, rate_bps: f.tax_mode === 'none' ? 0 : rate_bps, label: f.tax_mode === 'none' ? { en: f.tax_label.en, es: f.tax_label.es } : f.tax_label },
    }
    check()
    if (existing) {
      const saved = await api.put<AdminVenue>(`/api/admin/venues/${existing.id}`, body)
      setF(fromVenue(saved)); onSaved?.(saved)
      toast('saved')
    } else {
      const made = await api.post<AdminVenue>('/api/admin/venues', body)
      toast('saved')
      navigate(`/admin/venues/${made.id}`, { replace: true })
    }
  })

  return (
    <>
      <Section title="the place">
        <div className="admin-form">
          <Field label="name" error={form.say('name')} hint="as guests see it, like Navy Pier Festival Hall">
            <TextInput value={f.name} bad={!!form.err('name')} onChange={e => set({ name: e.target.value })} />
          </Field>
          <Field label="city" error={form.say('city')}>
            <TextInput value={f.city} bad={!!form.err('city')} onChange={e => set({ city: e.target.value })} />
          </Field>
          <Field label={<>state or region <span className="faint">(optional)</span></>} error={form.say('region')}>
            <TextInput value={f.region} onChange={e => set({ region: e.target.value })} />
          </Field>
          <Field label="country" error={form.say('country')} hint={country ?? 'two letters, like US, MX or GB'}>
            <TextInput value={f.country} bad={!!form.err('country')} maxLength={2} autoCapitalize="characters" style={{ textTransform: 'uppercase', maxWidth: 120 }} onChange={e => set({ country: e.target.value })} />
          </Field>
          <div className="full">
            <Field label="address" error={form.say('address')} hint="shown to guests, so they can find the door">
              <TextInput value={f.address} onChange={e => set({ address: e.target.value })} />
            </Field>
          </div>
        </div>
      </Section>

      <Section title="clock and money" hint="every date and time of a run here is on this clock, and every price in this currency.">
        <div className="admin-form">
          <Field label="time zone" error={form.say('timezone')} hint={clock ? `there it is now ${clock.toLowerCase()}` : 'a city\'s zone, like America/Chicago or Europe/Madrid'}>
            <TextInput value={f.timezone} bad={!!form.err('timezone')} list="bo-time-zones" autoCapitalize="none" spellCheck={false} placeholder="America/Chicago" onChange={e => set({ timezone: e.target.value })} />
          </Field>
          <datalist id="bo-time-zones">{zones.map(z => <option key={z} value={z} />)}</datalist>
          <Field label="currency" error={form.say('currency')}
            hint={currencyLocked ? `orders have been taken here in ${existing!.currency}, so the currency can no longer change` : example ? <>amounts look like <span className="keep">{example}</span></> : 'three letters, like USD, MXN or EUR'}>
            <TextInput value={f.currency} bad={!!form.err('currency')} maxLength={3} disabled={currencyLocked} autoCapitalize="characters" style={{ textTransform: 'uppercase', maxWidth: 120 }} onChange={e => set({ currency: e.target.value })} />
          </Field>
          <div className="stack full" style={{ gap: 6 }}>
            <span className="label small muted" style={{ fontWeight: 500 }}>the store's language here</span>
            <div><Segmented<Locale> label="the store's language at this venue" value={f.locale} onChange={locale => set({ locale })} options={[{ value: 'en', label: 'english' }, { value: 'es', label: 'spanish' }]} /></div>
            <span className="bo-help">what the store and the kiosks open in for this venue's exhibitions, until the guest chooses another.</span>
          </div>
        </div>
      </Section>

      <Section title="tax" hint="a change applies to new orders only: orders already made keep the tax they were made with.">
        <div className="stack" style={{ gap: 8 }}>
          <div><Segmented<TaxRule['mode']> label="how tax is charged" value={f.tax_mode} onChange={tax_mode => set({ tax_mode })} options={(['none', 'included', 'added'] as TaxRule['mode'][]).map(m => ({ value: m, label: TAX_MODE[m] }))} /></div>
          <span className="bo-help">
            {f.tax_mode === 'none' ? 'nothing about tax is shown to guests.'
              : f.tax_mode === 'included' ? 'the prices you set already contain the tax. the order shows how much of the total is tax.'
              : 'the prices you set are before tax. tax is its own line at checkout and is added to the total.'}
          </span>
        </div>
        {f.tax_mode !== 'none' ? (
          <div className="admin-form">
            <NumberField label="rate" unit="%" decimal value={f.rate} onChange={rate => set({ rate })} error={form.say('tax.rate_bps')} hint="as guests see it, like 8.25" placeholder="8.25" />
            <span />
            <Both label="what it is called" value={f.tax_label} onChange={tax_label => set({ tax_label })} error={form.say('tax.label')} hint="like sales tax, VAT or IVA" />
            <SpanishNote />
          </div>
        ) : null}
      </Section>

      <SaveBar form={form} onSave={save} cancelTo={existing ? undefined : '/admin/venues'} label={existing ? 'save' : 'add venue'} />
    </>
  )
}
