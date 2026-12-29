// imagination station: the guest's ticket at the photo counter. Scan or type a ticket code, an order number or a photo pass
// code; see who it is and what they prepaid; use a prepaid package for the selected photo; and put the order's email in the
// box the console already sends photos from. A handheld scanner types the code and presses enter.
import { Fragment, useEffect, useRef, useState } from 'react'
import { cleanError } from '../../shared/friendly'
import { noAnswer, packageContents, packageLeft, ticketsLine, ticketsMessage, visitLabel, type TicketLookup, type TicketPackage } from '../../shared/tickets'
import { isEmail } from '../kiosk/ShareScreen'
import { Icon } from '../theme/Icon'
import { Modal } from './Panels'
import { PREPAID_BLOCK, prepaidBlock, prepaidLink, withPackage } from './staffLogic'
import type { Item, Pipeline } from './pipeline'

/** words with the photo's number in capitals, the way the console writes it everywhere else */
function Words({ text, photo }: { text: string; photo: string }) {
  const parts = photo ? text.split(photo) : [text]
  return <>{parts.map((s, i) => <Fragment key={i}>{i > 0 && <span className="st-tk-up">{photo}</span>}{s}</Fragment>)}</>
}

const STATUS: Record<string, string> = { refunded: 'this order was refunded. its packages can’t be used.', cancelled: 'this order was cancelled. its packages can’t be used.' }

/**
 * The presses of "use" that had no answer, by photo and package. Tickets may have counted them, so that button stays, whatever is left in
 * the package: pressed again it is the same press, and it finds the use that is there. Out here, so closing the panel forgets nothing.
 */
const unanswered = new Set<string>()
const pressOf = (item: Item, pkg: TicketPackage) => `${item.key} ${pkg.id}`

