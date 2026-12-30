import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { SaleTender, VoucherCheck, VoucherCover } from '../../../shared/api-staff'
import { currencyDigits, parseMoney, plainMoney } from '../../../shared/money'
import { api, type ApiFailure } from '../../lib/api'
import { useAction } from '../../lib/hooks'
import { Button, Field, Icon, Note, TextInput, type IconName } from '../../ui/kit'
import type { Money } from './parts'

type Way = 'cash' | 'card' | 'voucher' | 'comp'

/**
 * Amounts a guest is likely to hand over for what is due: the next round figures above it.
 * 44.00 gives 45, 50, 60 and 100; 2,800 yen gives 3,000, 4,000, 5,000 and 10,000.
 */
export function likelyCash(due: number, currency: string): number[] {
  const unit = 10 ** currencyDigits(currency)
  const out = new Set<number>()
  for (let scale = 1; scale <= 1e10 && out.size < 8; scale *= 10) {
    // ones and fives of the smallest notes, then tens, twenties, fifties and so on up
    for (const step of scale === 1 ? [1, 5] : [1, 2, 5]) {
      const size = step * scale * unit
      const up = Math.ceil(due / size) * size
      if (up > due) out.add(up)
    }
  }
  return [...out].sort((a, b) => a - b).slice(0, 4)
}

