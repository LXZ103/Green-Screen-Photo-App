import { useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { Locale } from '../../shared/api'
import { Icon, type IconName } from '../ui/kit'
import { LANGUAGES, type Words } from './words'

// The pieces every kiosk screen is built from. Everything to press is at least 64 px tall (see kiosk.css).

export type Step = 'when' | 'who' | 'extras' | 'email' | 'pay'

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'quiet' | 'primary' | 'ghost' | 'white'; big?: boolean; busy?: boolean; icon?: IconName; after?: IconName }
/** a kiosk button. primary = red: there is one on a screen, and it is the thing to press next. */
export function KButton({ variant = 'quiet', big, busy, icon, after, className = '', children, disabled, ...rest }: BtnProps) {
  const cls = ['btn', 'kiosk-btn', variant !== 'quiet' && variant, big && 'kiosk-big', className].filter(Boolean).join(' ')
  return (
    <button type="button" className={cls} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <span className="spinner small" /> : icon ? <Icon name={icon} size={24} /> : null}
      {children}
      {after && !busy ? <Icon name={after} size={24} /> : null}
    </button>
  )
}

/** the two languages, on every screen. The one in use is white. */
export function Lang({ locale, onChange, w, big }: { locale: Locale; onChange: (l: Locale) => void; w: Words; big?: boolean }) {
  return (
    <div className={`kiosk-lang ${big ? 'kiosk-lang-big' : ''}`} role="group" aria-label={w.t('lang.label')} onClick={e => e.stopPropagation()}>
      {LANGUAGES.map(l => (
        <button key={l.locale} type="button" lang={l.locale} aria-pressed={l.locale === locale} onClick={() => onChange(l.locale)}>{w.t(l.name)}</button>
      ))}
    </div>
  )
}

/** a number with a large − and + */
export function Counter({ value, onChange, max, name, w }: { value: number; onChange: (n: number) => void; max: number; name: string; w: Words }) {
  return (
    <span className="kiosk-count" role="group" aria-label={name}>
      <button type="button" aria-label={w.t('who.fewer', { name })} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))}><Icon name="minus" size={28} /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={w.t('who.more', { name })} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}><Icon name="plus" size={28} /></button>
    </span>
  )
}

export const PracticeStrip = ({ w }: { w: Words }) => <div className="practice kiosk-practice">{w.t('practice')}</div>

/** what went wrong or what changed, in plain words. Colour is a thin border only. */
export const Notice = ({ tone, children }: { tone?: 'warn' | 'bad'; children: ReactNode }) => <div className={`kiosk-notice ${tone ?? ''}`} role="status">{children}</div>

interface FrameProps {
  w: Words
  /** the exhibition's short name */
  name: string
  practice: boolean
  /** the steps this visit has, and which one this is; none on the last screen */
  steps: Step[]
  step?: Step
  onLocale: (l: Locale) => void
  onAgain: () => void
  onBack?: () => void
  /** the bar above the language buttons: the total and the one red button */
  foot?: ReactNode
  /** two columns side by side on a wide screen */
  wide?: boolean
  /** on a short screen, start at the top instead of the middle: for the step with typing, so an on-screen keyboard does not cover the field */
  top?: boolean
  children: ReactNode
}

/** every screen after the welcome: where you are at the top, the step itself, then what to press along the bottom, within reach on a tall screen */
export function Frame({ w, name, practice, steps, step, onLocale, onAgain, onBack, foot, wide, top, children }: FrameProps) {
  const at = step ? steps.indexOf(step) : -1
  return (
    <div className="kiosk-frame">
      {practice ? <PracticeStrip w={w} /> : null}
      <header className="kiosk-top">
        <span className="kiosk-brand"><span className="wordmark" role="img" aria-label="imagine" /><span className="kiosk-brand-name">{name}</span></span>
        {at >= 0 ? (
          <span className="kiosk-steps" aria-label={w.t('step', { n: at + 1, of: steps.length })}>
            <span>{w.t('step', { n: at + 1, of: steps.length })} · {w.t(`step.${steps[at]}`)}</span>
            <span className="kiosk-dots" aria-hidden="true">{steps.map((s, i) => <i key={s} className={i === at ? 'on' : i < at ? 'was' : ''} />)}</span>
          </span>
        ) : null}
      </header>
      <main className="kiosk-body">
        <div className={`kiosk-col ${wide ? 'kiosk-col-wide' : ''} ${top ? 'kiosk-col-top' : ''}`}>{children}</div>
      </main>
      <div className="kiosk-bottom">
        {foot ? <div className="kiosk-foot">{foot}</div> : null}
        <footer className="kiosk-util">
          <Lang locale={w.locale} onChange={onLocale} w={w} />
          <span className="kiosk-util-right">
            {onBack ? <KButton icon="arrow-left" onClick={onBack}>{w.t('back')}</KButton> : null}
            <KButton icon="refresh" onClick={onAgain}>{w.t('again')}</KButton>
          </span>
        </footer>
      </div>
    </div>
  )
}

