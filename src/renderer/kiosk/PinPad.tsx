import { useEffect, useRef, useState } from 'react'
import { DEFAULT_SETTINGS } from '../../shared/types'
import { Icon } from '../theme/Icon'

export default function PinPad({ onOk, onCancel }: { onOk: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')

  const press = async (d: string) => {
    const next = (pin + d).slice(0, 8)
    setPin(next); setErr('')
    let expected = DEFAULT_SETTINGS.adminPin
    try { expected = (await window.booth.settings.get()).adminPin } catch { /* use default */ }
    if (next === expected) onOk()
    else if (next.length >= expected.length) { setErr('wrong pin'); setTimeout(() => setPin(''), 350) }
  }

  // a laptop has a number row: typing works as well as tapping
  const keys = useRef<(k: string) => void>(() => {})
  keys.current = k => { if (/^\d$/.test(k)) void press(k); else if (k === 'Backspace') { setPin(p => p.slice(0, -1)); setErr('') } else if (k === 'Escape') onCancel() }
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (/^\d$/.test(e.key) || e.key === 'Backspace' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); keys.current(e.key) } }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])

  return (
    <div className="pin-wrap" onPointerDown={e => e.target === e.currentTarget && onCancel()}>
      <div className="pin-card">
        <h3>staff access</h3>
        <div className="pin-dots">{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <p className="pin-err">{err}</p>
        <div className="pin-pad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <button key={d} onClick={() => press(d)}>{d}</button>)}
          <button className="pin-fn" onClick={() => { setPin(''); setErr('') }}>clear</button>
          <button onClick={() => press('0')}>0</button>
          <button className="pin-fn" onClick={onCancel} aria-label="cancel"><Icon name="close" size={24} /></button>
        </div>
      </div>
    </div>
  )
}
