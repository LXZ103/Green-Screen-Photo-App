import React, { useCallback, useEffect, useRef, useState } from 'react'
import { cleanError } from '../../shared/friendly'
import { Icon, type IconName } from '../theme/Icon'
import { sameValue, settingsPatch, type AdminSettings, type Light } from './helpers'

export function Slider({ label, value, min = 0, max = 1, step = 0.01, onChange, fmt, disabled }: { label: string; value: number; min?: number; max?: number; step?: number; onChange(v: number): void; fmt?: (v: number) => string; disabled?: boolean }) {
  const id = React.useId()
  return (
    <div className="ad-slider">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))} />
      <output htmlFor={id}>{fmt ? fmt(value) : value.toFixed(2)}</output>
    </div>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`ad-toggle${disabled ? ' off' : ''}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span className="tr" /> <span>{label}{hint && <small>{hint}</small>}</span>
    </label>
  )
}

/** one of a few choices. `names` gives each choice its words on screen. */
/** `stack`: one choice on each line, for long names in a narrow card (they would wrap unevenly side by side) */
export function Seg<T extends string>({ value, options, onChange, label, names, stack }: { value: T; options: readonly T[]; onChange(v: T): void; label: string; names?: Partial<Record<T, string>>; stack?: boolean }) {
  return (
    <div className={stack ? 'ad-seg stack' : 'ad-seg'} role="radiogroup" aria-label={label}>
      {options.map(o => <button key={o} type="button" role="radio" aria-checked={o === value} onClick={() => onChange(o)}>{names?.[o] ?? o}</button>)}
    </div>
  )
}

export function Chip({ tone = 'idle', children }: { tone?: 'ok' | 'warn' | 'bad' | 'idle'; children: React.ReactNode }) {
  return <span className={`ad-chip ${tone}`}><b aria-hidden />{children}</span>
}
/** "not saved yet": shown wherever something was changed and has not gone to the booth */
export const Unsaved = () => <span className="ad-chip warn" role="status"><b aria-hidden />not saved yet</span>

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return <label className="ad-field"><span>{label}</span>{children}{hint && !error && <small>{hint}</small>}{error && <small className="ad-bad" role="alert">{error}</small>}</label>
}
/** like Field, for a group of buttons or switches (a label must not wrap them) */
export function Group({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return <div className="ad-field" role="group" aria-label={label}><span>{label}</span>{children}{hint && !error && <small>{hint}</small>}{error && <small className="ad-bad" role="alert">{error}</small>}</div>
}
/** a box for a number that may be empty while it is being typed */
export function NumBox({ value, onChange, min, max, step, invalid, label, width }: { value: number | ''; onChange(v: number | ''): void; min?: number; max?: number; step?: number; invalid?: boolean; label?: string; width?: number }) {
  return <input type="number" inputMode="decimal" min={min} max={max} step={step} value={value} aria-label={label} aria-invalid={invalid || undefined} style={width ? { width } : undefined}
    onChange={e => onChange(e.target.value === '' || Number.isNaN(Number(e.target.value)) ? '' : Number(e.target.value))} />
}

/** a choice from a list, as one row: words on the left, the list on the right */
export function Pick({ label, value, onChange, options, disabled }: { label: string; value: string; onChange(v: string): void; options: [string, string][]; disabled?: boolean }) {
  return (
    <label className="ad-pick"><span>{label}</span>
      <select value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
    </label>
  )
}

/** one thing the booth knows about itself: a small light, what it is, how it is, and what can be done about it */
export function StatusRow({ icon, light, title, text, children }: { icon: IconName; light: Light; title: string; text: React.ReactNode; children?: React.ReactNode }) {
  const said = { ok: 'fine', warn: 'worth a look', bad: 'needs a hand', off: 'not known' }[light]
  return (
    <section className={`ad-ck lvl-${light}`} aria-label={title}>
      <span className="ad-ck-icon"><Icon name={icon} size={22} /><i role="img" aria-label={said} /></span>
      <div className="ad-ck-main"><h3>{title}</h3><p aria-live="polite">{text}</p>{children && <div className="ad-ck-do">{children}</div>}</div>
    </section>
  )
}

/** Asks before something that cannot be taken back. Esc or a click outside means no; the safe button has the focus. */
export function Confirm({ title, body, yes = 'delete', no = 'cancel', danger = true, busy, onYes, onNo }: { title: string; body: React.ReactNode; yes?: string; no?: string; danger?: boolean; busy?: boolean; onYes(): void; onNo(): void }) {
  const box = useRef<HTMLDivElement>(null)
  const noRef = useRef(onNo); noRef.current = onNo
  // what had the keyboard focus before the question opened (read while rendering: afterwards the question's own button has it)
  const [before] = useState(() => document.activeElement as HTMLElement | null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); noRef.current(); return }
      if (e.key !== 'Tab') return
      const all = Array.from(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
      if (!all.length) return
      const i = all.indexOf(document.activeElement as HTMLElement), n = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i + 1) % all.length
      e.preventDefault(); all[n].focus()
    }
    window.addEventListener('keydown', key, true)
    // afterwards the focus goes back where it was; if that control is gone (the thing was deleted), to the page bar
    return () => { window.removeEventListener('keydown', key, true); if (before?.isConnected && before !== document.body) before.focus(); else document.querySelector<HTMLElement>('.ad-tab[aria-selected=true]')?.focus() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const id = React.useId()
  return (
    <div className="ad-modal" onMouseDown={e => { if (e.target === e.currentTarget) onNo() }}>
      <div ref={box} role="alertdialog" aria-modal="true" aria-labelledby={`${id}t`} aria-describedby={`${id}b`}>
        <h3 id={`${id}t`}>{title}</h3><div id={`${id}b`} className="ad-modal-body">{body}</div>
        <div className="ad-row end">
          <button type="button" className="ad-btn ghost" onClick={onNo} autoFocus>{no}</button>
          <button type="button" className={`ad-btn ${danger ? 'danger' : 'white'}`} onClick={onYes} disabled={busy}>{busy ? 'working…' : yes}</button>
        </div>
      </div>
    </div>
  )
}

/** a short message at the bottom of the screen. `bad` ones stay a little longer. */
export function useToast() {
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const t = useRef<number>()
  const show = useCallback((text: string, bad = false) => {
    setMsg({ text, bad }); window.clearTimeout(t.current)
    t.current = window.setTimeout(() => setMsg(null), Math.min(9000, (bad ? 4200 : 2600) + text.length * 30))
  }, [])
  useEffect(() => () => window.clearTimeout(t.current), [])
  const node = msg ? <div className={`ad-toast${msg.bad ? ' bad' : ''}`} role={msg.bad ? 'alert' : 'status'}>{msg.text}</div> : null
  return [show, node] as const
}
/** what went wrong, in plain words, as a toast */
export const sayError = (toast: (t: string, bad?: boolean) => void) => (e: unknown) => toast(cleanError(e), true)

/** async loader with reload */
export function useLoad<T>(fn: () => Promise<T>, deps: React.DependencyList = []): { data?: T; error?: string; loading: boolean; reload(): void } {
  const [s, setS] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    setS(p => ({ ...p, loading: true }))
    fn().then(data => live && setS({ data, loading: false })).catch(e => live && setS(p => ({ data: p.data, error: cleanError(e), loading: false })))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n])
  const reload = useCallback(() => setN(x => x + 1), [])
  return { ...s, reload }
}

/**
 * The booth's settings as they are saved, and the only way the admin writes them.
 * `save(edit)` reads the settings fresh, applies the edit to that fresh copy and sends only what differs, so a card never
 * writes an old copy of everything over a change made elsewhere (the staff console, the paper counter, another card).
 */
export interface SettingsHandle {
  saved?: AdminSettings
  error?: string
  /** resolves with the settings as the booth now has them */
  save(edit: (fresh: AdminSettings) => AdminSettings): Promise<AdminSettings>
  reload(): Promise<AdminSettings | undefined>
}
/** sent on `window` after every save (detail: the settings as they are now), for whatever sits outside the page that saved */
export const SETTINGS_SAVED = 'imagine:settings-saved'
/** `pollMs`: also read the settings again this often, for things the booth changes by itself (the paper count). */
export function useSettings(pollMs = 0): SettingsHandle {
  const [saved, setSaved] = useState<AdminSettings>()
  const [error, setError] = useState<string>()
  const live = useRef(true), gen = useRef(0)
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const reload = useCallback(async () => {
    const g = gen.current
    try {
      const s = await window.booth.settings.get() as AdminSettings
      // a save that started in the meantime knows better than this older answer
      if (live.current && g === gen.current) { setSaved(p => (p && sameValue(p, s) ? p : s)); setError(undefined) }
      return s
    } catch (e) { if (live.current) setError(cleanError(e)); return undefined }
  }, [])
  useEffect(() => {
    void reload()
    if (!pollMs) return
    const t = window.setInterval(() => void reload(), pollMs)
    return () => window.clearInterval(t)
  }, [reload, pollMs])
  const save = useCallback(async (edit: (fresh: AdminSettings) => AdminSettings) => {
    gen.current++
    const fresh = await window.booth.settings.get() as AdminSettings
    const patch = settingsPatch(fresh, edit(structuredClone(fresh)))
    const next = Object.keys(patch).length ? await window.booth.settings.set(patch) as AdminSettings : fresh
    gen.current++
    if (live.current) setSaved(next)
    try { window.dispatchEvent(new CustomEvent(SETTINGS_SAVED, { detail: next })) } catch { /* nobody has to hear it */ }
    return next
  }, [])
  return { saved, error, save, reload }
}

/** The bar that appears when something on the page was changed: the one red button, and a way back. */
export function SaveBar({ show, saving, onSave, onUndo, problem, what = 'changes' }: { show: boolean; saving?: boolean; onSave(): void; onUndo(): void; problem?: string; what?: string }) {
  if (!show) return null
  return (
    <div className="ad-savebar" role="region" aria-label="changes that are not saved yet">
      <span className="ad-chip warn"><b aria-hidden />{problem ?? `your ${what} are not saved yet`}</span>
      <span className="sp" />
      <button type="button" className="ad-btn ghost" onClick={onUndo} disabled={saving}>undo changes</button>
      <button type="button" className="ad-btn primary" onClick={onSave} disabled={saving}>{saving ? 'saving…' : `save ${what}`}</button>
    </div>
  )
}

/** image from library file path (cached per session) */
const imgCache = new Map<string, Promise<string>>()
export function libImage(file: string): Promise<string> {
  if (!imgCache.has(file)) { const p = window.booth.library.imageUrl(file); p.catch(() => imgCache.delete(file)); imgCache.set(file, p) }
  return imgCache.get(file)!
}
export function invalidateLibImage(file?: string) { if (file) imgCache.delete(file) }
export function LibImg({ file, className = 'ad-thumb', alt = '' }: { file?: string; className?: string; alt?: string }) {
  const [src, setSrc] = useState<string>()
  useEffect(() => { let l = true; setSrc(undefined); if (file) libImage(file).then(s => l && setSrc(s)).catch(() => {}); return () => { l = false } }, [file])
  return src ? <img className={className} src={src} alt={alt} draggable={false} loading="lazy" /> : <div className={className} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} />
}

/** plays a camera stream; `mirror` only for the person looking at themselves */
export function LiveVideo({ stream, videoRef, className }: { stream: MediaStream | null; videoRef?: React.RefObject<HTMLVideoElement>; className?: string }) {
  const own = useRef<HTMLVideoElement>(null), ref = videoRef ?? own
  useEffect(() => { const v = ref.current; if (!v) return; v.srcObject = stream; if (stream) void v.play().catch(() => undefined) }, [stream, ref])
  return <video ref={ref} className={className} muted playsInline aria-label="live picture from the camera" />
}

/** moving between the admin's pages, and telling the frame that a page has changes that are not saved */
export type TabId = 'dashboard' | 'green' | 'hardware' | 'scenes' | 'layouts' | 'sharing' | 'settings' | 'testlab'
export interface AdminNav { go(tab: TabId): void; dirty(isDirty: boolean): void }
export const NavContext = React.createContext<AdminNav>({ go() {}, dirty() {} })
export const useNav = (): AdminNav => React.useContext(NavContext)
/** while `dirty`, the admin asks before leaving this page so nothing typed is lost without a word */
export function useUnsaved(dirty: boolean): void {
  const nav = useNav()
  useEffect(() => { nav.dirty(dirty); return () => nav.dirty(false) }, [dirty, nav])
}
/** a link to another page of the admin */
export function GoLink({ to, children }: { to: TabId; children: React.ReactNode }) {
  const nav = useNav()
  return <button type="button" className="ad-link" onClick={() => nav.go(to)}>{children}</button>
}
