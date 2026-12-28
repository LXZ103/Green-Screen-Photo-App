import type { Locale } from '../api'
import { en } from './en'
import { es } from './es'

export type Key = keyof typeof en
/** the part before .one / .other of the keys that come in a singular and a plural */
export type PluralBase = { [K in Key]: K extends `${infer B}.one` ? B : never }[Key]
const dicts: Record<Locale, Record<Key, string>> = { en, es }

export const hasKey = (key: string): key is Key => Object.prototype.hasOwnProperty.call(en, key)

/** the words for a key, with {name} places filled in */
export function translate(locale: Locale, key: Key, vars?: Record<string, string | number>): string {
  let s = dicts[locale][key] ?? en[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

/** picks key.one or key.other by the number */
export const plural = (locale: Locale, base: PluralBase, n: number, vars?: Record<string, string | number>): string =>
  translate(locale, `${base}.${n === 1 ? 'one' : 'other'}` as Key, { n, ...vars })