/** the running total, as the server worked it out */
export function Total({ w, amount, busy, note }: { w: Words; amount: number | null; busy?: boolean; note?: ReactNode }) {
  return (
    <div className="kiosk-total" aria-live="polite">
      <span className="kiosk-total-label">{w.t('total')}{note ? <> · {note}</> : null}</span>
      <b className={busy ? 'kiosk-wait' : ''}>{amount === null ? '—' : w.money(amount)}</b>
    </div>
  )
}

/**
 * Pages a list instead of scrolling it: works out how many columns and rows fit in the room the screen really has,
 * shows that many, and puts clear previous / next buttons underneath when there are more.
 * Put it inside a Frame: it measures the frame's body and takes whatever height the rest of the step leaves.
 */
export function Paged<T>({ items, itemKey, children, minCol, maxCol, maxCols = 6, maxRows = 99, square, startAt = 0, w, labels, className = '' }: {
  items: T[]
  itemKey: (item: T) => string
  children: (item: T) => ReactNode
  /** the narrowest a column may be, in em */
  minCol: number
  /** the widest a column may grow, in em; without it columns share the whole width */
  maxCol?: number
  maxCols?: number
  maxRows?: number
  /** each item is a square with a few words under it (a code): as tall as it is wide, so it is sized to the room. Fewest pages first, then the largest size. */
  square?: boolean
  /** the item that should be on the page first shown */
  startAt?: number
  w: Words
  labels?: { previous: string; next: string }
  className?: string
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const pager = useRef<HTMLDivElement>(null)
  const seen = useRef({ key: '', row: 0, extra: 0 })
  const [fit, setFit] = useState<{ cols: number; rows: number; cell: number | null; row: number | null; ready: boolean }>({ cols: 1, rows: 1, cell: null, row: null, ready: false })
  const [page, setPage] = useState(0)
  const count = items.length
  const drawnCols = Math.min(fit.cols, Math.max(1, count))

  useLayoutEffect(() => {
    const box = wrap.current, g = grid.current
    const body = box?.closest<HTMLElement>('.kiosk-body'), col = box?.closest<HTMLElement>('.kiosk-col')
    if (!box || !g || !body || !col) return
    const measure = () => {
      const gs = getComputedStyle(g), bs = getComputedStyle(body)
      const em = parseFloat(gs.fontSize) || 16
      const gapX = parseFloat(gs.columnGap) || 0, gapY = parseFloat(gs.rowGap) || 0
      const boxGap = parseFloat(getComputedStyle(box).rowGap) || 0
      const width = g.clientWidth
      const pagerNeeds = (pager.current ? pager.current.offsetHeight : Math.max(64, 3.1 * em)) + boxGap
      const others = col.offsetHeight - box.offsetHeight
      const room = body.clientHeight - parseFloat(bs.paddingTop) - parseFloat(bs.paddingBottom) - others
      const cells = Array.from(g.children) as HTMLElement[]
      let cols: number, rows: number, cell: number | null = null, high: number | null = null

      if (square) {
        // what an item needs beyond its own width: the words under the code. The most seen in this room, so the size settles.
        const key = `${width}|${em}|${Math.round(room)}|${count}`
        if (seen.current.key !== key) seen.current = { key, row: 0, extra: 0 }
        for (const c of cells) seen.current.extra = Math.max(seen.current.extra, c.offsetHeight - c.offsetWidth)
        const extra = seen.current.extra || 5 * em
        const lo = minCol * em, hi = (maxCol ?? 1e4) * em
        let best: { cols: number; rows: number; cell: number; pages: number } | null = null
        for (let c = 1; c <= maxCols; c++) {
          const widest = Math.min(hi, (width - (c - 1) * gapX) / c)
          if (widest < lo && c > 1) break
          for (let r = 1; r <= maxRows; r++) {
            const all = c * r >= count
            const space = all ? room : room - pagerNeeds
            const size = Math.floor(Math.min(widest, (space - (r - 1) * gapY) / r - extra))
            if (size < lo) break
            const plan = { cols: c, rows: r, cell: size, pages: Math.ceil(count / (c * r)) }
            if (!best || plan.pages < best.pages || (plan.pages === best.pages && (plan.cell > best.cell + 1 || (plan.cell >= best.cell - 1 && plan.rows < best.rows)))) best = plan
            if (all) break
          }
        }
        if (!best) {
          // not even one fits at its smallest: one row, as large as the height allows
          const size = Math.floor(Math.max(0.6 * lo, Math.min(hi, width, room - (count > 1 ? pagerNeeds : 0) - extra)))
          best = { cols: Math.min(maxCols, Math.max(1, Math.floor((width + gapX) / (size + gapX)))), rows: 1, cell: size, pages: 1 }
        }
        cols = best.cols; rows = best.rows; cell = best.cell
        high = seen.current.extra ? best.cell + seen.current.extra : null   // every page's rows the same height, so turning a page moves nothing
      } else {
        cols = Math.min(maxCols, Math.max(1, Math.floor((width + gapX) / (minCol * em + gapX))))
        // every row is as tall as the tallest one seen at this width, so the page size does not jump about from page to page
        const key = `${width}|${em}|${drawnCols}`
        if (seen.current.key !== key) seen.current = { key, row: 0, extra: 0 }
        for (const c of cells) seen.current.row = Math.max(seen.current.row, c.offsetHeight)
        const row = seen.current.row || 4 * em
        const rowsIn = (h: number) => Math.min(maxRows, Math.max(1, Math.floor((h + gapY) / (row + gapY))))
        rows = rowsIn(room)
        if (count > cols * rows) rows = rowsIn(room - pagerNeeds)
      }
      setFit(f => (f.cols === cols && f.rows === rows && f.cell === cell && f.row === high && f.ready ? f : { cols, rows, cell, row: high, ready: true }))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(body); watch.observe(col)
    return () => watch.disconnect()
  }, [count, minCol, maxCol, maxCols, maxRows, square, drawnCols, fit.rows, fit.cell, fit.row])

  const size = Math.max(1, fit.cols * fit.rows)
  const pages = Math.max(1, Math.ceil(count / size))
  // open on the page that holds the item asked for; after that the guest decides: when a page comes to hold more or fewer, the row they pressed last, or the page they turned to, stays on the screen
  const stayAt = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (fit.ready) setPage(Math.min(pages - 1, Math.floor(Math.max(0, stayAt.current ?? startAt) / size)))
  }, [fit.ready, pages, size, startAt])
  const turn = (to: number) => { stayAt.current = to * size; setPage(to) }
  const at = Math.min(page, pages - 1)
  const shown = items.slice(at * size, at * size + size)
  const column = fit.cell ? `${fit.cell}px` : maxCol ? `minmax(0, ${maxCol}em)` : 'minmax(0, 1fr)'

  return (
    <div className={`kiosk-paged ${className}`} ref={wrap}>
      <div className="kiosk-grid" ref={grid} style={{ gridTemplateColumns: `repeat(${drawnCols}, ${column})`, gridAutoRows: fit.row ? `minmax(${fit.row}px, auto)` : undefined, visibility: fit.ready ? undefined : 'hidden' }}>
        {shown.map((item, i) => <div key={itemKey(item)} className="kiosk-cell" onClick={() => { stayAt.current = at * size + i }}>{children(item)}</div>)}
      </div>
      {pages > 1 ? (
        <div className="kiosk-pager" ref={pager}>
          <KButton icon="chevron-left" disabled={at === 0} onClick={() => turn(at - 1)}>{labels?.previous ?? w.t('previous')}</KButton>
          <span className="kiosk-pager-at" aria-live="polite">{w.t('when.pages', { page: at + 1, pages })}</span>
          <KButton after="chevron-right" disabled={at >= pages - 1} onClick={() => turn(at + 1)}>{labels?.next ?? w.t('more')}</KButton>
        </div>
      ) : null}
    </div>
  )
}

/** a panel over everything, for a question that cannot wait */
export function Over({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <div className="kiosk-over" role="alertdialog" aria-modal="true" onClick={onClick}>
      <div className="kiosk-over-card">{children}</div>
    </div>
  )
}