export function TicketPanel({ item, pipe, shareEnabled, scanned, onClose, onSendTo }: {
  /** the photo that is selected in the list, if one is */
  item?: Item
  pipe: Pipeline
  /** online sharing is on, so the console has a box to email a photo from */
  shareEnabled: boolean
  /** a code that was scanned while the panel was closed: it is looked up right away */
  scanned?: string
  onClose(): void
  /** put this address in the selected photo's email box */
  onSendTo(email: string): void
}) {
  const [code, setCode] = useState(scanned ?? '')
  const [found, setFound] = useState<TicketLookup | null>(null)
  const [busy, setBusy] = useState<'lookup' | 'undo' | `use:${string}` | null>(null)
  /** what just went wrong, in plain words */
  const [oops, setOops] = useState('')
  const [done, setDone] = useState('')
  /** the package was used a moment ago, in this panel: the line that says so is the "it worked" */
  const [fresh, setFresh] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const asked = useRef(0)
  const photo = item ? pipe.label(item) : ''

  useEffect(() => { input.current?.focus(); if (scanned) void lookup(scanned) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // a scanner types wherever the focus happens to be: its letters go to the box, so a scan always works
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === ' ') return
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      input.current?.focus(); input.current?.select()
    }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [])

  /** `quiet`: the same order again, to show what is left now. it keeps what is on screen if tickets can't be reached */
  const lookup = async (what: string, quiet = false) => {
    const n = ++asked.current
    if (!quiet) { setBusy('lookup'); setOops(''); setDone(''); setFresh(false) }
    try {
      const r = await window.booth.tickets.lookup(what)
      if (n !== asked.current) return
      setFound(r)
    } catch (e) {
      if (n !== asked.current || quiet) return
      setFound(null); setOops(cleanError(e, 'that could not be looked up. try again.'))
    } finally {
      if (n === asked.current && !quiet) { setBusy(null); input.current?.focus(); input.current?.select() } // the next scan replaces this one
    }
  }

  const use = async (pkg: TicketPackage) => {
    if (!item || !found || busy) return
    setBusy(`use:${pkg.id}`); setOops(''); setDone(''); setFresh(false)
    try {
      const r = await window.booth.tickets.redeem(pkg.id, photo)
      // only now does the photo count as prepaid
      pipe.prepay(item.key, prepaidLink(found.order, pkg, r))
      unanswered.delete(pressOf(item, pkg))
      setFound(f => f && withPackage(f, r.package))
      setFresh(true)
    } catch (e) {
      // nothing changed on the photo. show what tickets has now: somebody else may have used the last one
      const words = cleanError(e, 'that package could not be used. try again.')
      setOops(words)
      if (noAnswer(words)) unanswered.add(pressOf(item, pkg)); else if (words === ticketsMessage('none-left')) unanswered.delete(pressOf(item, pkg))
      void lookup(found.order.number, true)
    } finally { setBusy(null) }
  }

  const undo = async () => {
    const link = item?.prepaid
    if (!item || !link || busy) return
    setBusy('undo'); setOops(''); setDone(''); setFresh(false)
    try {
      const r = await window.booth.tickets.unredeem(link.redemptionId)
      pipe.prepay(item.key, null)
      setFound(f => f && withPackage(f, r.package))
      setDone(`${link.label} was given back. ${photo} is not prepaid any more.`)
    } catch (e) {
      const words = cleanError(e, 'that could not be given back. try again.')
      if (words !== ticketsMessage('not-found', { doing: 'unredeem' })) { setOops(words); return }
      // tickets has no such use any more: it was given back before, and the booth never heard. the photo must not stay prepaid with it
      pipe.prepay(item.key, null)
      setDone(`${link.label} had been given back already. ${photo} is not prepaid any more.`)
      if (found) void lookup(found.order.number, true)
    } finally { setBusy(null) }
  }

  const order = found?.order
  const email = order?.buyerEmail?.trim() ?? ''
  const again = (p: TicketPackage) => !!item && !item.prepaid && unanswered.has(pressOf(item, p))
  const blocked = (p: TicketPackage) => prepaidBlock(item, found!.order, again(p) ? { remaining: 1 } : p)
  const usable = found ? found.packages.filter(p => blocked(p) === null) : []
  const mailWhy = !email ? '' : !isEmail(email) ? 'the email on this order does not look right, so it is not filled in.'
    : !item ? 'select a photo first to send it to this address.'
    : item.practice ? 'practice photos are not sent.'
    : !shareEnabled ? 'online sharing is switched off in admin, so this booth can’t email photos.' : ''

  return (
    <Modal title="ticket" onClose={onClose}
      foot={<><span className="st-dim st-tk-foot">{item ? <>for photo <b className="st-ticket sm">{photo}</b>{item.practice ? ' (practice)' : ''}</> : 'no photo is selected. to use a package, close this and select the guest’s photo first.'}</span><span className="st-dim st-tk-foot st-tk-esc"><kbd>esc</kbd> closes</span></>}>
      <form className="st-tk-find" onSubmit={e => { e.preventDefault(); void lookup(code) }}>
        <label className="st-field">
          <span className="im-eyebrow">ticket, order number or photo pass</span>
          <input ref={input} type="text" value={code} maxLength={600} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="scan it, or type the code and press enter"
            onChange={e => setCode(e.target.value)} />
        </label>
        {/* never disabled: enter does nothing in a form whose button is disabled, and a scanner sends enter */}
        <button className="st-btn ghost"><Icon name="search" size={18} /> {busy === 'lookup' ? 'looking…' : 'look up'}</button>
      </form>

      {oops && <p className="st-tk-msg bad" role="alert"><Icon name="warn" size={18} /><span>{oops}</span></p>}
      {done && <p className="st-tk-msg ok" role="status"><Icon name="check" size={18} /><span><Words text={done} photo={photo} /></span></p>}

      {item?.prepaid && (
        <div className={`st-strip st-tk-has${fresh ? ' fresh' : ''}`} role="status"><Icon name={fresh ? 'check' : 'ticket'} size={18} /><span><b>{photo}</b> is prepaid: {item.prepaid.label || 'photo package'}, order <span className="st-tk-num">{item.prepaid.order}</span></span>
          <button className="st-link" onClick={() => void undo()} disabled={!!busy}>{busy === 'undo' ? 'giving it back…' : 'undo'}</button></div>
      )}

      {found && order && (<>
        <section className="st-tk-order" aria-label={`order ${order.number}`}>
          <header><h3>{order.buyerName?.trim() || 'no name on this order'}</h3><span className={`st-tk-status ${order.status}`}>{order.status}</span></header>
          <dl>
            <div><dt>order</dt><dd className="st-tk-num">{order.number}</dd></div>
            <div><dt>email</dt><dd className="st-tk-plain">{email || 'none on this order'}</dd></div>
            <div><dt>exhibition</dt><dd>{[order.exhibition, order.venue].filter(Boolean).join(' · ') || 'not said'}</dd></div>
            <div><dt>visit</dt><dd>{visitLabel(order.visit) || 'no date booked'}</dd></div>
            <div><dt>tickets</dt><dd>{ticketsLine(order.tickets)}</dd></div>
          </dl>
          {STATUS[order.status] && <p className="st-tk-msg bad"><Icon name="warn" size={18} /><span>{STATUS[order.status]}</span></p>}
        </section>

        <section className="st-group" aria-label="prepaid photo packages">
          <span className="im-eyebrow">prepaid photo packages</span>
          {found.packages.length === 0 ? <p className="st-empty">no photo package was bought with this order.</p> : (
            <ul className="st-tk-packs">
              {found.packages.map(p => {
                const why = blocked(p), mine = item?.prepaid?.entitlementId === p.id && item.prepaid.order === order.number
                const what = packageContents(p)
                return (
                  <li key={p.id} className={p.remaining > 0 || again(p) ? '' : 'none'}>
                    <span className="st-tk-pack"><b>{p.label || 'photo package'}</b><small>{what}{mine && <>{what ? ' · ' : ''}used for <span className="st-tk-up">{photo}</span></>}
                      {again(p) && <>{what ? ' · ' : ''}no answer came for <span className="st-tk-up">{photo}</span>. press again, it counts once</>}</small></span>
                    <span className="st-tk-left">{packageLeft(p)}</span>
                    {/* red only when there is exactly one thing to press. what the order or the roll says is said once, not on every row */}
                    {!why || why === 'no-photo'
                      ? <button className={`st-btn sm${usable.length === 1 && !why ? '' : ' ghost'}`} disabled={!!why || !!busy} onClick={() => void use(p)} title={why ? PREPAID_BLOCK[why] : undefined}>
                        {busy === `use:${p.id}` ? 'asking tickets…' : item ? <span>use for <span className="st-tk-up">{photo}</span></span> : 'use'}</button>
                      : why === 'practice' || why === 'has-one' ? <span className="st-tk-why">{PREPAID_BLOCK[why]}</span> : null}
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {email && (
          <section className="st-group" aria-label="send the photo">
            <span className="im-eyebrow">send the photo</span>
            <div className="st-row">
              <button className="st-btn ghost" disabled={!!mailWhy} onClick={() => onSendTo(email)}><Icon name="mail" size={18} /> <span className="st-tk-plain">send this photo to {email}</span></button>
            </div>
            <p className="st-dim">{mailWhy || 'this fills the address in for you. the guest still has to agree, and you press send.'}</p>
          </section>
        )}
      </>)}

      {!found && !oops && busy !== 'lookup' && <p className="st-dim">shows who the ticket belongs to, the photo packages they paid for in advance, and the email to send their photo to.</p>}
    </Modal>
  )
}
