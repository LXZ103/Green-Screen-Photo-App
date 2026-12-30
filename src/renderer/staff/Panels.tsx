// Staff console panels: status chip, scene strip, today's list, dialogs, help.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { BackgroundScene, Exhibit } from '../../shared/types'
import { assetUrl } from '../kiosk/assets'
import { clockLabel, itemStatus, keyLabel, notPrinted, type QueueView } from './staffLogic'
import type { Item } from './pipeline'
import { Icon, type IconName } from '../theme/Icon'

export function Chip({ item }: { item: Pick<Item, 'busy' | 'status' | 'failed' | 'printed' | 'pdfs' | 'print' | 'sharing' | 'practice'> }) {
  const s = itemStatus(item)
  return <span className={`st-chip tone-${s.tone}`} data-status={s.key}>{s.tone === 'busy' && <i className="st-spin" aria-hidden="true" />}{s.label}</span>
}

export function Toggle({ label, hint, on, onChange, icon, disabled }: { label: string; hint?: string; on: boolean; onChange(v: boolean): void; icon?: IconName; disabled?: boolean }) {
  return (
    <button className={`st-li st-toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} title={hint}>
      {icon && <Icon name={icon} />}
      <span className="st-li-text">{label}{hint && <small>{hint}</small>}</span>
      <i className="st-switch" aria-hidden="true" />
    </button>
  )
}

/** a dialog over the console: closes with esc (handled by the console) or a tap outside */
export function Modal({ title, onClose, wide, children, foot }: { title: ReactNode; onClose(): void; wide?: boolean; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <div className="st-modal" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onPointerDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`st-modal-card${wide ? ' wide' : ''}`} ref={ref} tabIndex={-1}>
        <header className="st-modal-head"><h2>{title}</h2><button className="st-btn ghost sm" onClick={onClose} aria-label="close (esc)"><Icon name="close" size={18} /> close</button></header>
        <div className="st-modal-body">{children}</div>
        {foot && <footer className="st-modal-foot">{foot}</footer>}
      </div>
    </div>
  )
}

// ─── scenes ───
function SceneThumb({ scene }: { scene: BackgroundScene }) {
  const [src, setSrc] = useState('')
  useEffect(() => { let d = false; assetUrl(scene.thumb || scene.file).then(u => { if (!d) setSrc(u) }).catch(() => {}); return () => { d = true } }, [scene.thumb, scene.file])
  return src ? <img src={src} alt="" draggable={false} /> : <span className="st-ph" />
}

export function SceneStrip({ scenes, categories, category, onCategory, selectedId, onSelect, numbered = true, title, exhibit, extra, adding }: {
  scenes: BackgroundScene[]; categories: string[]; category: string; onCategory(c: string): void
  selectedId?: string; onSelect(id: string): void; numbered?: boolean; title: string
  /** exhibit switcher (only when the booth has more than one exhibit) */
  exhibit?: { list: Exhibit[]; activeId: string; onChange(id: string): void }
  extra?: ReactNode
  /** a tap adds one more picture instead of choosing: scenes show a plus */
  adding?: boolean
}) {
  const sel = useRef<HTMLButtonElement>(null)
  /** the list of exhibits was last touched with the mouse or a finger. Then a choice gives the keyboard back to the screen; somebody who types a name into it still needs it */
  const tapped = useRef(false)
  useEffect(() => { sel.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [selectedId])
  return (
    <section className="st-scenes" aria-label={title}>
      <div className="st-scenes-head">
        <h3 className="im-eyebrow">{title}</h3>
        {extra}
        {exhibit && (
          <label className="st-exhibit">
            <span className="im-eyebrow">exhibit</span>
            <select value={exhibit.activeId} onPointerDown={() => { tapped.current = true }} onKeyDown={() => { tapped.current = false }} aria-label="exhibit"
              onChange={e => { exhibit.onChange(e.target.value); if (tapped.current) e.currentTarget.blur() }}>
              {exhibit.list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        {categories.length > 1 && (
          <div className="st-cats" role="group" aria-label="scene categories">
            {['all', ...categories].map(c => <button key={c} aria-pressed={category === c} onClick={() => onCategory(c)}>{c}</button>)}
          </div>
        )}
      </div>
      <div className="st-scene-row" role="listbox" aria-label={title}>
        {scenes.map((s, i) => {
          const on = !adding && s.id === selectedId
          return (
            <button key={s.id} ref={on ? sel : undefined} role="option" aria-selected={on} aria-label={`${adding ? 'add ' : ''}${s.name}${numbered && i < 9 ? `, key ${i + 1}` : ''}`}
              className={`st-scene${on ? ' on' : ''}`} onClick={() => onSelect(s.id)}>
              <SceneThumb scene={s} />
              {numbered && i < 9 && <kbd>{i + 1}</kbd>}
              {on && <span className="st-scene-check" aria-hidden="true"><Icon name="check" size={14} /></span>}
              {adding && <span className="st-scene-check" aria-hidden="true"><Icon name="plus" size={14} /></span>}
              <span className="st-scene-name">{s.name}</span>
            </button>
          )
        })}
        {scenes.length === 0 && <p className="st-empty">no scenes here yet. add some in admin, scenes.</p>}
      </div>
    </section>
  )
}

// ─── today's list ───
function QueueRow({ item: i, on, ticket, onSelect, onSeen, scene }: { item: Item; on: boolean; ticket: string; onSelect(): void; onSeen(): void; scene?: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const missing = !i.thumb && !!i.compositePath
  useEffect(() => {
    const el = ref.current
    if (!missing || !el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { onSeen(); io.disconnect() } }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [missing]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on) ref.current?.scrollIntoView({ block: 'nearest' }) }, [on])
  return (
    <button ref={ref} className={`st-q-item${on ? ' on' : ''}`} onClick={onSelect} aria-pressed={on} aria-label={`${ticket}${i.label ? ' ' + i.label : ''}, ${clockLabel(i.createdAt)}, ${itemStatus(i).label}`}>
      <span className="st-q-thumb">{i.thumb ? <img src={i.thumb} alt="" draggable={false} /> : i.failed ? <Icon name="warn" size={22} /> : <i className="st-spin big" aria-hidden="true" />}</span>
      <span className="st-q-meta">
        <span className="st-q-top"><b className="st-ticket">{ticket}</b><span className="st-dim">{clockLabel(i.createdAt)}</span></span>
        {(i.label || scene) && <span className="st-q-label">{i.label || scene}</span>}
        <Chip item={i} />
      </span>
    </button>
  )
}

export function QueuePanel({ items, all, view, onView, selectedKey, onSelect, query, onQuery, searchRef, ticketOf, sceneName, nextLabel, onSeen, onPrintAll }: {
  /** what is listed now, and everything from today */
  items: Item[]; all: Item[]; view: QueueView; onView(v: QueueView): void
  selectedKey?: string; onSelect(key: string): void; query: string; onQuery(q: string): void
  searchRef: RefObject<HTMLInputElement>; ticketOf(i: Item): string; sceneName(id: string): string | undefined; nextLabel: string
  onSeen(key: string): void; onPrintAll(keys: string[]): void
}) {
  const [sure, setSure] = useState(false)
  const todo = all.filter(notPrinted), bad = all.filter(i => i.failed).length, groups = all.filter(i => !i.variantOf && !i.practice).length
  const sheets = items.filter(notPrinted).reduce((n, i) => n + i.copies, 0)
  useEffect(() => { setSure(false) }, [view, items.length])
  useEffect(() => { if (view === 'problems' && !bad || view === 'todo' && !todo.length) onView('all') }, [view, bad, todo.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <aside className="st-queue" aria-label="today's captures">
      <div className="st-queue-head">
        <div className="st-stat"><span className="im-eyebrow">groups today</span><b>{groups}</b></div>
        <div className="st-stat end"><span className="im-eyebrow">next ticket</span><b className={`st-ticket${nextLabel.length > 6 ? ' sm' : ''}`}>{nextLabel}</b></div>
      </div>
      <label className="st-search">
        <span className="sr-only">find a ticket number or name</span>
        <Icon name="search" size={18} />
        <input ref={searchRef} type="search" inputMode="search" placeholder="find a ticket  (f)" value={query} onChange={e => onQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && items[0]) { e.preventDefault(); onSelect(items[0].key) } }} />
      </label>
      {(todo.length > 0 || bad > 0) && (
        <div className="st-views" role="group" aria-label="show">
          <button aria-pressed={view === 'all'} onClick={() => onView('all')}>all</button>
          {todo.length > 0 && <button aria-pressed={view === 'todo'} onClick={() => onView('todo')}>not printed <b>{todo.length}</b></button>}
          {bad > 0 && <button className="bad" aria-pressed={view === 'problems'} onClick={() => onView('problems')}>problems <b>{bad}</b></button>}
        </div>
      )}
      {view === 'todo' && items.length > 0 && (
        <div className="st-printall">
          {sure
            ? <><span role="alert">print {items.length} {items.length === 1 ? 'photo' : 'photos'}, {sheets} {sheets === 1 ? 'sheet' : 'sheets'}?</span>
              <button className="st-btn sm" onClick={() => { onPrintAll([...items].reverse().map(i => i.key)); onView('all') }}>yes, print</button>
              <button className="st-btn ghost sm" onClick={() => setSure(false)}>no</button></>
            : <button className="st-btn ghost sm" onClick={() => setSure(true)}><Icon name="printer" size={18} /> print all {items.length}</button>}
        </div>
      )}
      <ul className="st-q-list">
        {items.map(i => (
          <li key={i.key}><QueueRow item={i} on={i.key === selectedKey} ticket={ticketOf(i)} scene={sceneName(i.sceneId)} onSelect={() => onSelect(i.key)} onSeen={() => onSeen(i.key)} /></li>
        ))}
        {items.length === 0 && <li className="st-empty">{all.length ? 'nothing matches that search' : 'no captures yet. line up the first group and press capture.'}</li>}
      </ul>
    </aside>
  )
}

// ─── help ───
/** `tickets`: this booth is linked to tickets, so the ticket key does something */
export function HelpOverlay({ captureKey, onClose, tickets }: { captureKey: string; onClose(): void; tickets?: boolean }) {
  const rows: [string, string, string][] = [
    [keyLabel(captureKey), 'capture the group', 'big capture button'],
    ['1 – 9', 'pick a scene', 'tap a scene'],
    ['← →', 'previous / next scene', 'swipe the scene strip'],
    ['p', 'print the selected photo, or the last one', 'print button'],
    ['r', 'take the selected or last photo again (keeps its number)', 'retake button'],
    ['[  ]', 'previous / next photo in the list', 'tap a photo'],
    ['f', 'find a ticket number', 'tap the search box'],
    ['b', 'booth check', 'camera or printer button at the top'],
    ['t', 'today’s numbers', 'today button at the top'],
    ...(tickets ? [['k', 'the guest’s ticket: what they prepaid, and their email', 'ticket button at the top'] as [string, string, string]] : []),
    ['esc', 'close what is open, stop a countdown', 'close button']
  ]
  return (
    <Modal title="shortcuts" onClose={onClose}>
      <table>
        <thead><tr><th scope="col">key</th><th scope="col">does</th><th scope="col">touch</th></tr></thead>
        <tbody>{rows.map(([k, a, t]) => <tr key={a}><td><kbd>{k}</kbd></td><td>{a}</td><td className="st-dim">{t}</td></tr>)}</tbody>
      </table>
      <p className="st-dim">a presenter clicker works too. set its button as the capture key in admin, settings.</p>
    </Modal>
  )
}
