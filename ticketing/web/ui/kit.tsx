import QRCode from 'qrcode'
import { Component, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import type { ApiFailure } from '../lib/api'

// The building blocks every screen is made of. Styles are in base.css.

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'quiet' | 'primary' | 'ghost' | 'white'; size?: 'small' | 'normal' | 'big'; block?: boolean; busy?: boolean; icon?: IconName }
export function Button({ variant = 'quiet', size = 'normal', block, busy, icon, className = '', children, disabled, type = 'button', ...rest }: BtnProps) {
  const cls = ['btn', variant !== 'quiet' && variant, size !== 'normal' && size, block && 'block', !children && icon && 'icon', className].filter(Boolean).join(' ')
  return (
    <button type={type} className={cls} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <span className="spinner small" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  )
}

export function Field({ label, hint, error, children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
      {error ? <span className="error" role="alert">{asWritten(error)}</span> : hint ? <span className="hint">{asWritten(hint)}</span> : null}
    </label>
  )
}
export const TextInput = ({ className = '', bad, ...rest }: InputHTMLAttributes<HTMLInputElement> & { bad?: boolean }) => <input className={`input ${bad ? 'bad' : ''} ${className}`} aria-invalid={bad || undefined} {...rest} />
export const TextArea = ({ className = '', ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className={`input ${className}`} {...rest} />
export const Select = ({ className = '', children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={`input ${className}`} {...rest}>{children}</select>

export function Stepper({ value, onChange, min = 0, max = 99, big, label, words = ['fewer', 'more'] }: { value: number; onChange: (n: number) => void; min?: number; max?: number; big?: boolean; label: string; /** what the two buttons are called, for people who cannot see them */ words?: [string, string] }) {
  return (
    <span className={`stepper ${big ? 'big' : ''}`} role="group" aria-label={label}>
      <button type="button" aria-label={`${words[0]}: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={`${words[1]}: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </span>
  )
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label?: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(o => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export const Badge = ({ tone, line, children }: { tone?: 'ok' | 'warn' | 'bad' | 'off'; line?: boolean; children: ReactNode }) => <span className={`badge ${tone ?? ''} ${line ? 'line' : ''}`}>{children}</span>
export const Note = ({ tone, children }: { tone?: 'ok' | 'warn' | 'bad'; children: ReactNode }) => <div className={`note ${tone ?? ''}`} role={tone === 'bad' ? 'alert' : undefined}>{asWritten(children)}</div>
/** label and spoken are what a screen reader says: the staff screens are in English, the store gives its own words */
export const Spinner = ({ small, label = 'loading' }: { small?: boolean; label?: string }) => <span className={`spinner ${small ? 'small' : ''}`} role="status" aria-label={label} />
export const Loading = ({ label, spoken }: { label?: string; spoken?: string }) => <div className="center"><Spinner label={spoken} />{label ? <p className="muted">{label}</p> : null}</div>
export const Wordmark = ({ size = 22 }: { size?: number }) => <span className="wordmark" style={{ fontSize: size }} role="img" aria-label="imagine" />

/** what to show when loading failed: the reason in plain words and a way to try again */
export function Failed({ error, retry, label = 'try again' }: { error: ApiFailure | Error; retry?: () => void; label?: string }) {
  return (
    <div className="center">
      <p className="strong">{asWritten(error.message)}</p>
      {retry ? <Button onClick={retry}>{label}</Button> : null}
    </div>
  )
}

/** shows something else when drawing what is inside it goes wrong, so nobody is left with an empty screen */
export class Safely extends Component<{ children: ReactNode; instead: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  render() { return this.state.broken ? this.props.instead : this.props.children }
}

const STOPS = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'
/** where Tab must go so it stays inside a panel: round to the other end, or back in when the focus is behind it. null = the browser's own next stop is inside too. */
export function nextInside(panel: HTMLElement, at: Element | null, back: boolean): HTMLElement | null {
  const stops = [...panel.querySelectorAll<HTMLElement>(STOPS)].filter(el => el.getClientRects().length)
  const [first = panel, last = panel] = [stops[0], stops[stops.length - 1]]
  if (!at || !panel.contains(at)) return back ? last : first
  if (back) return at === first || at === panel ? last : null
  return at === last ? first : null
}

/** the panels that are open, the top one last: only that one listens to the keyboard */
const panels: object[] = []

/** a panel over the page. Esc and a click outside close it; focus moves into it, stays there while it is open and comes back afterwards. Without onClose it cannot be put away, and nothing behind it can be read. */
export function Sheet({ open, onClose, title, wide, closeLabel = 'close', children }: { open: boolean; onClose?: () => void; title: ReactNode; wide?: boolean; closeLabel?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  // kept aside, so a page that draws itself again does not take the focus out of the field someone is typing in
  const close = useRef(onClose)
  close.current = onClose
  // what was pressed to open it. Read while drawing, because a field in the panel with autoFocus has the focus before the effect below runs.
  const opener = useRef<Element | null>(null)
  opener.current = open ? opener.current ?? document.activeElement : null
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    const me = {}
    panels.push(me)
    const before = opener.current as HTMLElement | null
    const key = (e: KeyboardEvent) => {
      if (panels[panels.length - 1] !== me) return
      if (e.key === 'Escape') close.current?.()
      const to = e.key === 'Tab' && ref.current ? nextInside(ref.current, document.activeElement, e.shiftKey) : null
      if (to) { e.preventDefault(); to.focus() }
    }
    document.addEventListener('keydown', key)
    document.body.style.overflow = 'hidden'
    ref.current?.focus()
    return () => {
      panels.splice(panels.indexOf(me), 1); document.removeEventListener('keydown', key)
      if (!panels.length) document.body.style.overflow = ''   // two panels can go at once, the lower one first
      before?.focus?.()
    }
  }, [open])
  if (!open) return null
  return (
    <div className={`sheet-back no-print ${onClose ? '' : 'shut'}`} onMouseDown={e => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
        <header>
          <h2 id={titleId}>{title}</h2>
          {onClose ? <Button size="small" icon="x" aria-label={closeLabel} onClick={onClose} /> : null}
        </header>
        {children}
      </div>
    </div>
  )
}

// ---- short messages that come and go ----
/** how long a message stays: long enough to read it, about fourteen letters a second, and never for ever */
export const toastTime = (text: string, bad?: boolean): number => Math.min(12_000, Math.max(bad ? 6000 : 3200, 1200 + text.length * 70))
/** the page writes everything small: an order number, a voucher code, a currency or an email address inside a message keeps its capitals */
const AS_WRITTEN = /(\S+@\S+|\b[A-Z]{1,3}\$|\b(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{2,}(?:-[A-Z0-9]+)*\b)/
export const ToastText = ({ text }: { text: string }) => <>{text.split(AS_WRITTEN).map((part, i) => (i % 2 ? <span key={i} className="keep">{part}</span> : part))}</>
/** the same for a hint, an error or a note that is one plain sentence: "only MX$390.00 is left" */
const asWritten = (words: ReactNode): ReactNode => (typeof words === 'string' ? <ToastText text={words} /> : words)

type Toast = { id: number; text: string; bad?: boolean }
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => {})
export const useToast = () => useContext(ToastContext)
export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([])
  const say = useCallback((text: string, bad?: boolean) => {
    const id = Date.now() + Math.random()
    setList(l => [...l.slice(-2), { id, text, bad }])
    setTimeout(() => setList(l => l.filter(t => t.id !== id)), toastTime(text, bad))
  }, [])
  return (
    <ToastContext.Provider value={say}>
      {children}
      <div className="toasts" aria-live="polite">{list.map(t => <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}><ToastText text={t.text} /></div>)}</div>
    </ToastContext.Provider>
  )
}

/** a QR code drawn as a picture that stays sharp at any size */
export function Qr({ value, size = 200, label }: { value: string; size?: number; label?: string }) {
  const path = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' })
    const n = qr.modules.size
    let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules.get(x, y)) d += `M${x} ${y}h1v1h-1z`
    return { d, n }
  }, [value])
  return (
    <span className="qr" style={{ width: size }}>
      <svg viewBox={`-2 -2 ${path.n + 4} ${path.n + 4}`} role="img" aria-label={label ?? 'qr code'} shapeRendering="crispEdges"><path d={path.d} fill="#000" /></svg>
    </span>
  )
}

// ---- icons: simple line drawings, 24 x 24 ----
const ICONS = {
  'arrow-left': 'M19 12H5m6-7l-7 7 7 7', 'arrow-right': 'M5 12h14m-6-7l7 7-7 7', 'chevron-left': 'M15 5l-7 7 7 7', 'chevron-right': 'M9 5l7 7-7 7', 'chevron-down': 'M5 9l7 7 7-7',
  check: 'M4 12.5l5 5L20 6.5', x: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
  calendar: 'M4 9h16M8 3v4m8-4v4M6 5h12a2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2z', clock: 'M12 7v5l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z',
  pin: 'M12 21s7-6.2 7-11.5A7 7 0 005 9.500C5 14.8 12 21 12 21zm0-9a2.500 2.500 0 100-5 2.500 2.500 0 000 5z',
  ticket: 'M4 8a2 2 0 012-2h12a2 2 0 012 2v2a2 2 0 000 4v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2a2 2 0 000-4V8zm10-2v12',
  camera: 'M4 8h3l1.500-2h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1zm8 8.500a3.500 3.500 0 100-7 3.500 3.500 0 000 7z',
  gift: 'M4 11h16v9H4zm-1-4h18v4H3zm9 0v13M12 7s-1-4-3.500-4S6 6 8 7m4 0s1-4 3.500-4S18 6 16 7',
  users: 'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1m18 0v-1a4 4 0 00-3-3.870M9.500 10a3.500 3.500 0 100-7 3.500 3.500 0 000 7zm6-6.800a3.500 3.500 0 010 6.600',
  search: 'M21 21l-4.300-4.300M11 18a7 7 0 100-14 7 7 0 000 14z', info: 'M12 11v6m0-9.500v.010M21 12a9 9 0 11-18 0 9 9 0 0118 0z', warning: 'M12 9v4m0 3.500v.010M10.300 3.900L2.500 17.500A2 2 0 004.200 20.500h15.600a2 2 0 001.700-3L13.700 3.900a2 2 0 00-3.400 0z',
  globe: 'M3 12h18M12 3a14 14 0 010 18 14 14 0 010-18zm9 9a9 9 0 11-18 0 9 9 0 0118 0z', download: 'M12 4v12m-5-5l5 5 5-5M5 20h14', print: 'M7 8V4h10v4M7 17H5a2 2 0 01-2-2v-5a2 2 0 012-2h14a2 2 0 012 2v5a2 2 0 01-2 2h-2M7 14h10v6H7z',
  scan: 'M4 8V6a2 2 0 012-2h2m8 0h2a2 2 0 012 2v2m0 8v2a2 2 0 01-2 2h-2m-8 0H6a2 2 0 01-2-2v-2M3 12h18', cash: 'M3 7h18v10H3zm9 7.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM6 10v4m12-4v4', card: 'M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm0 3h18M7 15h3',
  door: 'M6 21V4a1 1 0 011-1h10a1 1 0 011 1v17M3 21h18M14 12v.010', chart: 'M4 20V10m6 10V4m6 16v-7m4 7H2', settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zm8-3a8 8 0 01-.100 1.300l2 1.500-2 3.400-2.300-.900a8 8 0 01-2.300 1.300L15 21H9l-.300-2.400a8 8 0 01-2.300-1.300l-2.300.900-2-3.400 2-1.500A8 8 0 014 12a8 8 0 01.100-1.300l-2-1.500 2-3.400 2.300.900a8 8 0 012.300-1.300L9 3h6l.300 2.400a8 8 0 012.300 1.300l2.300-.900 2 3.400-2 1.500A8 8 0 0120 12z',
  mail: 'M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm0 0l9 6 9-6', home: 'M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6h-6v6H5a1 1 0 01-1-1v-8z', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', refresh: 'M20 11a8 8 0 00-14.500-4M4 4v4h4m-4 5a8 8 0 0014.500 4M20 20v-4h-4',
  star: 'M12 3.500l2.600 5.300 5.900.900-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900L3.500 9.700l5.900-.900L12 3.500z', tag: 'M3 12V4a1 1 0 011-1h8l9 9-9 9-9-9zm5-4.500v.010', lock: 'M7 11V8a5 5 0 0110 0v3M6 11h12a1 1 0 011 1v8a1 1 0 01-1 1H6a1 1 0 01-1-1v-8a1 1 0 011-1z', logout: 'M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 16l-4-4 4-4m-4 4h11',
  list: 'M8 6h12M8 12h12M8 18h12M4 6v.010M4 12v.010M4 18v.010', edit: 'M4 20h4L19 9l-4-4L4 16v4zm10-13l4 4', trash: 'M5 7h14M10 7V4h4v3m-7 0l1 13h8l1-13', copy: 'M9 9h10v11H9zM5 15V4h10', phone: 'M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zm4 15v.010',
  building: 'M5 21V5a1 1 0 011-1h8a1 1 0 011 1v16m0-11h3a1 1 0 011 1v10M3 21h18M9 8h2m-2 4h2m-2 4h2',
} as const
export type IconName = keyof typeof ICONS
export const Icon = ({ name, size = 20 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d={ICONS[name]} /></svg>
)