/** taking the money: cash with the change worked out, the card machine, a gift voucher towards it, or free of charge from a manager */
export function Pay({ money, currency, due, fresh, unpriced, onPrice, recap, covers, canVouchers, canComp, busy, error, onAddVoucher, onDropVoucher, onBack, onFinish }: {
  money: Money; currency: string
  /** what is left to pay once the gift vouchers are spent: the server's figure */
  due: number
  /** the figures are for the sale as it is now */
  fresh: boolean
  /** why the server's figures could not be had; onPrice asks for them again */
  unpriced: ApiFailure | null
  onPrice: () => void
  recap: ReactNode
  covers: VoucherCover[]
  canVouchers: boolean
  canComp: boolean
  busy: boolean
  error: ApiFailure | null
  onAddVoucher: (code: string) => void
  onDropVoucher: (code: string) => void
  onBack: () => void
  /** the way the rest is paid; null when nothing is left to pay */
  onFinish: (rest: SaleTender | null) => void
}) {
  const [way, setWay] = useState<Way>('cash')
  const [tendered, setTendered] = useState<number | null>(null)
  const [other, setOther] = useState('')
  const [reference, setReference] = useState('')
  const [reason, setReason] = useState('')
  const [code, setCode] = useState('')
  // a new amount to pay makes the cash already entered mean something else
  useEffect(() => { setTendered(null); setOther('') }, [due])

  const add = useAction(async () => {
    const v = await api.post<VoucherCheck>('/api/staff/vouchers/check', { code: code.trim(), currency })
    onAddVoucher(v.code)
    setCode('')
    setWay('cash')
  })
  const addVoucher = (e: FormEvent) => { e.preventDefault(); if (code.trim()) void add.run() }

  const nothing = due <= 0
  const dim = fresh ? undefined : { opacity: .5 }
  const short = tendered !== null && tendered < due
  const ready = fresh && !busy && (nothing || (way === 'cash' ? tendered !== null && !short : way === 'card' ? true : way === 'comp' ? reason.trim().length >= 3 : false))
  const finish = () => {
    if (!ready) return
    if (nothing) return onFinish(null)
    if (way === 'cash') return onFinish({ type: 'cash', tendered: tendered!, amount: due })
    if (way === 'card') return onFinish({ type: 'card_terminal', reference: reference.trim() || undefined, amount: due })
    if (way === 'comp') return onFinish({ type: 'comp', reason: reason.trim() })
  }
  /** at a keyboard, Enter in the field being typed in finishes the sale, the same as the red button (and only when that could be pressed) */
  const onEnter = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); finish() } }
  const ways: { way: Way; label: string; icon: IconName }[] = [
    { way: 'cash', label: 'cash', icon: 'cash' },
    { way: 'card', label: 'card machine', icon: 'card' },
    ...(canVouchers ? [{ way: 'voucher' as const, label: 'gift voucher', icon: 'gift' as const }] : []),
    ...(canComp && !covers.length ? [{ way: 'comp' as const, label: 'free of charge', icon: 'star' as const }] : []),
  ]
  const label = nothing ? 'finish sale' : way === 'cash' ? 'cash taken · finish sale' : way === 'card' ? 'card approved · finish sale' : way === 'comp' ? 'finish free of charge' : 'finish sale'
  const hint = !fresh ? (unpriced ? null : 'working out what is left to pay…')
    : nothing ? null
    : way === 'cash' && tendered === null ? 'choose what the guest handed over'
    : way === 'cash' && short ? 'that is not enough: take the rest, or choose another way to pay'
    : way === 'voucher' ? 'enter the voucher, then choose how the rest is paid'
    : way === 'comp' && reason.trim().length < 3 ? 'say why it is free of charge'
    : null

  return (
    <main className="staff-bo-main staff-sell-pay no-print">
      <section className="card pad stack staff-sell-recap">
        <h2 className="staff-bo-h">this sale</h2>
        {recap}
        {covers.length ? (
          <div className="stack" style={{ gap: 8 }}>
            {covers.map(v => (
              <div key={v.code} className="well staff-sell-voucher">
                <Icon name="gift" />
                <div className="grow">
                  <div className="mono small">{v.code}</div>
                  {v.problem ? <div className="small staff-bo-problem">{v.problem}</div> : <div className="small muted num">had {money(v.balance)} · pays {money(v.covers)}{v.balance > v.covers ? ` · ${money(v.balance - v.covers)} stays on it` : ''}</div>}
                </div>
                {v.problem ? null : <span className="num strong">−{money(v.covers)}</span>}
                <Button size="small" icon="x" aria-label={`take voucher ${v.code} off this sale`} onClick={() => onDropVoucher(v.code)} />
              </div>
            ))}
          </div>
        ) : null}
        <div className="staff-sell-due" aria-live="polite" style={dim}>
          <span>{covers.length ? 'left to pay' : 'to pay'}</span>
          <strong className="num">{money(due)}</strong>
        </div>
        <div><Button icon="arrow-left" onClick={onBack} disabled={busy}>change the sale</Button></div>
      </section>

      <section className="card pad stack staff-sell-ways">
        <h2 className="staff-bo-h">how are they paying?</h2>
        {nothing ? (fresh ? <Note tone="ok">{covers.some(v => v.covers > 0) ? 'nothing left to pay: the gift voucher covers it.' : 'nothing to pay: this sale costs nothing.'}</Note> : null) : (
          <div className={`staff-sell-tiles n${ways.length}`} role="group" aria-label="way of paying">
            {ways.map(w => (
              <button key={w.way} type="button" className="staff-bo-chip staff-sell-tile" aria-pressed={way === w.way} onClick={() => setWay(w.way)}>
                <Icon name={w.icon} size={24} /><span className="strong">{w.label}</span>
              </button>
            ))}
          </div>
        )}

        {!nothing && way === 'cash' ? (
          <div className="stack" style={dim}>
            <div className="staff-sell-cash" role="group" aria-label="cash handed over">
              <button type="button" className="staff-bo-chip" aria-pressed={tendered === due} onClick={() => { setTendered(due); setOther('') }}>
                <span className="small">exact</span><span className="strong num">{money(due)}</span>
              </button>
              {likelyCash(due, currency).map(a => (
                <button key={a} type="button" className="staff-bo-chip" aria-pressed={tendered === a} onClick={() => { setTendered(a); setOther('') }}>
                  <span className="strong num">{money(a)}</span>
                </button>
              ))}
            </div>
            <Field label="or type what they handed over">
              <TextInput inputMode="decimal" autoComplete="off" placeholder={plainMoney(due, currency)} value={other} bad={!!other && parseMoney(other, currency) === null} onKeyDown={onEnter}
                onChange={e => { setOther(e.target.value); setTendered(e.target.value.trim() ? parseMoney(e.target.value, currency) : null) }} />
            </Field>
            <div className={`staff-sell-change ${tendered !== null && !short && tendered > due ? 'on' : ''}`} aria-live="polite">
              <span>{short ? 'still to take' : 'change to give back'}</span>
              {tendered === null ? <span className="faint">—</span> : <strong className="num">{money(Math.abs(tendered - due))}</strong>}
            </div>
          </div>
        ) : null}

        {!nothing && way === 'card' ? (
          <div className="stack" style={dim}>
            <p>take <strong className="num">{money(due)}</strong> on the card machine. when the machine says approved, finish the sale here.</p>
            <Field label="approval or receipt number (optional)"><TextInput autoComplete="off" value={reference} maxLength={80} onKeyDown={onEnter} onChange={e => setReference(e.target.value)} /></Field>
          </div>
        ) : null}

        {!nothing && way === 'voucher' ? (
          <form className="stack" onSubmit={addVoucher}>
            <Field label="gift voucher code" hint="type it or scan it. what it does not cover is paid another way." error={add.error?.message}>
              <TextInput autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="GIFT-XXXX-XXXX-XXXX" value={code} bad={!!add.error} onChange={e => { setCode(e.target.value); add.clear() }} />
            </Field>
            <div><Button type="submit" busy={add.busy} disabled={!code.trim()}>use this voucher</Button></div>
          </form>
        ) : null}

        {!nothing && way === 'comp' ? (
          <Field label="why is it free of charge?" hint="kept with the sale, with your name.">
            <TextInput autoFocus autoComplete="off" value={reason} maxLength={300} onKeyDown={onEnter} onChange={e => setReason(e.target.value)} />
          </Field>
        ) : null}

        {unpriced ? <Note tone="bad"><div className="row between wrapping"><span>{unpriced.message}</span><Button size="small" onClick={onPrice}>try again</Button></div></Note>
          : error ? <Note tone="bad">{error.message}</Note> : null}
        <div className="staff-sell-finish">
          <Button variant="primary" size="big" block busy={busy} disabled={!ready} onClick={finish}>{label}</Button>
          {hint ? <p className="small muted" style={{ textAlign: 'center' }}>{hint}</p> : null}
        </div>
      </section>
    </main>
  )
}
