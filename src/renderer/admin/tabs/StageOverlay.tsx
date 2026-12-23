import React, { useRef } from 'react'
import { cleanStage, type StagePart } from '../helpers'

type Side = keyof StagePart
const NONE: StagePart = { left: 0, right: 0, top: 0, bottom: 0 }
/** which arrow key leaves more of the picture out, per edge */
const MORE: Record<Side, string> = { left: 'ArrowRight', right: 'ArrowLeft', top: 'ArrowDown', bottom: 'ArrowUp' }
const LESS: Record<Side, string> = { left: 'ArrowLeft', right: 'ArrowRight', top: 'ArrowUp', bottom: 'ArrowDown' }

/**
 * The part of the camera picture the booth uses. Everything outside it is shaded. Each white edge can be dragged, or moved
 * with the arrow keys when it has the focus. The overlay must sit exactly on top of the picture.
 */
export default function StageOverlay({ stage, onChange }: { stage?: StagePart; onChange(s: StagePart | undefined): void }) {
  const box = useRef<HTMLDivElement>(null)
  const st = stage ?? NONE
  const set = (side: Side, v: number) => onChange(cleanStage({ ...st, [side]: v }))
  const move = (side: Side) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !box.current) return
    const r = box.current.getBoundingClientRect()
    const fx = (e.clientX - r.left) / Math.max(1, r.width), fy = (e.clientY - r.top) / Math.max(1, r.height)
    set(side, side === 'left' ? fx : side === 'right' ? 1 - fx : side === 'top' ? fy : 1 - fy)
  }
  const key = (side: Side) => (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 0.05 : 0.01
    if (e.key === MORE[side]) set(side, st[side] + d)
    else if (e.key === LESS[side]) set(side, st[side] - d)
    else if (e.key === 'Home') set(side, 0)
    else return
    e.preventDefault()
  }
  const edge = (side: Side) => {
    const upright = side === 'left' || side === 'right'
    const at = `${(side === 'left' ? st.left : side === 'right' ? 1 - st.right : side === 'top' ? st.top : 1 - st.bottom) * 100}%`
    return (
      <button key={side} type="button" role="slider" className={`edge ${upright ? 'v' : 'h'}`} style={upright ? { left: at } : { top: at }}
        aria-label={`${side} edge of the part to use`} aria-orientation={upright ? 'horizontal' : 'vertical'} aria-valuemin={0} aria-valuemax={45} aria-valuenow={Math.round(st[side] * 100)} aria-valuetext={`${Math.round(st[side] * 100)}% left out at the ${side}`}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); e.currentTarget.focus() }} onPointerMove={move(side)} onPointerUp={e => e.currentTarget.releasePointerCapture(e.pointerId)} onKeyDown={key(side)} />
    )
  }
  const pct = (v: number) => `${v * 100}%`
  return (
    <div ref={box} className="ad-stage">
      <i className="shade" style={{ left: 0, top: 0, bottom: 0, width: pct(st.left) }} />
      <i className="shade" style={{ right: 0, top: 0, bottom: 0, width: pct(st.right) }} />
      <i className="shade" style={{ top: 0, left: pct(st.left), right: pct(st.right), height: pct(st.top) }} />
      <i className="shade" style={{ bottom: 0, left: pct(st.left), right: pct(st.right), height: pct(st.bottom) }} />
      {(['left', 'right', 'top', 'bottom'] as Side[]).map(edge)}
    </div>
  )
}
