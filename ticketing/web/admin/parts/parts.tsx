import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import type { L } from '../../../shared/api'
import type { Paged } from '../../../shared/api-admin'
import { api, ApiFailure } from '../../lib/api'
import { Link, navigate, useQuery } from '../../lib/router'
import { Button, Field, Icon, Loading, Failed, Sheet, TextArea, TextInput, ToastText, type IconName } from '../../ui/kit'
import './parts.css'

// The pieces every back-office page here is built from: a page with its heading, forms that put the server's
// own words beside the field they are about, texts in two languages, money, switches, tabs and long lists.

// ---- a page and its sections ----

export function Page({ title, sub, crumb, actions, children }: { title: ReactNode; sub?: ReactNode; crumb?: { to: string; label: string }; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="admin-page">
      <header className="admin-head">
        <div style={{ flex: '1 1 320px', minWidth: 0 }}>
          {crumb ? <Link to={crumb.to} className="admin-crumb"><Icon name="chevron-left" size={14} />{crumb.label}</Link> : null}
          <h1>{title}</h1>
          {sub ? <div className="sub">{sub}</div> : null}
        </div>
        {actions ? <div className="admin-toolbar">{actions}</div> : null}
      </header>
      {children}
    </div>
  )
}

export function Section({ title, hint, actions, children }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="admin-section">
      <div className="bo-section-head">
        <div><h2 style={{ fontSize: 19 }}>{title}</h2>{hint ? <p>{hint}</p> : null}</div>
        {actions ? <div className="admin-toolbar">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="admin-empty">{children}</div>

/** how full something is: a white bar from nothing to everything */
export const Bar = ({ part, label }: { part: number; label?: string }) => (
  <div className="admin-bar" role="img" aria-label={label}><i style={{ '--part': Math.max(0, Math.min(1, part || 0)) } as CSSProperties} /></div>
)

/** what a page shows while its first answer is on the way, and when it could not be had */
export function Waiting<T>({ of, children }: { of: { data: T | undefined; error: ApiFailure | null; reload: () => void }; children: (data: T) => ReactNode }) {
  if (of.data === undefined) return of.error ? <Failed error={of.error} retry={of.reload} /> : <Loading />
  return <>{children(of.data)}</>
}

// ---- one red button to a view ----
// A dialog has its own main button, so while one is open the page's main button behind it goes quiet.

let openDialogs = 0
const watchers = new Set<() => void>()
const tell = () => watchers.forEach(w => w())
const watch = (w: () => void) => { watchers.add(w); return () => { watchers.delete(w) } }
const covers = () => openDialogs > 0
const InDialog = createContext(false)

export function MainButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; icon?: IconName; size?: 'small' | 'normal' | 'big' }) {
  const inside = useContext(InDialog)
  const covered = useSyncExternalStore(watch, covers, covers)
  return <Button variant={!inside && covered ? 'quiet' : 'primary'} {...props} />
}

/** a panel over the page. Typing in it never loses its place, whatever the page behind it does. */
export function Dialog({ open, onClose, title, wide, children }: { open: boolean; onClose: () => void; title: ReactNode; wide?: boolean; children: ReactNode }) {
  const latest = useRef(onClose)
  latest.current = onClose
  const close = useCallback(() => latest.current(), [])
  useEffect(() => {
    if (!open) return
    openDialogs++; tell()
    return () => { openDialogs--; tell() }
  }, [open])
  return (
    <Sheet open={open} onClose={close} title={title} wide={wide}>
      <InDialog.Provider value={true}><div className="bo-dialog">{children}</div></InDialog.Provider>
    </Sheet>
  )
}

// ---- forms ----

export type Errors = Record<string, string>
class Stop extends Error {}

