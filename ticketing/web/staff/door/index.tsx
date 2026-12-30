import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DoorBoard, DoorUndone } from '../../../shared/api-door'
import type { ScanResult, ScanTicket } from '../../../shared/api-staff'
import { codeFromScan } from '../../../shared/codes'
import { clock, tl } from '../../../shared/format'
import { api, ApiFailure, qs } from '../../lib/api'
import { useAction, useStored } from '../../lib/hooks'
import { atLeast } from '../../lib/session'
import { Button, Icon, Note, Sheet, type IconName } from '../../ui/kit'
import type { StaffAreaProps } from '../types'
import { useCamera } from './camera'
import { FindPanel } from './find'
import { Answer, CameraNotice, CodePanel, Counts, Glyph, Mark, Today, type Detail, type Shown, type TodayList, type UndoTarget } from './parts'
import { signal, wakeSound, type Signal } from './sound'
import { useWedge } from './wedge'
import { admit, atVenue, HEADLINE, sentenceOf, TONE, undoneLine, usedLine, whenFor, type Source, type Tone } from './words'
import './door.css'

// The door: the screen staff hold at the entrance, on a phone in one hand or a tablet on a stand.
// A ticket reaches it four ways (the camera, a handheld scanner, a typed code, a guest found by name) and every one of them
// goes through the same check on the server. Nothing is kept for later: with no connection, no ticket can be checked.

/** the same code in front of the camera or scanner again this soon is not checked again */
const SAME_CODE_MS = 3000
/** with two tickets in front of the camera at once, each answer stays at least this long before the next one takes its place */
const ANSWER_AT_LEAST_MS = 700
/** "let in" goes back to scanning by itself */
const OK_STAYS_MS = 2500
/** how long to wait for the server before saying the ticket was not checked */
const SLOW_MS = 10000
const BOARD_EVERY_MS = 30000
const BOARD_WHEN_DOWN_MS = 3000
/** door staff can undo their scans this long; managers always (the server has the last word) */
const UNDO_MS = 10 * 60000
/** a tablet: room for the lists beside the camera */
const WIDE = '(min-width: 700px) and (min-height: 700px)'
/** taking a scan back is not an answer to a scan: it stays silent, so the three sounds keep their meaning */
const SOUND: Record<Tone, Signal | null> = { ok: 'ok', ask: 'ask', no: 'no', lost: 'ask', done: null }

type Tab = 'scan' | 'code' | 'find' | 'today'
type Trouble = null | 'offline' | 'server'
const TABS: { id: Tab; label: string; icon: IconName | 'keys' }[] = [
  { id: 'scan', label: 'scan', icon: 'scan' },
  { id: 'code', label: 'type code', icon: 'keys' },
  { id: 'find', label: 'find guest', icon: 'search' },
  { id: 'today', label: 'today', icon: 'list' },
]

const toFailure = (e: unknown): ApiFailure => (e instanceof ApiFailure ? e : new ApiFailure(0, 'error', 'something went wrong: try again'))
/** stops waiting after a while (the request itself may still arrive) */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((yes, no) => {
    const timer = window.setTimeout(() => no(new ApiFailure(0, 'slow', 'no answer yet')), ms)
    promise.then(v => { window.clearTimeout(timer); yes(v) }, e => { window.clearTimeout(timer); no(e) })
  })
}
const ticketsWord = (n: number): string => `${n} ticket${n === 1 ? '' : 's'}`
/** why a check got no answer, and what that means for the ticket (or the n tickets) in hand */
function lostWords(e: ApiFailure, n = 1): string {
  const why = e.code === 'offline' ? 'no connection' : e.code === 'slow' ? 'no answer yet' : e.status === 401 ? 'you are signed out' : null
  return why ? `${why}. ${n === 1 ? 'this ticket is' : `${ticketsWord(n)} are`} not checked.` : e.message
}

