import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { DoorBoard, DoorScan } from '../../../shared/api-door'
import { clock, shortDate, tl } from '../../../shared/format'
import { Button, Field, Loading, Segmented, TextInput, ToastText } from '../../ui/kit'
import type { CameraState } from './camera'
import { isAdmission, logWords, type Source, type Tone } from './words'

// The pieces the door screen is made of. They only show what they are given; index.tsx decides.

/** one line under an answer: the ticket, when it is for, the order, the name of the guest or of the partner who sold it, or a code as it was read */
export interface Detail { kind: 'ticket' | 'when' | 'order' | 'name' | 'code'; text: string }
/** a scan that can be taken back, and the words to say which one */
export interface UndoTarget { ticket_id: string; what: string; order_number: string | null }
/** an answer on the screen */
export interface Shown {
  /** a new number for every answer, so the same answer twice still counts as new */
  id: number
  tone: Tone
  /** the server's reason, or "lost" when it could not be asked */
  reason: string
  headline: string
  sentence: string | null
  /** who let a used ticket in, said after the sentence */
  by?: string | null
  details: Detail[]
  note: string | null
  source: Source
  /** the code that was read, so the same one still in front of the camera is not checked again */
  code: string | null
  undo: UndoTarget | null
  /** "let in anyway" */
  confirm: (() => void) | null
  /** "try again" */
  retry: (() => void) | null
}

