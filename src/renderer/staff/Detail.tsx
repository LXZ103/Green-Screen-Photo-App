// One photo, everything the counter does with it: print, more scenes, package, QR / email, save, retake, delete.
import { useEffect, useRef, useState } from 'react'
import type { BackgroundScene } from '../../shared/types'
import { cleanError } from '../../shared/friendly'
import { packageContents } from '../../shared/tickets'
import { isEmail } from '../kiosk/ShareScreen'
import { Icon } from '../theme/Icon'
import { QrTile } from '../theme/Qr'
import { Chip, SceneStrip } from './Panels'
import { clockLabel, itemStatus, money, notPrinted } from './staffLogic'
import type { Config, Item, PictureKind, Pipeline } from './pipeline'

export interface DetailProps {
  item: Item; pipe: Pipeline; cfg: Config
  scenes: BackgroundScene[]; categories: string[]; category: string; onCategory(c: string): void
  /** a tap on a scene adds a picture instead of changing this one */
  adding: boolean; onAdding(v: boolean): void; onScene(id: string): void
  onSelect(key: string): void; onClose(): void; onPrint(): void; onRetake(): void
  /** put it on the guest screen, or take it off again; undefined when none is open */
  onShow?: () => void
  showing?: boolean
  /** an address to put in the email box for this photo (the email on the guest's ticket order). `onMailToUsed` once it is in the box */
  mailTo?: string
  onMailToUsed?: () => void
}