const whatOf = (t: ScanTicket): string => `${tl(t.label, 'en')}${t.admits > 1 ? ` · admit ${t.admits}` : ''}`
const targetOf = (t: ScanTicket): UndoTarget => ({ ticket_id: t.id, what: whatOf(t), order_number: t.order_number })
const detailsOf = (t: ScanTicket, today: string): Detail[] => [
  { kind: 'ticket', text: whatOf(t) },
  { kind: 'when', text: whenFor(t, today) },
  ...(t.order_number ? [{ kind: 'order' as const, text: t.order_number }] : t.partner ? [{ kind: 'name' as const, text: t.partner }] : []),
  ...(t.holder_name ? [{ kind: 'name' as const, text: t.holder_name }] : []),
]

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const changed = () => setMatches(media.matches)
    changed()
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [query])
  return matches
}

export default function Door({ me, run, onExit }: StaffAreaProps) {
  const manager = atLeast(me, 'manager')
  const root = useRef<HTMLDivElement>(null)
  const [muted, setMuted] = useStored('is_door_muted', false)
  const [cameraOn, setCameraOn] = useStored('is_door_camera', true)
  const [tab, setTab] = useState<Tab>('scan')
  const [todayList, setTodayList] = useState<TodayList>('scans')
  const wide = useMedia(WIDE)
  const showing: Tab = wide && tab === 'today' ? 'scan' : tab

  const [board, setBoard] = useState<DoorBoard | null>(null)
  const [trouble, setTrouble] = useState<Trouble>(() => (navigator.onLine === false ? 'offline' : null))
  const [signedOut, setSignedOut] = useState(false)
  const [shown, setShown] = useState<Shown | null>(null)
  const [busy, setBusy] = useState(false)
  const [nudge, setNudge] = useState(0)
  /** a scanner sent another ticket while one was still being checked: say so on the "checking" plate */
  const [hurried, setHurried] = useState(false)
  /** the last ticket let in on this device, so it can be undone after its answer has gone */
  const [last, setLast] = useState<{ target: UndoTarget; at: string } | null>(null)
  const [undoing, setUndoing] = useState<UndoTarget | null>(null)
  /** tickets scanned or undone here, by id: the found guest's list shows them as they are now */
  const [changed, setChanged] = useState<Record<string, ScanTicket>>({})

  // what the camera, the scanner and late answers read without waiting for the next draw of the screen
  const live = useRef({
    alive: true, busy: false, blocked: false, muted, shown: null as Shown | null, shownAt: 0, serial: 0, nagged: 0, boardTurn: 0,
    /** the codes read lately, and when each was last in front of us */
    seen: new Map<string, number>(),
    /** the server's clock minus this device's */
    skew: 0,
    /** codes whose check got no answer, and when (server time) the check was sent */
    lost: new Map<string, number>(),
  })
  /** a scan would not be seen: the sign-in is gone, or the "undo this scan?" question is over the screen */
  const blocked = signedOut || !!undoing
  live.current.muted = muted
  live.current.blocked = blocked
  const today = board?.today ?? run.today
  const serverNow = () => Date.now() + live.current.skew

  useEffect(() => { live.current.alive = true; return () => { live.current.alive = false } }, [])

  // fill the screen below whatever the staff shell shows above this area, and keep the page itself from scrolling
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const html = document.documentElement
    const fit = () => {
      const top = `${Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY))}px`
      el.style.setProperty('--door-top', top)
    }
    fit()
    const above = el.previousElementSibling
    const watch = above && 'ResizeObserver' in window ? new ResizeObserver(fit) : null
    if (above) watch?.observe(above)
    window.addEventListener('resize', fit)
    html.classList.add('staff-door-open')
    window.scrollTo(0, 0)
    return () => { watch?.disconnect(); window.removeEventListener('resize', fit); html.classList.remove('staff-door-open') }
  }, [])

  // browsers keep a page silent until it is touched; and a door screen should not go to sleep
  useEffect(() => {
    const wake = () => wakeSound()
    window.addEventListener('pointerdown', wake, true)
    window.addEventListener('keydown', wake, true)
    return () => { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true) }
  }, [])
  useEffect(() => {
    type Lock = { release: () => Promise<void> }
    const locks = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Lock> } }).wakeLock
    let lock: Lock | null = null, over = false
    const hold = () => {
      if (!locks || document.visibilityState !== 'visible') return
      locks.request('screen').then(l => { if (over) void l.release().catch(() => {}); else lock = l }, () => { /* the device would rather sleep */ })
    }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => { over = true; document.removeEventListener('visibilitychange', hold); void lock?.release().catch(() => {}) }
  }, [])

  /** what a failed call says about the whole screen */
  const failed = useCallback((e: ApiFailure) => {
    if (e.status === 401) setSignedOut(true)
    else if (e.code === 'offline') setTrouble('offline')
    else if (e.status >= 500 || e.code === 'slow') setTrouble('server')
  }, [])

  // ---- the counts and the lists: after every scan, and every 30 seconds ----
  const loadBoard = useCallback(async () => {
    const s = live.current
    const turn = ++s.boardTurn
    try {
      const b = await api.get<DoorBoard>(`/api/door/board${qs({ run_id: run.id })}`)
      if (!s.alive || turn !== s.boardTurn) return
      s.skew = Date.parse(b.at) - Date.now()
      setBoard(b)
      setTrouble(null)
    } catch (e) {
      if (s.alive && turn === s.boardTurn) failed(toFailure(e))
    }
  }, [run.id, failed])
  useEffect(() => { void loadBoard() }, [loadBoard])
  useEffect(() => {
    // while there is trouble, look often: this is how the screen notices the connection is back
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') void loadBoard() }, trouble ? BOARD_WHEN_DOWN_MS : BOARD_EVERY_MS)
    return () => window.clearInterval(id)
  }, [loadBoard, trouble])
  useEffect(() => {
    const up = () => void loadBoard()
    const down = () => { setTrouble('offline'); void loadBoard() }
    const back = () => { if (document.visibilityState === 'visible') void loadBoard() }
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    document.addEventListener('visibilitychange', back)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); document.removeEventListener('visibilitychange', back) }
  }, [loadBoard])

  // ---- answers ----
  const say = useCallback((next: Shown | null) => { live.current.shown = next; setShown(next) }, [])
  const present = (next: Omit<Shown, 'id'>) => {
    const s = live.current
    say({ ...next, id: ++s.serial })
    s.shownAt = Date.now()
    const sound = SOUND[next.tone]
    if (sound) signal(sound, s.muted)
    if (next.code) s.seen.set(next.code, s.shownAt)
  }
  const dismiss = useCallback(() => {
    const s = live.current
    if (s.shown?.code) s.seen.set(s.shown.code, Date.now())
    say(null)
  }, [say])
  /** a scan that is not being taken right now: say so, but not five times a second */
  const nag = (hurry = false) => {
    const s = live.current
    if (hurry) setHurried(true)
    if (Date.now() - s.nagged < 1500) return
    s.nagged = Date.now()
    signal('ask', s.muted)
    setNudge(n => n + 1)
  }
  useEffect(() => { if (!busy) setHurried(false) }, [busy])
  useEffect(() => {
    if (!shown) return
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss() }
    window.addEventListener('keydown', key)
    const timer = shown.tone === 'ok' || shown.tone === 'done' ? window.setTimeout(() => { if (live.current.shown?.id === shown.id) dismiss() }, OK_STAYS_MS) : 0
    return () => { window.removeEventListener('keydown', key); window.clearTimeout(timer) }
  }, [shown, dismiss])

  /**
   * The answer to a scan can get lost on its way back. Asked again, the server then says "already used": by us, moments ago.
   * That guest is let in; anything older, or used by somebody else, is a real "already used".
   */
  const wasOurs = (r: ScanResult, code: string): boolean => {
    const sent = live.current.lost.get(code)
    const used = r.ticket?.used_at ? Date.parse(r.ticket.used_at) : NaN
    return r.reason === 'already_used' && sent !== undefined && r.ticket?.used_by === me.name && used >= sent - 5000 && used <= sent + SLOW_MS + 20000
  }

  const answerOf = (r: ScanResult, o: { source: Source; text: string; code: string; confirm: boolean; why?: ScanResult['reason']; ours: boolean }): Omit<Shown, 'id'> => {
    const t = r.ticket
    const base = { source: o.source, code: o.code, undo: null, confirm: null, retry: null, note: null, sentence: null, details: t ? detailsOf(t, today) : [] }
    if (t && (r.result === 'ok' || o.ours)) {
      return { ...base, tone: 'ok', reason: 'admitted', headline: admit(t.admits), undo: targetOf(t), note: o.ours ? 'let in a moment ago: the first answer got lost' : o.confirm ? `${o.why ? `${HEADLINE[o.why]} · ` : ''}let in anyway` : null }
    }
    if (r.result === 'warn') {
      return { ...base, tone: 'ask', reason: r.reason, headline: HEADLINE[r.reason], sentence: sentenceOf(r), confirm: () => void check(o.text, o.source, { confirm: true, why: r.reason }) }
    }
    return {
      ...base, tone: TONE[r.result], reason: r.reason, headline: r.result === 'ok' ? r.message : HEADLINE[r.reason],
      sentence: r.result === 'ok' ? null : (r.reason === 'already_used' && t ? usedLine(t, run.timezone, today, serverNow()) : null) ?? sentenceOf(r),
      by: r.reason === 'already_used' ? t?.used_by : null,
      details: t ? base.details : [{ kind: 'code', text: o.code.slice(0, 24) }],
    }
  }

  /** one ticket, however it reached us */
  const check = async (raw: string, source: Source, opts: { confirm?: boolean; why?: ScanResult['reason']; again?: boolean } = {}): Promise<void> => {
    const s = live.current
    const text = raw.trim().slice(0, 600)
    const code = codeFromScan(text)
    if (!code || s.blocked) return
    const now = Date.now()
    if ((source === 'camera' || source === 'scanner') && !opts.confirm && !opts.again) {
      const lastSeen = s.seen.get(code)
      if (lastSeen !== undefined && now - lastSeen < SAME_CODE_MS) { s.seen.set(code, now); return }   // the same code, still in front of us
      if (s.busy) { if (source === 'scanner') nag(true); return }   // nothing is kept for later
      if (s.shown?.tone === 'ask' || s.shown?.tone === 'lost') { nag(); return }   // the ticket before this one still needs a person to decide
      if (source === 'camera' && s.shown && now - s.shownAt < ANSWER_AT_LEAST_MS) return
    } else if (s.busy) return
    s.seen.set(code, now)
    for (const [old, at] of s.seen) if (now - at > 60000) s.seen.delete(old)
    s.busy = true
    setBusy(true)
    const sent = now + s.skew
    for (const [old, at] of s.lost) if (sent - at > 5 * 60000) s.lost.delete(old)
    const request = api.post<ScanResult>('/api/door/scan', { code: text, run_id: run.id, ...(opts.confirm ? { confirm: true } : {}) })
    let out: ScanResult | ApiFailure
    try { out = await within(request, SLOW_MS) } catch (e) { out = toFailure(e) }
    if (!s.alive) return
    s.busy = false
    setBusy(false)

    const answered = (r: ScanResult) => {
      setTrouble(null)
      const ours = wasOurs(r, code)
      s.lost.delete(code)
      present(answerOf(r, { source, text, code, confirm: !!opts.confirm, why: opts.why, ours }))
      const t = r.ticket
      if (t) setChanged(c => ({ ...c, [t.id]: t }))
      if (t?.used_at && (r.result === 'ok' || ours)) setLast({ target: targetOf(t), at: t.used_at })
      void loadBoard()
    }
    if (out instanceof ApiFailure) {
      failed(out)
      if (!s.lost.has(code)) s.lost.set(code, sent)
      present({ tone: 'lost', reason: 'lost', headline: 'not checked', sentence: lostWords(out), details: [], note: null, source, code, undo: null, confirm: null, retry: () => void check(text, source, { ...opts, again: true }) })
      const mine = s.serial
      // the answer may still arrive: if "not checked" is still on the screen then, show the answer instead
      if (out.code === 'slow') request.then(r => { if (s.alive && s.shown?.id === mine) answered(r) }, () => {})
      return
    }
    answered(out)
  }

  /** every ticket of one order, one after the other, with one answer for all of them */
  const letAll = async (tickets: ScanTicket[], about: { number: string | null; name: string | null }, so: { confirm?: boolean; people?: number; count?: number } = {}): Promise<void> => {
    const s = live.current
    if (s.busy || s.blocked || !tickets.length) return
    s.busy = true
    setBusy(true)
    let people = so.people ?? 0, count = so.count ?? 0   // let in so far
    const asked: { ticket: ScanTicket; answer: ScanResult }[] = [], refused: ScanResult[] = [], fresh: Record<string, ScanTicket> = {}
    const left = [...tickets]
    let failure: ApiFailure | null = null
    let lastIn: ScanTicket | null = null
    while (left.length) {
      const ticket = left[0]
      const sent = serverNow()
      try {
        const r = await within(api.post<ScanResult>('/api/door/scan', { code: ticket.code, run_id: run.id, ...(so.confirm ? { confirm: true } : {}) }), SLOW_MS)
        left.shift()
        const ours = wasOurs(r, ticket.code)
        s.lost.delete(ticket.code)
        if (r.ticket) fresh[r.ticket.id] = r.ticket
        if (r.result === 'ok' || ours) { people += r.ticket?.admits ?? ticket.admits; count++; lastIn = r.ticket ?? lastIn }
        else if (r.result === 'warn') asked.push({ ticket, answer: r })
        else refused.push(r)
      } catch (e) {
        failure = toFailure(e)
        if (!s.lost.has(ticket.code)) s.lost.set(ticket.code, sent)
        break
      }
    }
    if (!s.alive) return
    s.busy = false
    setBusy(false)
    setChanged(c => ({ ...c, ...fresh }))
    if (lastIn?.used_at) setLast({ target: targetOf(lastIn), at: lastIn.used_at })
    void loadBoard()

    const who: Detail[] = [...(about.number ? [{ kind: 'order' as const, text: about.number }] : []), ...(about.name ? [{ kind: 'name' as const, text: about.name }] : [])]
    const base = { source: 'list' as const, code: null, undo: null, confirm: null, retry: null, note: null, sentence: null }
    if (failure) {
      failed(failure)
      const todo = [...asked.map(a => a.ticket), ...left]
      present({ ...base, tone: 'lost', reason: 'lost', headline: 'not checked', sentence: lostWords(failure, todo.length), details: who, note: people ? `${people} ${people === 1 ? 'person was' : 'people were'} let in before that` : null,
        retry: () => void letAll(todo, about, { ...so, people, count }) })
      return
    }
    setTrouble(null)
    if (asked.length) {
      const first = asked[0].answer
      present({ ...base, tone: 'ask', reason: first.reason, headline: HEADLINE[first.reason], sentence: sentenceOf(first),
        details: [{ kind: 'ticket', text: `${ticketsWord(asked.length)} · ${asked.reduce((n, a) => n + a.ticket.admits, 0)} people` }, ...who], note: people ? `${people} already let in` : null,
        confirm: () => void letAll(asked.map(a => a.ticket), about, { confirm: true, people, count }) })
    } else if (people) {
      present({ ...base, tone: 'ok', reason: 'admitted', headline: admit(people), details: [{ kind: 'ticket', text: ticketsWord(count) }, ...who],
        note: refused.length ? `${ticketsWord(refused.length)} not let in: ${HEADLINE[refused[0].reason]}` : so.confirm ? 'let in anyway' : null })
    } else if (refused.length) {
      present(answerOf(refused[0], { source: 'list', text: tickets[0].code, code: tickets[0].code, confirm: false, ours: false }))
    }
  }

  // ---- taking a scan back ----
  const mayUndo = (usedAt: string | null): boolean => manager || (!!usedAt && serverNow() - Date.parse(usedAt) < UNDO_MS)
  const undo = useAction(async (target: UndoTarget) => {
    try {
      const { ticket } = await api.post<DoorUndone>('/api/door/undo', { ticket_id: target.ticket_id })
      setChanged(c => ({ ...c, [ticket.id]: ticket }))
      setLast(l => (l?.target.ticket_id === ticket.id ? null : l))
      setUndoing(null)
      // said as large as an answer, and gone at the next scan (never over a question that is still waiting for a person)
      const now = live.current.shown
      if (!now || now.tone === 'ok' || now.tone === 'no' || now.tone === 'done') {
        // with its time as it is now: a ticket whose order was moved in the meantime has gone along to the new one
        present({ tone: 'done', reason: 'undone', headline: 'scan undone', sentence: undoneLine(ticket), note: null, source: 'list', code: null, undo: null, confirm: null, retry: null, details: detailsOf(ticket, today) })
      }
    } catch (e) {
      failed(toFailure(e))
      throw e
    } finally {
      void loadBoard()
    }
  })
  const askUndo = (target: UndoTarget) => { undo.clear(); setUndoing(target) }
  const closeUndo = useCallback(() => setUndoing(null), [])

  // ---- the ways in ----
  const camera = useCamera({ on: cameraOn && !signedOut, looking: showing === 'scan' && !blocked, onCode: text => void check(text, 'camera') })
  useWedge(text => void check(text, 'scanner'))
  const noticed = camera.state === 'on' ? null : camera.state

  return (
    <div className="staff-door" ref={root} data-tone={shown?.tone ?? 'idle'} data-nudge={nudge ? (nudge % 2 ? 'a' : 'b') : undefined} data-camera={camera.state} data-reader={camera.reader ?? undefined} data-busy={busy || undefined}>
      <div className="staff-door-inner">
        <header className="staff-bar">
          <Button icon="arrow-left" aria-label="back to the staff home" onClick={onExit} />
          <h1>door</h1>
          <span className="grow muted staff-door-run">{run.short}</span>
          <button type="button" className="staff-door-sound" aria-pressed={!muted} aria-label={muted ? 'sound is off. turn it on' : 'sound is on. turn it off'}
            onClick={() => { setMuted(!muted); if (muted) signal('ok', false) }}>
            <Glyph name={muted ? 'quiet' : 'sound'} /><span>{muted ? 'sound off' : 'sound on'}</span>
          </button>
        </header>
        <Counts board={board} onOpen={wide ? undefined : () => { setTodayList('times'); setTab('today') }} />

        <div className="staff-door-body">
          <div className="staff-door-main">
            {/* the camera stays where it is under the other ways in, so coming back to it is instant */}
            <section className={`staff-door-stage ${showing === 'scan' ? '' : 'away'}`} aria-label="camera">
              <video ref={camera.video} className="staff-door-video" playsInline muted autoPlay />
              {noticed ? <CameraNotice state={noticed} onRetry={camera.retry} onTurnOn={() => setCameraOn(true)} /> : (
                <>
                  <div className="staff-door-aim" aria-hidden="true"><i /><i /><i /><i /></div>
                  {last ? null : <p className="staff-door-hint">show the ticket’s code to the camera</p>}
                </>
              )}
              {cameraOn && (camera.state === 'on' || camera.state === 'starting') ? (
                <div className="staff-door-tools">
                  {camera.state === 'on' && camera.torch.there ? <button type="button" className={`staff-door-tool ${camera.torch.on ? 'lit' : ''}`} aria-pressed={camera.torch.on} onClick={camera.torch.flip}><Glyph name="torch" /><span>light</span></button> : null}
                  <button type="button" className="staff-door-tool" aria-pressed="true" aria-label="the camera is on. turn it off" onClick={() => setCameraOn(false)}><Icon name="camera" /><span>camera on</span></button>
                </div>
              ) : null}
              {last ? (
                <div className="staff-door-last">
                  <span className="staff-door-dot ok" />
                  <span className="grow staff-door-last-what"><span>last let in</span><span><span className="strong">{last.target.what}</span> · {clock(atVenue(last.at, run.timezone).time, 'en')}</span></span>
                  {mayUndo(last.at) ? <Button size="small" icon="undo" onClick={() => askUndo(last.target)}>undo</Button> : null}
                </div>
              ) : null}
            </section>
            <section className="staff-door-panel" hidden={showing !== 'code'} aria-label="type a code">
              <CodePanel active={showing === 'code'} busy={busy} onCheck={text => void check(text, 'typed')} />
            </section>
            <section className="staff-door-panel" hidden={showing !== 'find'} aria-label="find a guest">
              <FindPanel runId={run.id} timezone={run.timezone} today={today} changed={changed} active={showing === 'find'} busy={busy}
                mayUndo={t => t.status === 'used' && mayUndo(t.used_at)} onCheck={text => void check(text, 'typed')} onLetIn={t => void check(t.code, 'list')}
                onLetAll={(tickets, about) => void letAll(tickets, about)} onUndo={askUndo} onFailure={failed} />
            </section>
            <section className="staff-door-today" hidden={!wide && showing !== 'today'} aria-label="today">
              <Today board={board} split={wide} list={todayList} onList={setTodayList} myName={me.name} manager={manager} onUndo={askUndo} />
            </section>
          </div>

          <nav className="staff-door-tabs" aria-label="ways to check a ticket">
            {TABS.map(t => (
              <button key={t.id} type="button" className={`staff-door-tab ${t.id === 'today' ? 'phone' : ''}`} aria-pressed={showing === t.id} onClick={() => setTab(t.id)}>
                {t.icon === 'keys' ? <Glyph name="keys" size={22} /> : <Icon name={t.icon} size={22} />}
                <span>{t.label}</span>
              </button>
            ))}
          </nav>

          {trouble && !signedOut ? (
            <div className="staff-door-cover" role="alert" data-trouble={trouble}>
              <Mark tone="lost" />
              <h2>{trouble === 'offline' ? 'no connection' : 'not answering'}</h2>
              <p>{trouble === 'offline' ? 'tickets cannot be checked without it.' : 'the ticket system is not answering, so tickets cannot be checked.'} this screen looks again every few seconds.</p>
              <Button icon="refresh" onClick={() => void loadBoard()}>look now</Button>
            </div>
          ) : null}
          {busy && !shown ? <div className="staff-door-checking" role="status"><div><span className="spinner" />checking{hurried ? <small>wait: one ticket at a time</small> : null}</div></div> : null}
          {shown && !signedOut ? <Answer key={shown.id} shown={shown} busy={busy} onClose={dismiss} onUndo={askUndo} /> : null}
          {signedOut ? (
            <div className="staff-door-cover" role="alert" data-trouble="signed-out">
              <h2>signed out</h2>
              <p>sign in again to carry on checking tickets.</p>
              <Button variant="white" size="big" onClick={() => window.location.reload()}>sign in again</Button>
            </div>
          ) : null}
        </div>
      </div>

      <Sheet open={!!undoing} onClose={closeUndo} title="undo this scan?" closeLabel="keep it">
        {undoing ? (
          <div className="stack" style={{ gap: 16 }}>
            <p><span className="strong">{undoing.what}</span>{undoing.order_number ? <> · order <span className="mono keep">{undoing.order_number}</span></> : null}</p>
            <p className="muted">the ticket will count as not used, and can be scanned in again. if its order was refunded it is cancelled instead.</p>
            {undo.error ? <Note tone="bad">{undo.error.message}</Note> : null}
            <Button variant="white" size="big" block busy={undo.busy} onClick={() => void undo.run(undoing)}>undo the scan</Button>
            <Button block disabled={undo.busy} onClick={closeUndo}>keep it</Button>
          </div>
        ) : null}
      </Sheet>
    </div>
  )
}