// ---- drawings the shared kit does not have ----
const GLYPHS = {
  sound: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4v-5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
  quiet: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4v-5zM16 9.5l5 5m0-5l-5 5',
  torch: 'M8 3h8v3l-2 3v10.5a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5V9L8 6V3zM8 6h8M12 12v2.5',
  keys: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM7 10v.01M10.3 10v.01M13.7 10v.01M17 10v.01M8 14.5h8',
  'no-camera': 'M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM3 3l18 18',
} as const
export const Glyph = ({ name, size = 20 }: { name: keyof typeof GLYPHS; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d={GLYPHS[name]} /></svg>
)

/** the very large sign of an answer. Each has its own shape as well as its own colour: a ring, a triangle, an octagon. */
export function Mark({ tone }: { tone: Tone }) {
  return (
    <svg className={`staff-door-mark ${tone}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tone === 'ok' ? <><circle cx="12" cy="12" r="10" /><path d="M7 12.4l3.4 3.4L17 8.8" /></>
        : tone === 'ask' ? <><path d="M12 3l10 17.5H2L12 3z" /><path d="M12 10v4.5M12 17.4v.01" /></>
        : tone === 'no' ? <><path d="M7.86 2h8.28L22 7.86v8.28L16.14 22H7.86L2 16.14V7.86L7.86 2z" /><path d="M8.6 8.6l6.8 6.8m0-6.8l-6.8 6.8" /></>
        : tone === 'done' ? <><path d="M8.5 13.5L3.5 8.5l5-5" /><path d="M3.5 8.5h11a6 6 0 0 1 0 12H10" /></>
        : <><path d="M2.5 9.2a14 14 0 0 1 19 0M5.6 12.7a9.5 9.5 0 0 1 12.8 0M8.8 16.1a5 5 0 0 1 6.4 0M12 19.6v.01" /><path d="M4 3l16 18" /></>}
    </svg>
  )
}

// ---- the counts that are always on the screen ----
function Count({ label, inside, booked, says, onPress }: { label: string; inside: ReactNode; booked?: number; says: string; onPress?: () => void }) {
  const body = (
    <>
      <span className="staff-door-count-label">{label}</span>
      <span className="staff-door-count-num">
        <b className="num">{inside}</b>
        {booked !== undefined ? <><span className="num staff-door-count-short">/ {booked}</span><span className="num staff-door-count-long">of {booked} booked</span></> : null}
      </span>
    </>
  )
  return onPress ? <button type="button" className="staff-door-count" aria-label={`${says}. show today`} onClick={onPress}>{body}</button> : <div className="staff-door-count" aria-label={says}>{body}</div>
}

/** people in today out of people booked today, and the same for the entry time going on now */
export function Counts({ board, onOpen }: { board: DoorBoard | null; onOpen?: () => void }) {
  if (!board) return <div className="staff-door-counts"><Count label="in today" inside="–" says="loading the counts" /><Count label="entry time" inside="–" says="loading the counts" /></div>
  const slot = board.current ? board.slots.find(s => s.time === board.current!.time) : undefined
  const at = board.current ? clock(board.current.time, 'en') : ''
  const slotLabel = board.current ? { now: `${at} · now`, next: `next · ${at}`, last: `last · ${at}` }[board.current.state] : ''
  return (
    <div className="staff-door-counts">
      <Count label="in today" inside={board.total.inside} booked={board.total.booked} says={`${board.total.inside} people in today, ${board.total.booked} booked`} onPress={onOpen} />
      {slot ? <Count label={slotLabel} inside={slot.inside} booked={slot.booked} says={`the ${at} entry time: ${slot.inside} in, ${slot.booked} booked`} onPress={onOpen} />
        : board.day ? <Count label="day tickets" inside={board.day.inside} booked={board.day.booked} says={`day tickets: ${board.day.inside} in, ${board.day.booked} booked`} onPress={onOpen} />
        : <Count label="entry times" inside={<span className="staff-door-count-none">none today</span>} says="no entry times today" onPress={onOpen} />}
    </div>
  )
}

// ---- the answer: unmistakable from two metres away ----
export function Answer({ shown, busy, onClose, onUndo }: { shown: Shown; busy: boolean; onClose: () => void; onUndo: (target: UndoTarget) => void }) {
  // "let in", "do not let in" and "scan undone" go away with a tap anywhere; a question stays until it is answered
  const tapCloses = shown.tone === 'ok' || shown.tone === 'no' || shown.tone === 'done'
  return (
    <div className={`staff-door-answer ${shown.tone}`} role="alert" data-reason={shown.reason} data-source={shown.source}
      onClick={tapCloses ? e => { if (!(e.target as HTMLElement).closest('button')) onClose() } : undefined}>
      <div className="staff-door-answer-main">
        <Mark tone={shown.tone} />
        <h2 className="staff-door-headline">{shown.headline}</h2>
        {shown.sentence ? <p className="staff-door-sentence"><ToastText text={shown.sentence} />{shown.by ? <>&nbsp;· by <span className="keep">{shown.by}</span></> : null}</p> : null}
        {shown.details.length ? (
          <ul className="staff-door-details">
            {shown.details.map((d, i) => (
              <li key={i} className={d.kind}>
                {d.kind === 'order' ? <>order <span className="mono keep">{d.text}</span></> : d.kind === 'code' ? <span className="mono keep">{d.text}</span> : d.kind === 'name' ? <span className="keep">{d.text}</span> : d.text}
              </li>
            ))}
          </ul>
        ) : null}
        {shown.note ? <p className="staff-door-note">{shown.note}</p> : null}
      </div>
      <div className="staff-door-actions">
        {shown.tone === 'ask' ? (
          <>
            <Button variant="white" size="big" busy={busy} onClick={shown.confirm ?? undefined}>let in anyway</Button>
            <Button size="big" disabled={busy} onClick={onClose}>turn away</Button>
          </>
        ) : shown.tone === 'lost' ? (
          <>
            <Button variant="white" size="big" busy={busy} onClick={shown.retry ?? undefined}>try again</Button>
            <Button size="big" disabled={busy} onClick={onClose}>close</Button>
          </>
        ) : shown.tone === 'no' ? (
          <Button variant="white" size="big" onClick={onClose}>next ticket</Button>
        ) : shown.undo ? (
          <Button icon="undo" onClick={() => onUndo(shown.undo!)}>undo</Button>
        ) : null}
      </div>
      {shown.tone === 'ok' || shown.tone === 'done' ? <span className="staff-door-timer" aria-hidden="true" /> : null}
    </div>
  )
}

// ---- when the camera is not showing a picture: why, in plain words, and what still works ----
const CAMERA: Record<Exclude<CameraState, 'on'>, { title: string; text: string; again?: string }> = {
  off: { title: 'camera off', text: 'a handheld scanner, typing a code and finding a guest all still work.' },
  starting: { title: 'starting the camera', text: 'say yes if the browser asks to use the camera.' },
  blocked: { title: 'the camera is blocked', text: 'this browser was told not to let this page use the camera. tap the lock or the “aA” beside the address, allow the camera, then try again.', again: 'try again' },
  missing: { title: 'no camera found', text: 'this device has no camera this page can use.', again: 'look again' },
  insecure: { title: 'the camera needs https', text: 'browsers only open the camera on an address that starts with https. ask whoever set this device up.' },
  busy: { title: 'the camera is busy', text: 'another app or tab is using it, or it stopped. close the other one, then try again.', again: 'try again' },
  failed: { title: 'the camera did not start', text: 'try again. if it still does not start, close the browser and open it again.', again: 'try again' },
}
export function CameraNotice({ state, onRetry, onTurnOn }: { state: Exclude<CameraState, 'on'>; onRetry: () => void; onTurnOn: () => void }) {
  const words = CAMERA[state]
  return (
    <div className="staff-door-notice" data-camera-notice={state}>
      {state === 'starting' ? <span className="spinner" /> : <Glyph name="no-camera" size={44} />}
      <h2>{words.title}</h2>
      <p>{words.text}</p>
      {state === 'off' ? <Button variant="white" icon="camera" onClick={onTurnOn}>turn the camera on</Button> : null}
      {words.again ? <Button onClick={onRetry}>{words.again}</Button> : null}
      {state !== 'off' && state !== 'starting' ? <p className="small">meanwhile a handheld scanner, typing a code and finding a guest all still work.</p> : null}
    </div>
  )
}

// ---- by hand: the code under the QR code ----
/** whether the cursor belongs in the code box: again once the answer has gone. One that waits for a person puts it away, and with it the keyboard of a phone, which would cover the buttons; "let in" leaves it as it is */
export const cursorAfter = (shown: Shown | null): boolean | undefined => (!shown ? true : shown.tone === 'ok' || shown.tone === 'done' ? undefined : false)

export function CodePanel({ cursor, onCheck }: { cursor: boolean | undefined; onCheck: (text: string) => void }) {
  const [text, setText] = useState('')
  const id = useId()
  useEffect(() => { const box = document.getElementById(id); if (cursor) box?.focus(); else if (cursor === false) box?.blur() }, [cursor, id])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const typed = text.trim()
    if (!typed) return
    setText('')
    onCheck(typed)
  }
  return (
    <form className="staff-door-form" onSubmit={submit}>
      <Field label="ticket code" hint="the letters and numbers under the qr code. capitals and spaces do not matter.">
        <TextInput id={id} className="mono staff-door-code" value={text} onChange={e => setText(e.target.value)} placeholder="ABCD EFGH JKMN PQRS" maxLength={600}
          autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="go" />
      </Field>
      {/* never switched off while a ticket is checked: enter would do nothing then, and the next ticket of a scanner would lie in the box without a word */}
      <Button type="submit" variant="white" size="big" block disabled={!text.trim()}>check ticket</Button>
    </form>
  )
}

// ---- one tap away: the last scans, and the day's entry times ----
function Recent({ scans, board, myName, manager, onUndo }: { scans: DoorScan[]; board: DoorBoard; myName: string; manager: boolean; onUndo: (target: UndoTarget) => void }) {
  if (!scans.length) return <p className="staff-door-empty">no scans yet.</p>
  const letIn = new Set<string>()
  const now = Date.parse(board.at)
  return (
    <ul className="staff-door-list">
      {scans.map(s => {
        const words = logWords(s.result)
        const what = s.label ? `${tl(s.label, 'en')}${s.admits && s.admits > 1 ? ` · admit ${s.admits}` : ''}` : ''
        // the line that let a ticket in (its newest one) can be undone while the ticket is still used. door staff get ten minutes; the server has the last word.
        const newest = isAdmission(s.result) && !!s.ticket_id && !letIn.has(s.ticket_id)
        if (newest) letIn.add(s.ticket_id!)
        const canUndo = newest && s.ticket_status === 'used' && (manager || now - Date.parse(s.at) < 10 * 60000)
        return (
          <li key={s.id} className="staff-door-scan-row" data-result={s.result}>
            <span className={`staff-door-dot ${words.tone}`} />
            <span className={`staff-door-scan-when ${s.date === board.today ? 'num' : ''}`}>{s.date === board.today ? clock(s.time, 'en') : shortDate(s.date, 'en')}</span>
            <span className="grow staff-door-scan-what">
              <span className="strong">{words.text}</span>
              {/* each piece stays whole when the line wraps; the dots between them are drawn by door.css */}
              <span className="muted small staff-door-scan-bits">
                {what ? <span className="long">{what}</span> : null}
                {s.order_number ? <span className="mono keep">{s.order_number}</span> : null}
                {s.code ? <span className="mono keep long">{s.code}</span> : null}
                {s.staff && s.staff !== myName ? <span className="keep">{s.staff}</span> : null}
              </span>
            </span>
            {canUndo ? <Button size="small" icon="undo" aria-label="undo this scan" onClick={() => onUndo({ ticket_id: s.ticket_id!, what: what || 'this ticket', order_number: s.order_number })} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

function Times({ board }: { board: DoorBoard }) {
  const list = useRef<HTMLUListElement>(null)
  const current = board.current?.time
  // bring the entry time going on now into the middle of the list (without moving anything else on the screen)
  useEffect(() => {
    const box = list.current, row = box?.querySelector<HTMLElement>('[data-current]')
    if (box && row) box.scrollTop = row.offsetTop - box.clientHeight / 2 + row.clientHeight / 2
  }, [current])
  const row = (key: string, name: ReactNode, inside: number, booked: number | null, cls = '', isCurrent = false) => (
    <li key={key} className={`staff-door-time-row ${cls}`} data-current={isCurrent || undefined}>
      <span className="staff-door-time-name">{name}</span>
      {booked === null ? null : <span className="staff-door-bar">{booked ? <i style={{ width: `${Math.min(100, Math.round((inside / booked) * 100))}%` }} /> : null}</span>}
      <span className="num staff-door-time-num"><b>{inside}</b>{booked === null ? ' in' : ` / ${booked}`}</span>
    </li>
  )
  if (!board.slots.length && !board.day && !board.open) return <p className="staff-door-empty">no entry times today.</p>
  return (
    <ul className="staff-door-list" ref={list}>
      <li className="staff-door-time-row head"><span>entry time</span><span /><span>in / booked</span></li>
      {board.slots.map(s => {
        const isCurrent = s.time === current
        const past = board.date === board.today && !isCurrent && s.time < board.clock
        const tag = isCurrent && board.current ? { now: 'now', next: 'next', last: 'last' }[board.current.state] : null
        return row(s.time, <>{clock(s.time, 'en')}{tag ? <span className="staff-door-time-tag">{tag}</span> : null}</>, s.inside, s.booked, isCurrent ? 'current' : past ? 'past' : '', isCurrent)
      })}
      {board.day ? row('day', 'day tickets', board.day.inside, board.day.booked) : null}
      {board.open ? row('open', 'open tickets', board.open.inside, null) : null}
      {board.other.inside ? row('other', 'tickets for another day', board.other.inside, null) : null}
    </ul>
  )
}

export type TodayList = 'scans' | 'times'
/** both lists side by side when there is room (split); otherwise one at a time */
export function Today({ board, split, list, onList, myName, manager, onUndo }: { board: DoorBoard | null; split: boolean; list: TodayList; onList: (list: TodayList) => void; myName: string; manager: boolean; onUndo: (target: UndoTarget) => void }) {
  if (!board) return <Loading />
  const scans = <Recent scans={board.scans} board={board} myName={myName} manager={manager} onUndo={onUndo} />
  const times = <Times board={board} />
  if (split) {
    return (
      <>
        <div className="staff-door-col"><h2 className="eyebrow">last scans</h2>{scans}</div>
        <div className="staff-door-col"><h2 className="eyebrow">entry times today</h2>{times}</div>
      </>
    )
  }
  return (
    <>
      <Segmented value={list} onChange={onList} label="what to show" options={[{ value: 'times', label: 'entry times' }, { value: 'scans', label: 'last scans' }]} />
      <div className="staff-door-col">{list === 'scans' ? scans : times}</div>
    </>
  )
}
