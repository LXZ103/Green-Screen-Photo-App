import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { L, Locale } from '../../shared/api'
import { clockOnScreen, longDate, mediumDate, monthName, shortDate, tl } from '../../shared/format'
import { plural, translate, type Key, type PluralBase } from '../../shared/i18n/index'
import { formatMoney } from '../../shared/money'

export interface I18n {
  locale: Locale
  /** the guest picks a language: remembered on this device. keep: false when only an email speaks it, which is nobody's choice */
  setLocale(l: Locale, keep?: boolean): void
  /** a venue offers its own language: used only when we could not tell the guest's from their browser and they have not picked one */
  suggest(l: Locale): void
  /** the words for a key in the guest's language */
  t(key: Key, vars?: Record<string, string | number>): string
  /** like t, but what is filled in can be an element: a code that keeps its capitals, a link */
  tx(key: Key, vars: Record<string, ReactNode>): ReactNode
  /** picks the .one or .other wording by a number */
  n(base: PluralBase, count: number, vars?: Record<string, string | number>): string
  /** a text that comes in both languages from the server */
  tl(text: L | null | undefined): string
  /** short, with the currency's own sign ("$48.90"); where prices in several currencies meet, the page puts the letters beside it */
  money(amount: number, currency: string, country?: string): string
  date(date: string, style?: 'long' | 'short' | 'medium'): string
  month(month: string): string
  time(time: string): string
}

const Ctx = createContext<I18n | null>(null)
const STORE = 'is_locale'

/** sure = the guest picked it, a link asked for it (?lang=es), or their browser asks for it */
function firstLocale(): { locale: Locale; sure: boolean } {
  try {
    const asked = new URLSearchParams(location.search).get('lang')
    if (asked === 'en' || asked === 'es') { try { localStorage.setItem(STORE, asked) } catch { /* keep it for this visit */ } return { locale: asked, sure: true } }
  } catch { /* no address to read */ }
  try { const saved = localStorage.getItem(STORE); if (saved === 'en' || saved === 'es') return { locale: saved, sure: true } } catch { /* no storage */ }
  for (const lang of navigator.languages?.length ? navigator.languages : [navigator.language ?? '']) {
    const two = lang.toLowerCase().slice(0, 2)
    if (two === 'en' || two === 'es') return { locale: two, sure: true }
  }
  return { locale: 'en', sure: false }
}

export function LocaleProvider({ children, fixed }: { children: ReactNode; fixed?: Locale }) {
  const [state, setState] = useState(firstLocale)
  const locale = fixed ?? state.locale
  useEffect(() => { document.documentElement.lang = locale }, [locale])
  const value = useMemo<I18n>(() => ({
    locale,
    setLocale: (l, keep = true) => { setState({ locale: l, sure: true }); if (keep) try { localStorage.setItem(STORE, l) } catch { /* keep it for this visit */ } },
    suggest: l => setState(s => (s.sure || s.locale === l ? s : { locale: l, sure: false })),
    t: (key, vars) => translate(locale, key, vars),
    tx: (key, vars) => translate(locale, key).split(/(\{\w+\})/).map((part, i) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1]
      return <Fragment key={i}>{name && name in vars ? vars[name] : part}</Fragment>
    }),
    n: (base, count, vars) => plural(locale, base, count, vars),
    tl: text => tl(text, locale),
    money: (amount, currency, country) => formatMoney(amount, currency, locale, country, true),
    date: (date, style = 'long') => (style === 'long' ? longDate : style === 'short' ? shortDate : mediumDate)(date, locale),
    month: m => monthName(m, locale),
    time: time => clockOnScreen(time, locale),
  }), [locale])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useI18n(): I18n {
  const v = useContext(Ctx)
  if (!v) throw new Error('useI18n needs a LocaleProvider above it')
  return v
}

/** true when the guest picked a language themselves */
export const localeWasChosen = (): boolean => { try { return !!localStorage.getItem(STORE) } catch { return false } }