export function DetailPanel({ item, pipe, cfg, scenes, categories, category, onCategory, adding, onAdding, onScene, onSelect, onClose, onPrint, onRetake, onShow, showing, mailTo, onMailToUsed }: DetailProps) {
  const [full, setFull] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  const [label, setLabel] = useState(item.label)
  const closeRef = useRef<HTMLButtonElement>(null)
  const ticket = pipe.label(item), party = pipe.party(item)
  useEffect(() => { setLabel(item.label); setConfirm(false); setFull(undefined); closeRef.current?.focus({ preventScroll: true }); void pipe.loadShotThumbs(item.key) }, [item.key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let d = false
    if (item.busy || !item.compositePath) return
    pipe.fullSheet(item.key).then(u => { if (!d && u) setFull(u) })
    return () => { d = true }
  }, [item.key, item.compositePath, item.busy]) // eslint-disable-line react-hooks/exhaustive-deps
  const canPrint = !!item.compositePath && !item.busy && item.failed?.stage !== 'process'
  const packages = cfg.settings.packages ?? []
  const waiting = party.filter(notPrinted)
  const fail = item.failed
  return (
    <section className="st-detail" aria-label={`details for ${ticket}`}>
      <header className="st-detail-head">
        <h2><span className="st-ticket">{ticket}</span> <span className="st-dim">{clockLabel(item.createdAt)}</span></h2>
        <Chip item={item} />
        <button ref={closeRef} className="st-btn ghost sm" onClick={onClose} aria-label="close details (esc)"><Icon name="close" size={18} /> close <kbd>esc</kbd></button>
      </header>
      <div className="st-detail-body">
        <div className="st-sheet" aria-live="polite">
          {(full || item.thumb) ? <img src={full ?? item.thumb} alt={`print for ${ticket}`} />
            : fail ? <div className="st-sheet-empty"><Icon name="warn" size={30} />no picture yet</div>
            : <div className="st-sheet-empty"><i className="st-spin big" aria-hidden="true" />{item.status ?? 'building the picture…'}</div>}
          {item.busy === 'processing' && (full || item.thumb) && <div className="st-sheet-busy"><i className="st-spin big" aria-hidden="true" />{item.status ?? 'updating…'}</div>}
        </div>
        <div className="st-detail-side">
          <div className="st-detail-scroll">
            {fail && (
              <div className="st-fail" role="alert">
                <b>{fail.stage === 'print' ? 'that didn’t print' : 'that didn’t finish'}</b>
                <span>{fail.msg}</span>
                <button className="st-btn sm" onClick={() => void pipe.retry(item.key)}>{fail.stage !== 'print' ? 'try again' : fail.code === 'printer-offline' ? 'print anyway' : 'print again'}</button>
              </div>
            )}
            <div className="st-row">
              <button className="st-btn big" onClick={onPrint} disabled={!canPrint}><Icon name="printer" size={24} /> {item.printed > 0 ? 'print again' : 'print'}{item.copies > 1 ? ` ×${item.copies}` : ''} <kbd>p</kbd></button>
              <div className="st-stepper" role="group" aria-label="copies">
                <button aria-label="fewer copies" onClick={() => pipe.setCopies(item.key, item.copies - 1)} disabled={item.copies <= 1}>−</button>
                <b aria-live="polite">{item.copies}</b>
                <button aria-label="more copies" onClick={() => pipe.setCopies(item.key, item.copies + 1)} disabled={item.copies >= 10}>+</button>
              </div>
            </div>
            {item.print && (
              <p className="st-inline"><i className="st-spin" aria-hidden="true" /> {itemStatus(item).label}
                {item.print.phase === 'queued' && <button className="st-link" onClick={() => void pipe.cancelPrint(item.key)}>don’t print it</button>}</p>
            )}

            {item.shots.length > 1 && (
              <div className="st-burst" role="group" aria-label="pick the best frame">
                <span className="im-eyebrow">pick the best shot, nobody blinking</span>
                <div className="st-burst-row">
                  {item.shots.map((s, n) => (
                    <button key={n} className={`st-shot${item.best === n ? ' on' : ''}`} aria-pressed={item.best === n} aria-label={`frame ${n + 1}${item.best === n ? ', chosen' : ''}`} onClick={() => void pipe.recompose(item.key, { best: n })}>
                      {s.thumb ? <img src={s.thumb} alt="" draggable={false} /> : <span className="st-ph" />}
                      <em>{item.best === n ? 'best' : n + 1}</em>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {party.length > 1 && (
              <div className="st-group">
                <span className="im-eyebrow">this group’s pictures</span>
                <div className="st-party">
                  {party.map(i => (
                    <button key={i.key} className={i.key === item.key ? 'on' : ''} aria-pressed={i.key === item.key} onClick={() => onSelect(i.key)} aria-label={`${pipe.label(i)}, ${itemStatus(i).label}`}>
                      <span className="st-q-thumb">{i.thumb ? <img src={i.thumb} alt="" draggable={false} /> : i.failed ? <Icon name="warn" size={20} /> : <i className="st-spin" aria-hidden="true" />}</span>
                      <small>{i.variant && i.variant > 1 ? i.variant : 1}</small>
                    </button>
                  ))}
                  {waiting.length > 1 && <button className="st-btn ghost sm" onClick={() => void pipe.printAll(waiting.map(i => i.key))}><Icon name="printer" size={18} /> print all {waiting.length}</button>}
                </div>
              </div>
            )}

            <SceneStrip scenes={scenes} categories={categories} category={category} onCategory={onCategory} selectedId={item.sceneId} onSelect={onScene} adding={adding} title="scene"
              extra={<div className="st-cats" role="group" aria-label="what a tap on a scene does">
                <button aria-pressed={!adding} onClick={() => onAdding(false)}>change this one</button>
                <button aria-pressed={adding} onClick={() => onAdding(true)}>make another</button>
              </div>} />

            {packages.length > 0 && !item.practice && (
              <div className="st-group">
                <span className="im-eyebrow">package</span>
                <div className="st-seg" role="group" aria-label="package the guest bought">
                  <button aria-pressed={!item.sale} onClick={() => pipe.sell(item.key, null)}>none</button>
                  {packages.map(p => <button key={p.id} aria-pressed={item.sale?.packageId === p.id} onClick={() => pipe.sell(item.key, p)}>{p.name} <span className="st-price">{money(p.price, cfg.settings.currency)}</span></button>)}
                </div>
              </div>
            )}

            {item.prepaid && (
              <div className="st-group">
                <span className="im-eyebrow">prepaid with the ticket</span>
                <div className="st-strip st-prepaid"><Icon name="ticket" size={18} /><span>{item.prepaid.label || 'photo package'}<small>{[packageContents(item.prepaid), `order ${item.prepaid.order}`].filter(Boolean).join(' · ')}</small></span></div>
              </div>
            )}

            {cfg.shareEnabled && !item.practice && <SendToGuest key={item.key} item={item} pipe={pipe} venue={cfg.settings.venueName} suggest={mailTo} onSuggestUsed={onMailToUsed} />}

            {cfg.frames.length > 0 && (
              <div className="st-group">
                <span className="im-eyebrow">frame</span>
                <div className="st-seg" role="group" aria-label="frame">
                  <button aria-pressed={!item.frameId} onClick={() => void pipe.recompose(item.key, { frameId: null })}>none</button>
                  {cfg.frames.map(f => <button key={f.id} aria-pressed={item.frameId === f.id} onClick={() => void pipe.recompose(item.key, { frameId: f.id })}>{f.name}</button>)}
                </div>
              </div>
            )}
            <label className="st-field">
              <span className="im-eyebrow">name or note</span>
              <input type="text" value={label} maxLength={40} placeholder="e.g. smith family" onChange={e => setLabel(e.target.value)}
                onBlur={() => label.trim() !== item.label && pipe.setLabel(item.key, label.trim())}
                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            </label>
            <SaveRow item={item} pipe={pipe} />
          </div>
          <div className="st-row end st-detail-foot">
            {!confirm ? (<>
              {onShow && <button className={`st-btn ghost${showing ? ' on' : ''}`} aria-pressed={showing} onClick={onShow} disabled={!item.compositePath}><Icon name="monitor" size={18} /> {showing ? 'hide from guests' : 'show guests'}</button>}
              <button className="st-btn ghost" onClick={onRetake}><Icon name="retake" size={18} /> retake <kbd>r</kbd></button>
              <button className="st-btn ghost danger" onClick={() => setConfirm(true)}><Icon name="trash" size={18} /> delete</button>
            </>) : (<>
              <span className="st-confirm" role="alert">delete {ticket} for good?{item.shareId ? ' the online copy goes too.' : ''}{item.prepaid ? ' its prepaid package stays used.' : ''}</span>
              <button className="st-btn danger" onClick={() => { void pipe.erase(item.key); onClose() }}>yes, delete</button>
              <button className="st-btn ghost" onClick={() => setConfirm(false)}>keep it</button>
            </>)}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * QR on the counter's screen, or the link by email. The address lives in this box only and is gone as soon as it is sent.
 * `suggest`: an address to put in the box (the email on the guest's ticket order), so nobody has to type it. It is only filled
 * in: the guest still has to agree, and staff still press send.
 */
function SendToGuest({ item, pipe, venue, suggest, onSuggestUsed }: { item: Item; pipe: Pipeline; venue: string; suggest?: string; onSuggestUsed?: () => void }) {
  const [email, setEmail] = useState('')
  const [consent, setConsent] = useState(false)
  const [news, setNews] = useState(false)
  /** the address that was just sent is kept, for the news the guest wants */
  const [kept, setKept] = useState(false)
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | string>('idle')
  const [filled, setFilled] = useState(false)
  /** how many times an address was filled in from a ticket */
  const [fills, setFills] = useState(0)
  const box = useRef<HTMLInputElement>(null)
  const group = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!suggest) return
    setEmail(suggest.replace(/\s/g, '')); setState('idle'); setFilled(true); setFills(n => n + 1)
    box.current?.focus({ preventScroll: true })
    onSuggestUsed?.() // taken over once: it is not put back after it was sent, or when the photo is selected again
  }, [suggest]) // eslint-disable-line react-hooks/exhaustive-deps
  // once the words under the box are there, the whole group comes into view: the box, the two ticks and the button, so nobody has to scroll to send
  useEffect(() => { if (fills) group.current?.scrollIntoView({ block: 'nearest' }) }, [fills])
  const ok = isEmail(email) && consent && state !== 'sending' && !!item.compositePath
  const send = async () => {
    if (!ok) return
    setState('sending')
    try { await pipe.email(item.key, email.trim(), news); setState('sent'); setKept(news); setEmail(''); setConsent(false); setNews(false); setFilled(false) }
    catch (e) { setState(cleanError(e, 'that didn’t send. check the address and try again.')) }
  }
  return (
    <div className="st-group" ref={group}>
      <span className="im-eyebrow">give it to the guest</span>
      <div className="st-send">
        {item.guestUrl ? <div className="st-send-qr"><QrTile text={item.guestUrl} px={360} /><small>scan with a phone</small></div> : <div className="st-send-qr"><span className="st-ph" /><small>getting the link…</small></div>}
        <form onSubmit={e => { e.preventDefault(); void send() }}>
          <input ref={box} type="email" autoComplete="off" spellCheck={false} placeholder="guest’s email" aria-label="guest’s email" value={email} onChange={e => { setEmail(e.target.value.replace(/\s/g, '')); setFilled(false); if (state !== 'sending') setState('idle') }} />
          {filled && email && <p className="st-dim" role="status">from the guest’s ticket. ask them, tick the box, then send.</p>}
          <label className="st-tick"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>the guest agrees to get this photo by email</span></label>
          <label className="st-tick"><input type="checkbox" checked={news} onChange={e => setNews(e.target.checked)} /><span>and wants news from {venue}</span></label>
          <button className="st-btn ghost sm" disabled={!ok}><Icon name="mail" size={18} /> {state === 'sending' ? 'sending…' : 'send the link'}</button>
          {state === 'sent' ? <p className="st-ok" role="status">on its way. the address is {kept ? 'only kept for the news' : 'not kept'}.</p>
            : state !== 'idle' && state !== 'sending' ? <p className="st-err" role="alert">{state}</p>
            : item.emailed ? <p className="st-dim">emailed before. you can send it again.</p> : null}
        </form>
      </div>
    </div>
  )
}

function SaveRow({ item, pipe }: { item: Item; pipe: Pipeline }) {
  const [busy, setBusy] = useState<PictureKind | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => { setNote('') }, [item.key])
  const save = async (kind: PictureKind) => {
    setBusy(kind); setNote('')
    try {
      const p = await pipe.picture(item.key, kind)
      if (!p) { setNote('that picture isn’t on this computer any more.'); return }
      const to = await window.booth.system.savePicture(p.name, p.url)
      if (to) setNote(`saved: ${to.split(/[\\/]/).pop()}`)
    } catch (e) { setNote(cleanError(e, 'that could not be saved.')) } finally { setBusy(null) }
  }
  const kinds: [PictureKind, string][] = [['photo', 'finished photo'], ['original', 'original'], ['cutout', 'cut-out, no background']]
  return (
    <div className="st-group">
      <span className="im-eyebrow">save a copy</span>
      <div className="st-row tight">
        {kinds.map(([k, t]) => <button key={k} className="st-btn ghost sm" disabled={!!busy || !item.compositePath} onClick={() => void save(k)}><Icon name={k === 'cutout' ? 'person' : 'save'} size={18} /> {busy === k ? 'one moment…' : t}</button>)}
      </div>
      {note && <p className="st-dim" role="status">{note}</p>}
    </div>
  )
}