export interface Form {
  busy: boolean
  /** a sentence about the whole form, when there is one */
  message: string | null
  /** the message for a field, or for anything inside it ("tax" also finds "tax.label.en"), as plain words: for asking whether there is one */
  err(name: string): string | undefined
  /** the same message, to show beside its field. It goes away as soon as that field is changed, and comes back only if saving finds it still wrong. */
  say(name: string): ReactNode
  /** messages no field on the screen has shown, so nothing the server says is ever lost */
  rest(): string[]
  /** does the work; check() stops it when the fields filled in so far have problems */
  run(work: (problems: Errors, check: () => void) => Promise<void>): Promise<void>
  clear(): void
}

/** keeps what is wrong with a form: found here before sending, or said by the server afterwards */
export function useForm(): Form {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [fixed, setFixed] = useState<ReadonlySet<string>>(new Set())
  const [message, setMessage] = useState<string | null>(null)
  const [failed, setFailed] = useState(0)
  const going = useRef(false)
  const shown = useRef(new Set<string>())
  shown.current = new Set()
  const left = Object.keys(errors).filter(key => !fixed.has(key))
  useEffect(() => {
    if (!failed) return
    // bring the first problem into view, in the dialog if one is open
    const scope = document.querySelector('.sheet') ?? document
    scope.querySelector('.field > .error, .bo-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [failed])
  useEffect(() => {
    if (!Object.keys(errors).length) return
    // a message has done its work once its field is being changed: typing, choosing, or pressing a button inside it
    const heard = (e: Event) => {
      const el = e.target instanceof Element ? e.target : null
      if (!el || (e.type === 'click' && !el.closest('button'))) return
      // the nearest field around it that is showing one of this form's messages: a plain field, or a row or group that holds several
      let box = el.closest('.field, .bo-field')
      let marks: HTMLElement[] = []
      while (box && !marks.length) {
        marks = [...box.querySelectorAll<HTMLElement>(`[data-bo-key^="${id} "]`)]
        box = box.parentElement?.closest('.field, .bo-field') ?? null
      }
      const keys = marks.map(m => (m.dataset.boKey ?? '').slice(id.length + 1)).filter(Boolean)
      // only once the field's own handler has kept what was typed: drawing the form again before that would put the old value back and lose the keystroke
      if (keys.length) setTimeout(() => setFixed(now => (keys.every(k => now.has(k)) ? now : new Set([...now, ...keys]))), 0)
    }
    const kinds = ['input', 'change', 'click']
    for (const kind of kinds) document.addEventListener(kind, heard, true)
    return () => { for (const kind of kinds) document.removeEventListener(kind, heard, true) }
  }, [errors, id])
  /** the message kept under this name, or under the first name inside it */
  const find = (name: string): string | undefined => {
    for (const key of left) if (key === name || key.startsWith(name + '.')) shown.current.add(key)
    return left.includes(name) ? name : left.find(key => key.startsWith(name + '.'))
  }
  return {
    busy,
    // "see the marked fields" is over once every marked field has been changed
    message: Object.keys(errors).length && !left.length ? null : message,
    err(name) { const key = find(name); return key === undefined ? undefined : errors[key] },
    say(name) { const key = find(name); return key === undefined ? undefined : <span data-bo-key={`${id} ${key}`}><ToastText text={errors[key]} /></span> },
    rest: () => left.filter(key => !shown.current.has(key)).map(key => `${key.replace(/[._]/g, ' ')}: ${errors[key]}`),
    async run(work) {
      if (going.current) return
      going.current = true; setBusy(true); setErrors({}); setFixed(new Set()); setMessage(null)
      const problems: Errors = {}
      try {
        await work(problems, () => { if (Object.keys(problems).length) throw new Stop() })
      } catch (e) {
        if (e instanceof Stop) { setErrors(problems); setMessage('some of that is missing or wrong: see the marked fields') }
        else if (e instanceof ApiFailure) { setErrors(e.fields ?? {}); setMessage(e.fields && Object.keys(e.fields).length ? 'that was not saved: see the marked fields' : e.message) }
        else setMessage(String((e as Error)?.message ?? e))
        setFailed(n => n + 1)
      } finally { going.current = false; setBusy(false) }
    },
    clear() { setErrors({}); setFixed(new Set()); setMessage(null) },
  }
}

/** what is wrong with something that is not a plain field: a row of hours, a choice, a list. Put it inside an element with the class "bo-field" and it goes away when that is changed. */
export const Problem = ({ children, full }: { children: ReactNode; full?: boolean }) => (children ? <span className={`bo-error bo-problem ${full ? 'full' : ''}`} role="alert">{children}</span> : null)

/** what a form says went wrong, with anything no field has shown */
export function Says({ form, idle }: { form: Form; idle?: ReactNode }) {
  const rest = form.rest()
  if (!form.message && !rest.length) return idle ? <span className="bo-says">{idle}</span> : <span className="bo-says" />
  return <span className="bo-says bad bo-error" role="alert"><ToastText text={[form.message, ...rest].filter(Boolean).join(' · ')} /></span>
}

/** the foot of a full-page form: what went wrong, a way back, and the one red button */
export function SaveBar({ form, label = 'save', onSave, cancelTo, idle, disabled }: { form: Form; label?: ReactNode; onSave: () => void; cancelTo?: string; idle?: ReactNode; disabled?: boolean }) {
  return (
    <div className="bo-savebar">
      <Says form={form} idle={idle} />
      {cancelTo ? <Link to={cancelTo} className="btn ghost">cancel</Link> : null}
      <MainButton onClick={onSave} busy={form.busy} disabled={disabled}>{label}</MainButton>
    </div>
  )
}

/** the foot of a dialog */
export function DialogFoot({ form, label, onSave, onCancel, disabled }: { form: Form; label: ReactNode; onSave: () => void; onCancel: () => void; disabled?: boolean }) {
  return (
    <div className="bo-dialog-foot">
      <Says form={form} />
      <Button variant="ghost" onClick={onCancel}>cancel</Button>
      <MainButton onClick={onSave} busy={form.busy} disabled={disabled}>{label}</MainButton>
    </div>
  )
}

// what people type is kept as they typed it, and turned into numbers when the form is sent

/** a whole number from a field; says so beside the field when it is not one */
export function wholeFrom(text: string, name: string, problems: Errors, o: { min?: number; max?: number; empty?: 'null' } = {}): number | null {
  const s = text.trim()
  if (!s) { if (o.empty !== 'null') problems[name] = 'needed'; return null }
  if (!/^\d+$/.test(s)) { problems[name] = 'use a whole number'; return null }
  const n = Number(s)
  if (o.min !== undefined && n < o.min) { problems[name] = `at least ${o.min}`; return null }
  if (o.max !== undefined && n > o.max) { problems[name] = `at most ${o.max}`; return null }
  return n
}

/** a field for a number that is still text while it is typed */
export function NumberField({ label, hint, error, value, onChange, unit, placeholder, disabled, decimal }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; value: string; onChange: (v: string) => void; unit?: string; placeholder?: string; disabled?: boolean; decimal?: boolean }) {
  const input = <TextInput inputMode={decimal ? 'decimal' : 'numeric'} value={value} bad={!!error} placeholder={placeholder} disabled={disabled} onChange={e => onChange(e.target.value)} />
  return <Field label={label} hint={hint} error={error}>{unit ? <span className="bo-with-unit">{input}<span>{unit}</span></span> : input}</Field>
}

// ---- texts in two languages ----

export const emptyL = (): L => ({ en: '', es: '' })

/** one text in english and spanish, side by side */
export function Both({ label, hint, value, onChange, error, area, rows = 3, optional }: { label: string; hint?: ReactNode; value: L; onChange: (v: L) => void; error?: ReactNode; area?: boolean; rows?: number; optional?: boolean }) {
  const input = (lang: 'en' | 'es') => area
    ? <TextArea rows={rows} lang={lang} value={value[lang]} style={{ minHeight: rows * 26 + 30 }} onChange={e => onChange({ ...value, [lang]: e.target.value })} />
    : <TextInput lang={lang} value={value[lang]} bad={lang === 'en' && !!error} onChange={e => onChange({ ...value, [lang]: e.target.value })} />
  return (
    <div className="bo-two full">
      <Field label={<>{label} · english{optional ? <span className="faint"> (optional)</span> : null}</>} hint={hint} error={error}>{input('en')}</Field>
      <Field label={<>{label} · spanish</>}>{input('es')}</Field>
    </div>
  )
}

/** said once in a form that has texts in two languages */
export const SpanishNote = () => <p className="bo-help full">a spanish text left empty shows the english one to spanish readers.</p>

/** a list of short texts in both languages: highlights, things to know */
export function BothList({ label, hint, value, onChange, error, add, area }: { label: string; hint?: ReactNode; value: L[]; onChange: (v: L[]) => void; error?: (i: number) => ReactNode; add: string; area?: boolean }) {
  const set = (i: number, lang: 'en' | 'es', text: string) => onChange(value.map((v, j) => (j === i ? { ...v, [lang]: text } : v)))
  return (
    <div className="stack full" style={{ gap: 10 }}>
      <div><div className="bo-group-label">{label}</div>{hint ? <div className="bo-help">{hint}</div> : null}</div>
      {value.length ? <div className="bo-list-row" aria-hidden="true"><span className="bo-lang">english</span><span className="bo-lang">spanish</span><span style={{ width: 40 }} /></div> : null}
      {value.map((v, i) => {
        const problem = error?.(i)
        const field = (lang: 'en' | 'es') => area
          ? <TextArea rows={2} lang={lang} style={{ minHeight: 76 }} aria-label={`${label} ${i + 1}, ${lang === 'en' ? 'english' : 'spanish'}`} value={v[lang]} onChange={e => set(i, lang, e.target.value)} />
          : <TextInput lang={lang} bad={lang === 'en' && !!problem} aria-label={`${label} ${i + 1}, ${lang === 'en' ? 'english' : 'spanish'}`} value={v[lang]} onChange={e => set(i, lang, e.target.value)} />
        return (
          <div key={i} className="stack bo-field" style={{ gap: 4 }}>
            <div className="bo-list-row">
              {field('en')}{field('es')}
              <Button size="small" icon="trash" aria-label={`remove ${label} ${i + 1}`} style={{ marginTop: 6 }} onClick={() => onChange(value.filter((_x, j) => j !== i))} />
            </div>
            <Problem>{problem}</Problem>
          </div>
        )
      })}
      <div><Button size="small" icon="plus" onClick={() => onChange([...value, emptyL()])}>{add}</Button></div>
    </div>
  )
}

// ---- small things ----

export function Switch({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (on: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="bo-switch" disabled={disabled} onClick={() => onChange(!on)}>
      <i />
      <span className="bo-switch-words"><span>{label}</span>{hint ? <small>{hint}</small> : null}</span>
    </button>
  )
}

export function Tabs({ tabs, current }: { tabs: { to: string; label: string }[]; current: string }) {
  const bar = useRef<HTMLElement>(null)
  // with more tabs than room the bar moves sideways: the open one goes to its middle, so that it is seen, and so are its neighbours
  useEffect(() => {
    const all = bar.current?.getBoundingClientRect(), open = bar.current?.querySelector('[aria-current]')?.getBoundingClientRect()
    if (all && open) bar.current!.scrollLeft += (open.left + open.right - all.left - all.right) / 2
  }, [current])
  return <nav ref={bar} className="bo-tabs" aria-label="parts of this page">{tabs.map(t => <Link key={t.to} to={t.to} aria-current={t.to === current ? 'page' : undefined}>{t.label}</Link>)}</nav>
}

export function Pager({ list, onPage, what }: { list: Paged<unknown>; onPage: (page: number) => void; what: string }) {
  if (!list.total) return null
  const from = list.page * list.per_page + 1
  return (
    <div className="bo-pager">
      <span className="num">{from}–{from + list.rows.length - 1} of {list.total} {what}</span>
      {list.page > 0 || list.has_more ? (
        <span className="row" style={{ gap: 8 }}>
          <Button size="small" icon="chevron-left" disabled={list.page === 0} onClick={() => onPage(list.page - 1)}>newer</Button>
          <Button size="small" disabled={!list.has_more} onClick={() => onPage(list.page + 1)}>older<Icon name="chevron-right" size={18} /></Button>
        </span>
      ) : null}
    </div>
  )
}

/** a search box that waits until typing stops before it asks */
export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  const [text, setText] = useState(value)
  const sent = useRef(value)
  const tell = useRef(onChange)
  tell.current = onChange
  useEffect(() => { if (value !== sent.current) { sent.current = value; setText(value) } }, [value])
  useEffect(() => {
    if (text === sent.current) return
    const timer = setTimeout(() => { sent.current = text; tell.current(text) }, 300)
    return () => clearTimeout(timer)
  }, [text])
  return (
    <label className="bo-search">
      <span className="sr">{label}</span>
      <Icon name="search" size={18} />
      <TextInput type="search" value={text} placeholder={placeholder} onChange={e => setText(e.target.value)} />
    </label>
  )
}

/**
 * What a list is searched for, and the way to another view of it. A guest's name or address may stand in no address, neither of a page nor of a request, because servers
 * and browsers write those down. So the word stays beside the page in the browser's history, and whoever comes back from an opened order finds the same search.
 * A link inside the app can bring one along, such as an order's number
 */
export function useSearch(name: string): [word: string, show: (to: string, word: string) => void] {
  const linked = useQuery().get(name) ?? '', kept: unknown = history.state?.[name]
  const [, draw] = useState(0)
  return [typeof kept === 'string' ? kept : linked, (to, word) => {
    // the address says no more than that something is looked for. With that the menu leads back to the whole list: a link to the address somebody is at does nothing
    const at = word ? `${to}${to.includes('?') ? '&' : '?'}find=1` : to
    navigate(at, { replace: true, keepScroll: true })
    history.replaceState({ ...history.state, [name]: word }, '', at)
    draw(n => n + 1)   // (the address may be the same as before)
  }]
}
/** one page of a list, by the filters in its address. With a search word it is asked for in the body */
export const findIn = <T,>(path: string, filters: string, word: Record<string, string>): Promise<T> =>
  Object.values(word).some(Boolean) ? api.post<T>(`${path}/find`, { ...Object.fromEntries(new URLSearchParams(filters)), ...word }) : api.get<T>(path + filters)

/** copies a text and says so, or that it could not */
export function CopyButton({ text, label = 'copy', onCopied, white }: { text: string; label?: string; onCopied?: () => void; white?: boolean }) {
  const [said, setSaid] = useState<'copied' | 'could not copy' | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)   // (a second press is answered for as long as the first)
  const copy = async () => {
    let done = true
    try { await navigator.clipboard.writeText(text) }
    catch {
      // an older browser, or a page that may not use the clipboard: select-and-copy the old way
      const area = document.createElement('textarea')
      area.value = text; area.style.position = 'fixed'; area.style.opacity = '0'
      document.body.appendChild(area); area.select()
      try { done = document.execCommand('copy') } catch { done = false } finally { area.remove() }
    }
    setSaid(done ? 'copied' : 'could not copy')
    if (done) onCopied?.()
    clearTimeout(timer.current); timer.current = setTimeout(() => setSaid(null), 2500)
  }
  return <Button variant={white ? 'white' : 'quiet'} icon={said === 'copied' ? 'check' : 'copy'} onClick={copy}>{said ?? label}</Button>
}

/** asks once more before something that matters, and says plainly what will and will not happen */
export function Confirm({ open, title, children, label, onYes, onClose, busy, error }: { open: boolean; title: ReactNode; children: ReactNode; label: ReactNode; onYes: () => void; onClose: () => void; busy?: boolean; error?: string | null }) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <div className="stack muted" style={{ fontSize: 15 }}>{children}</div>
      <div className="bo-dialog-foot">
        <span className="bo-says" role={error ? 'alert' : undefined}>{error}</span>
        <Button variant="ghost" onClick={onClose}>cancel</Button>
        <MainButton onClick={onYes} busy={busy}>{label}</MainButton>
      </div>
    </Dialog>
  )
}
