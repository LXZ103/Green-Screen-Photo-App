// Staff operator console: line a group up, capture, move on. Processing runs in the background pipeline.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { DEFAULT_PAPER, DEFAULT_SETTINGS, type PrintLayout, type VenueSettings } from '../../shared/types'
import { GENERAL_EXHIBIT, scenesForExhibit } from '../../shared/exhibits'
import { cleanError, printerShort } from '../../shared/friendly'
import { scannerKeys, ticketsSetup } from '../../shared/tickets'
import PinPad from '../kiosk/PinPad'
import Wordmark from '../kiosk/Wordmark'
import { clearAssetCache } from '../kiosk/assets'
import { isWebDemo } from '../keying/aiBridge'
import { photoShape } from '../print/sheet'
import { Icon, type IconName } from '../theme/Icon'
import { useCamera } from '../kiosk/useCamera'
import LiveStage, { type StageHandle } from './LiveStage'
import { HelpOverlay, QueuePanel, SceneStrip, Toggle } from './Panels'
import { CheckPanel } from './CheckPanel'
import { DayPanel } from './DayPanel'
import { DetailPanel } from './Detail'
import { TicketPanel } from './TicketPanel'
import { Pipeline, type Config, type Frame, type Item } from './pipeline'
import { createDisplayPublisher } from './displayBus'
import { useBoothHealth } from './useBoothHealth'
import {
  actionForKey, boothAlerts, BURST_FRAMES, BURST_GAP_MS, filterItems, itemStatus, keyLabel, localDay, normalizeStaff, sceneCategories, stepIndex, viewItems, typesInto, visibleScenes, type Alert, type Health, type QueueView
} from './staffLogic'
import './staff.css'

const pref = {
  get(k: string, fb: boolean) { try { const v = localStorage.getItem(k); return v === null ? fb : v === '1' } catch { return fb } },
  set(k: string, v: boolean) { try { localStorage.setItem(k, v ? '1' : '0') } catch { /* blocked */ } },
  str(k: string) { try { return localStorage.getItem(k) ?? undefined } catch { return undefined } },
  setStr(k: string, v: string | undefined) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k) } catch { /* blocked */ } }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** a camera that shows its own live picture gets hot: after this long without anybody at the booth it may rest */
const REST_AFTER_MS = 10 * 60_000
const FALLBACK_LAYOUT: PrintLayout = { id: 'fallback', name: 'classic', size: '4x6', photosPerSheet: 1, showLogo: true, qrCode: false }

async function loadConfig(): Promise<Config> {
  const b = window.booth
  clearAssetCache() // pictures may have been replaced in admin
  const [settings, scenes, frames, layouts, shareEnabled, exhibits] = await Promise.all([
    b.settings.get().catch(() => DEFAULT_SETTINGS), b.library.scenes().catch(() => []), b.library.frames().catch(() => []),
    b.library.layouts().catch(() => []), b.share.enabled().catch(() => false), b.library.exhibits().catch(() => [GENERAL_EXHIBIT])
  ])
  const layout = layouts.find(l => l.id === settings.defaultLayoutId) ?? layouts[0] ?? FALLBACK_LAYOUT
  return { settings, staff: normalizeStaff(settings.staff), scenes: scenesForExhibit(scenes, settings.activeExhibitId), allScenes: scenes, exhibits, frames: frames.filter(f => f.enabled), layout, shareEnabled }
}

/** one light in the header: what it is, how it is, and a way in */
function StatusLight({ icon, label, value, tone, title, onClick }: { icon: IconName; label: string; value?: string; tone: 'ok' | 'warn' | 'bad' | 'off'; title: string; onClick(): void }) {
  return (
    <button className={`st-light tone-${tone}`} onClick={onClick} title={title} aria-label={`${label}${value ? ` ${value}` : ''}: ${title}`}>
      <Icon name={icon} size={18} /><i aria-hidden="true" /><span className={value ? 'num' : undefined}>{value ?? label}</span>
    </button>
  )
}

type Overlay = 'check' | 'today' | 'help' | 'pin' | 'ticket' | null

/** `onHome`: imagination station's home screen can be gone back to (the control shows while the booth is set to start on it) */
export default function StaffApp({ onAdmin, onHome, onSwitchToKiosk, demoSwitch }: { onAdmin(): void; onHome?(): void; onSwitchToKiosk(): void; demoSwitch?: ReactNode }) {
  const pipe = useMemo(() => new Pipeline(), [])
  const items = useSyncExternalStore(pipe.subscribe, pipe.getItems)
  const publisher = useMemo(() => createDisplayPublisher(), [])
  const [cfg, setCfg] = useState<Config | null>(null)
  const [sceneId, setSceneId] = useState('')
  const [category, setCategory] = useState('all')
  const [frameId, setFrameId] = useState<string | undefined>(() => pref.str('imagine-staff-frame'))
  const [guides, setGuides] = useState(() => pref.get('imagine-staff-guides', false))
  const [burst, setBurst] = useState(() => pref.get('imagine-staff-burst', false))
  const [practice, setPractice] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<QueueView>('all')
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [green, setGreen] = useState<Health | null>(null)
  const [count, setCount] = useState(0)
  const [flashId, setFlashId] = useState(0)
  const [note, setNote] = useState('')
  const [phase, setPhase] = useState<'idle' | 'counting' | 'shooting'>('idle')
  /** the last thing that happened, in words. empty until something does: the line then says what the booth is waiting for */
  const [status, setStatus] = useState('')
  /** something just failed: what (in bold), then why and what to do */
  const [oops, setOops] = useState<{ lead: string; text: string } | null>(null)
  const [dismissed, setDismissed] = useState<string[]>([])
  const [displayOpen, setDisplayOpen] = useState(false)
  const [resting, setResting] = useState(false)
  const [testKey, setTestKey] = useState<string>()
  const [testing, setTesting] = useState(false)
  /** the photo staff put on the guest screen */
  const [shownKey, setShownKey] = useState<string>()
  /** the email on a guest's ticket order, on its way into that photo's email box */
  const [mailTo, setMailTo] = useState<{ key: string; email: string }>()
  /** what a scanner typed while the ticket panel was closed: the panel opens with it */
  const [scanned, setScanned] = useState('')
  const stage = useRef<StageHandle>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const cancel = useRef(false)
  const busy = useRef(false)
  const fresh = useRef('')          // newest capture: its finished photo goes to the guest screen by itself
  const lastTouch = useRef(Date.now())
  const now = useRef({ shownKey, phase, showResult: true, sceneId, frameId, practice })

  // ─── boot ───
  useEffect(() => {
    document.title = 'imagine · staff'
    pipe.onAnnounce = setStatus
    let dead = false
    void loadConfig().then(c => {
      if (dead) return
      pipe.configure(c); setCfg(c)
      setSceneId(c.scenes.find(s => s.id === c.staff.defaultSceneId)?.id ?? c.scenes[0]?.id ?? '')
      void pipe.load()
      // the first start of the day opens the booth check
      if (!isWebDemo() && pref.str('imagine-staff-checked') !== localDay()) setOverlay('check')
    })
    const t = window.setInterval(() => pipe.tick(), 60_000)
    return () => { dead = true; window.clearInterval(t); pipe.dispose(); publisher.close() }
  }, [pipe, publisher])
  useEffect(() => { if (cfg) pipe.configure(cfg) }, [cfg, pipe])

  const staff = cfg?.staff ?? normalizeStaff()
  const settings = cfg?.settings
  const scenes = useMemo(() => cfg?.scenes ?? [], [cfg?.scenes])
  const categories = useMemo(() => sceneCategories(scenes), [scenes])
  const shown = useMemo(() => visibleScenes(scenes, category), [scenes, category])
  const scene = scenes.find(s => s.id === sceneId)
  const frame = cfg?.frames.find(f => f.id === frameId)
  const selected = items.find(i => i.key === selectedKey)
  // imagination station: the ticket button and its key exist only once this booth has a tickets address and a key
  const ticketsOn = ticketsSetup(settings?.tickets) === 'ready'
  const listed = useMemo(() => items.filter(i => i.key !== testKey), [items, testKey])
  const filtered = useMemo(() => viewItems(filterItems(listed, query, staff.ticketPrefix), view), [listed, query, view, staff.ticketPrefix])
  const camera = useCamera(!!cfg && !resting, settings)
  const booth = useBoothHealth(!!cfg)
  const live = !!camera.stream, canShoot = camera.state === 'ready' && (camera.takes === 'camera' || live)
  const shape = useMemo(() => cfg ? photoShape(cfg.layout, scene, { footerText: cfg.layout.footerText ?? cfg.settings.venueName, ticket: 'A000', qr: cfg.shareEnabled }) : [1200, 1800] as [number, number], [cfg, scene])
  Object.assign(now.current, { shownKey, phase, showResult: settings?.showResult !== false, sceneId, frameId, practice })

  // ─── settings writes ───
  const save = useCallback(async (patch: Partial<VenueSettings>) => {
    try {
      const next = await window.booth.settings.set(patch)
      setCfg(c => c ? { ...c, settings: next, staff: normalizeStaff(next.staff) } : c)
    } catch (e) { setOops({ lead: 'that change was not saved.', text: cleanError(e, 'try it again.') }) }
  }, [])
  const saveStaff = useCallback(async (patch: Partial<Config['staff']>) => {
    setCfg(c => c ? { ...c, staff: { ...c.staff, ...patch } } : c)
    await save({ staff: { ...staff, ...patch } })
  }, [staff, save])
  const chooseScene = useCallback((id: string) => { setSceneId(id); void saveStaff({ defaultSceneId: id }) }, [saveStaff])
  // switch the whole booth to another exhibit's backdrops (saved, so the kiosk and a restart follow)
  const chooseExhibit = useCallback(async (id: string) => {
    try {
      await window.booth.settings.set({ activeExhibitId: id === GENERAL_EXHIBIT.id ? undefined : id })
      const c = await loadConfig()
      setCfg(c); setCategory('all')
      setSceneId((c.scenes.find(s => s.id === c.staff.defaultSceneId) ?? c.scenes[0])?.id ?? '')
      setStatus(`now showing the ${c.exhibits?.find(e => e.id === id)?.name ?? id} scenes`)
    } catch { setStatus('could not switch exhibit') }
  }, [])
  const chooseFrame = (id: string | undefined) => { setFrameId(id); pref.setStr('imagine-staff-frame', id) }
  const newRoll = () => void save({ paper: { ...(booth.paper ?? DEFAULT_PAPER), left: (booth.paper ?? DEFAULT_PAPER).capacity } }).then(booth.refresh)

  // ─── guest screen ───
  const mirror = settings?.mirrorDisplay === true, accent = settings?.brand?.accent, refresh = booth.refresh
  useEffect(() => {
    const tell = () => { publisher.send({ type: 'look', mirror, accent }); publisher.send({ type: 'scene', name: scene?.name ?? '' }) }
    publisher.onHello = () => { setDisplayOpen(true); tell(); refresh() } // a second screen may be why it opened: count them again
    tell()
  }, [publisher, scene, mirror, accent, refresh])
  useEffect(() => { if (overlay === 'check') refresh() }, [overlay, refresh]) // the booth check speaks about now: a screen may just have been plugged in
  useEffect(() => { const t = window.setInterval(() => setDisplayOpen(publisher.listening), 1500); return () => window.clearInterval(t) }, [publisher])
  const openDisplay = useCallback(async () => {
    window.open(location.href.split('#')[0] + '#/display', 'imagine-display')
    if (isWebDemo()) { setStatus('guest screen is open. drag it to the second screen and double-click it to fill the screen.'); return }
    const screens = (await window.booth.system.info().catch(() => undefined))?.screens ?? 1
    const said = screens > 1 ? 'the guest screen is open on the second screen.' : 'the guest screen came to the front. press esc or click here to come back.'
    setStatus(said)
    if (screens < 2) window.addEventListener('focus', () => setStatus(s => (s === said ? '' : s)), { once: true }) // they came back
  }, [])
  const showGuests = useCallback((i: Item, url: string, ms?: number) =>
    publisher.send({ type: 'photo', url, ticket: i.practice ? undefined : pipe.label(i), link: i.guestUrl, ms }), [publisher, pipe])
  useEffect(() => {
    pipe.onReady = (i, url) => {
      if (i.key === now.current.shownKey) showGuests(i, url, 0) // it is on the guest screen already: show the change
      else if (i.key === fresh.current) { fresh.current = ''; if (now.current.showResult && now.current.phase === 'idle') showGuests(i, url) }
    }
  }, [pipe, showGuests])
  const hideFromGuests = useCallback(() => { setShownKey(undefined); publisher.send({ type: 'live' }) }, [publisher])
  const toggleShow = useCallback(async (i: Item) => {
    if (now.current.shownKey === i.key) { hideFromGuests(); return }
    const p = await pipe.picture(i.key, 'photo').catch(() => undefined)
    if (p) { setShownKey(i.key); showGuests(i, p.url, 0) }
  }, [pipe, showGuests, hideFromGuests])
  const select = useCallback((key: string | undefined) => {
    setSelectedKey(key); setAdding(false)
    if (now.current.shownKey && now.current.shownKey !== key) hideFromGuests()
  }, [hideFromGuests])
  useEffect(() => { if (selectedKey && !selected) select(undefined) }, [selectedKey, selected, select])

  // ─── capture ───
  const wake = useCallback(() => { lastTouch.current = Date.now(); setResting(false) }, [])
  const capture = useCallback(async () => {
    if (busy.current || !cfg || !scene || !(canShoot || resting)) return
    // the live picture was off: the first press only brings it back, so nobody is photographed before staff can see them
    if (resting) { wake(); setStatus('the camera is awake. press capture when the group is ready.'); return }
    busy.current = true; cancel.current = false; fresh.current = ''
    wake(); select(undefined); setOops(null)
    try {
      publisher.send({ type: 'next', text: '' }); publisher.send({ type: 'live' })
      for (let n = staff.countdownSec; n > 0; n--) {
        setPhase('counting'); setCount(n); publisher.send({ type: 'countdown', n })
        for (let i = 0; i < 10 && !cancel.current; i++) await sleep(100)
        if (cancel.current) { setStatus('capture cancelled'); return }
      }
      setCount(0); publisher.send({ type: 'countdown', n: 0 })
      setPhase('shooting')
      const frames: Frame[] = [], total = burst ? BURST_FRAMES : 1
      for (let i = 0; i < total; i++) {
        if (camera.folder) setNote('take the photo with the camera now')
        else if (total > 1 || camera.takes === 'camera') setNote(total > 1 ? `hold still ${i + 1}/${total}` : 'hold still…')
        if (camera.takes === 'webcam') { setFlashId(f => f + 1); publisher.send({ type: 'flash' }) }
        frames.push(await stage.current!.grab())
        if (camera.takes === 'camera') { setFlashId(f => f + 1); publisher.send({ type: 'flash' }) }
        else if (i < total - 1) await sleep(BURST_GAP_MS)
      }
      fresh.current = pipe.capture(frames, scene.id, frameId, { practice })
      publisher.send({ type: 'next', text: now.current.showResult ? 'got it! here comes your photo' : 'got it! next group, please' })
    } catch (e) {
      const why = cleanError(e, 'the camera did not answer.')
      setOops({ lead: 'no photo was taken.', text: why }); setStatus('no photo was taken')
    } finally { busy.current = false; setPhase('idle'); setNote(''); setCount(0); publisher.send({ type: 'countdown', n: 0 }) }
  }, [cfg, scene, canShoot, resting, camera.takes, camera.folder, staff.countdownSec, burst, frameId, practice, pipe, publisher, select, wake])

  // someone pressed the camera's own button, or a file landed in the photo folder: it joins the list like any other photo
  useEffect(() => {
    if (!cfg) return
    let dead = false
    const off = window.booth.camera.onPhoto(async p => {
      while (busy.current && !dead) await sleep(200)
      if (dead) return
      lastTouch.current = Date.now()
      fresh.current = pipe.capture([{ url: p.dataUrl }], now.current.sceneId, now.current.frameId, { practice: now.current.practice })
    })
    return () => { dead = true; off() }
  }, [!!cfg, pipe]) // eslint-disable-line react-hooks/exhaustive-deps

  const testPhoto = useCallback(async () => {
    if (busy.current || !scene) return
    busy.current = true; setTesting(true)
    try {
      if (testKey) void pipe.erase(testKey)
      setTestKey(pipe.capture([await stage.current!.grab()], scene.id, frameId, { practice: true }))
    } catch (e) { setTestKey(undefined); setOops({ lead: 'the test photo didn’t work.', text: cleanError(e, 'the camera did not answer.') }) } finally { busy.current = false; setTesting(false) }
  }, [scene, frameId, pipe, testKey])
  const closeOverlay = useCallback(() => {
    if (overlay === 'check') {
      pref.setStr('imagine-staff-checked', localDay())
      if (testKey) { void pipe.erase(testKey); setTestKey(undefined) }
    }
    setOverlay(null)
  }, [overlay, testKey, pipe])

  const openTicket = useCallback((code = '') => { setScanned(code); setOverlay('ticket') }, [])

  const togglePractice = useCallback(() => {
    // the strip under the capture button says what practice mode is, so the status line does not say it a second time
    if (practice) { void pipe.endPractice(); setStatus('practice is over. the next photo counts.') } else setStatus('')
    setPractice(!practice); select(undefined)
  }, [practice, pipe, select])

  // ─── the camera may rest when nobody has been here for a while ───
  useEffect(() => {
    const touch = () => { lastTouch.current = Date.now() }
    window.addEventListener('pointerdown', touch, true); window.addEventListener('keydown', touch, true)
    const t = window.setInterval(() => { if (camera.source === 'camera' && Date.now() - lastTouch.current > REST_AFTER_MS && !busy.current) setResting(true) }, 15_000)
    return () => { window.clearInterval(t); window.removeEventListener('pointerdown', touch, true); window.removeEventListener('keydown', touch, true) }
  }, [camera.source])

  // ─── item actions ───
  const printSel = useCallback(() => {
    const it = selected ?? listed[0]; if (!it) return
    if (!selected && it.printed > 0) { setStatus(`${pipe.label(it)} is ${itemStatus(it).key === 'pdf' ? 'saved as pdf' : 'printed'} already. select it to print it again.`); return }
    void pipe.print(it.key)
  }, [selected, listed, pipe])
  const retake = useCallback(() => {
    const it = selected ?? listed[0]; if (!it) return
    select(undefined); pipe.retake(it.key)
  }, [selected, listed, pipe, select])
  const step = useCallback((dir: -1 | 1) => {
    const idx = filtered.findIndex(i => i.key === selectedKey)
    const n = idx < 0 ? (dir === 1 ? 0 : filtered.length - 1) : Math.min(filtered.length - 1, Math.max(0, idx + dir))
    if (filtered[n]) select(filtered[n].key)
  }, [filtered, selectedKey, select])
  const sceneForSelected = useCallback((id: string) => {
    if (!selected) return
    if (adding) pipe.another(selected.key, id); else if (id !== selected.sceneId) void pipe.recompose(selected.key, { sceneId: id })
  }, [selected, adding, pipe])

  // ─── hotkeys ───
  // a handheld scanner types the link on a ticket as if somebody pressed all these keys, so a key goes past `scanner` before it does anything
  const keys = useRef<Parameters<typeof scannerKeys>[0]>({ person() {}, scan() {} })
  const scanner = useMemo(() => scannerKeys({ person: k => keys.current.person(k), scan: t => keys.current.scan(t) }), [])
  useEffect(() => {
    // no photo is taken from a dialog, so its lists keep every key
    const typing = (e: KeyboardEvent) => typesInto(e.target as HTMLElement | null, e.key, overlay ? undefined : staff.captureKey)
    /** what a key does. without `e` it is a letter that `scanner` held back for a moment, and that turned out to be a person's */
    const run = (key: string, e?: KeyboardEvent) => {
      const a = actionForKey(key, staff.captureKey, !!e && typing(e))
      // on a booth that is not linked to tickets the ticket key is no key at all, exactly as before there was one
      if (!a || (a.type === 'ticket' && !ticketsOn)) return
      if (overlay) { // a dialog is open: only its own key and esc do something
        const own = overlay === 'check' ? 'check' : overlay === 'today' ? 'today' : 'help'
        if (a.type === 'escape' || a.type === own) { e?.preventDefault(); closeOverlay() }
        return
      }
      if (a.type === 'capture') { e?.preventDefault(); if (!e?.repeat) void capture(); return }
      if (a.type !== 'escape') e?.preventDefault()
      switch (a.type) {
        case 'escape':
          if (busy.current) cancel.current = true
          else if (e && typing(e)) (e.target as HTMLElement).blur()
          else if (selectedKey) select(undefined)
          break
        case 'help': setOverlay('help'); break
        case 'check': setOverlay('check'); break
        case 'today': setOverlay('today'); break
        case 'ticket': if (!busy.current) openTicket(); break
        case 'print': if (!e?.repeat) printSel(); break
        case 'retake': if (!e?.repeat) retake(); break
        case 'queueStep': step(a.dir); break
        case 'focusSearch': searchRef.current?.focus(); searchRef.current?.select(); break
        case 'scene': { const s = shown[a.index]; if (s) { if (selected) sceneForSelected(s.id); else chooseScene(s.id) } break }
        case 'sceneStep': {
          const cur = selected ? selected.sceneId : sceneId
          const s = shown[stepIndex(shown.length, shown.findIndex(x => x.id === cur), a.dir)]; if (!s) break
          if (selected) void pipe.recompose(selected.key, { sceneId: s.id }); else chooseScene(s.id)
          break
        }
      }
    }
    keys.current = {
      person: key => { if (overlay !== 'pin' && overlay !== 'ticket') run(key) },
      scan: text => {
        if (!ticketsOn) return
        if (busy.current) { setStatus('a ticket was scanned while a photo was being taken. scan it again.'); return }
        if (overlay) closeOverlay()
        openTicket(text)
      }
    }
    const down = (e: KeyboardEvent) => {
      if (overlay === 'pin' || e.ctrlKey || e.metaKey || e.altKey) return
      // the ticket panel: every key belongs to its box (a scanner types the code there), so only esc closes it
      if (overlay === 'ticket') { if (e.key === 'Escape') { e.preventDefault(); closeOverlay() } return }
      // a key that is held down repeats as fast as a scanner types, so its repeats are not asked about
      if (!typing(e) && !e.repeat && scanner.press(e.key, e.timeStamp)) { e.preventDefault(); return }
      run(e.key, e)
    }
    // a space/enter keyup would otherwise "click" whichever button has focus right after a capture
    const up = (e: KeyboardEvent) => { if (e.key === staff.captureKey && !typing(e) && !overlay) e.preventDefault() }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [staff.captureKey, capture, overlay, closeOverlay, selected, selectedKey, select, shown, sceneId, chooseScene, sceneForSelected, printSel, retake, step, pipe, ticketsOn, scanner, openTicket])

  // ─── what needs a hand: one line at a time, the most urgent first ───
  const alerts = useMemo(() => {
    const list: Alert[] = boothAlerts({ camera: { state: resting ? 'ready' : camera.state, message: camera.message, hint: camera.hint }, printer: booth.printer, paper: booth.paper, freeGb: booth.info?.freeGb })
    return list
  }, [camera.state, camera.message, camera.hint, resting, booth.printer, booth.paper, booth.info?.freeGb])
  const open = alerts.filter(a => !dismissed.includes(a.id))
  useEffect(() => { setDismissed(d => { const left = d.filter(id => alerts.some(a => a.id === id)); return left.length === d.length ? d : left }) }, [alerts]) // solved: tell again when it comes back
  const act = (a: Alert) => {
    if (a.action === 'retry-camera') camera.retry()
    else if (a.action === 'new-roll') newRoll()
    else if (a.action === 'prints-folder') void window.booth.system.openFolder('prints').catch(e => setOops({ lead: 'the prints folder did not open.', text: cleanError(e) }))
    else setOverlay('check')
  }

  const toggle = (set: (v: boolean) => void, key: string) => (v: boolean) => { set(v); pref.set(key, v) }
  const nextLabel = practice ? 'practice' : pipe.nextTicketLabel()

  if (!cfg || !settings) return <div className="st-app st-boot" role="status"><Wordmark size={64} /><p>getting the booth ready…</p></div>

  const pr = booth.printer
  const printerTone = !pr ? 'off' : pr.state === 'ready' || pr.state === 'busy' || pr.state === 'unknown' ? 'ok' : pr.state === 'pdf' ? 'warn' : 'bad'
  const printerTitle = !pr ? 'looking for the printer' : printerShort(pr)
  const camTone = resting ? 'off' : camera.state === 'ready' ? (camera.hint ? 'warn' : 'ok') : camera.state === 'problem' ? 'bad' : 'off'
  const oneTap = staff.countdownSec > 0 ? `${staff.countdownSec}s countdown` : 'instant'
  const shoot = canShoot || resting
  // the capture button itself says why it cannot be pressed, so this line only speaks when the booth is ready
  const idle = !scene || !canShoot ? '' : listed.some(i => !i.practice) ? 'ready for the next group' : 'ready for the first group'

  return (
    <div className={`st-app${practice ? ' practising' : ''}`} style={settings.brand?.accent ? ({ '--im-red': settings.brand.accent } as React.CSSProperties) : undefined}>
      <header className="st-bar">
        <div className="st-brand">
          {onHome && settings.suite?.startOn !== 'booth' && <button className="st-bar-btn icon st-home" onClick={onHome} disabled={phase !== 'idle'} aria-label="imagination station home screen" title="home screen: photo booth and tickets"><Icon name="home" /></button>}
          <Wordmark size={28} />
          <span className="st-venue">{settings.venueName}</span>
        </div>
        <div className="st-lights" role="group" aria-label="booth status">
          <StatusLight icon="camera" label="camera" tone={camTone} title={resting ? 'resting' : camera.message ?? camera.hint ?? (camera.state === 'ready' ? `${camera.label} is ready` : `looking for ${camera.label}`)} onClick={() => setOverlay('check')} />
          <StatusLight icon="printer" label="printer" tone={printerTone} title={printerTitle} onClick={() => setOverlay('check')} />
          {booth.paper && <StatusLight icon="frame" label="paper" value={`${booth.paper.left} left`} tone={booth.paper.left <= 0 ? 'bad' : booth.paper.left <= booth.paper.warnAt ? 'warn' : 'ok'} title={`about ${booth.paper.left} prints left on this roll`} onClick={() => setOverlay('check')} />}
          <StatusLight icon="monitor" label="guest screen" tone={displayOpen ? 'ok' : 'off'} title={displayOpen ? 'open. press to bring it to the front' : 'not open. press to open it'} onClick={openDisplay} />
        </div>
        {demoSwitch}
        <div className="st-bar-actions">
          {ticketsOn && <button className="st-bar-btn" onClick={() => openTicket()} disabled={phase !== 'idle'} title="the guest’s ticket: what they prepaid, and their email (k)"><Icon name="ticket" /> <span>ticket</span></button>}
          <button className="st-bar-btn" onClick={() => setOverlay('today')} title="today's numbers (t)"><Icon name="chart" /> <span>today</span></button>
          <button className={`st-bar-btn${practice ? ' on' : ''}`} aria-pressed={practice} onClick={togglePractice} title="practice: nothing is counted, no paper is used"><Icon name="flask" /> <span>practice</span></button>
          <button className="st-bar-btn icon" onClick={() => setOverlay('help')} aria-label="keyboard shortcuts" title="keyboard shortcuts (?)"><Icon name="keyboard" /></button>
          <span className="st-bar-sep" aria-hidden="true" />
          {!demoSwitch && <button className="st-bar-btn" onClick={onSwitchToKiosk} title="let guests run the booth themselves"><Icon name="tablet" /> <span>self-serve</span></button>}
          <button className="st-bar-btn" onClick={() => setOverlay('pin')} title="admin (needs the pin)"><Icon name="lock" /> <span>admin</span></button>
        </div>
      </header>

      {oops ? (
        <div className="st-alert bad" role="alert"><Icon name="warn" /><span><b>{oops.lead}</b> {oops.text}</span><button className="st-round" onClick={() => setOops(null)} aria-label="close this message"><Icon name="close" size={18} /></button></div>
      ) : open[0] && overlay !== 'check' ? (
        <div className={`st-alert ${open[0].tone}`} role="alert"><Icon name="warn" /><span>{open[0].text}</span>
          <button className="st-btn ghost sm" onClick={() => act(open[0])}>{open[0].label}</button>
          {open.length > 1 && <button className="st-link" onClick={() => setOverlay('check')}>{open.length - 1} more</button>}
          <button className="st-round" onClick={() => setDismissed(d => [...d, open[0].id])} aria-label="hide this message"><Icon name="close" size={18} /></button></div>
      ) : null}

      <main className="st-main">
        <QueuePanel items={filtered} all={listed} view={view} onView={setView} selectedKey={selectedKey} onSelect={k => select(k === selectedKey ? undefined : k)}
          query={query} onQuery={setQuery} searchRef={searchRef} ticketOf={i => pipe.label(i)} sceneName={id => pipe.sceneOf(id)?.name} nextLabel={nextLabel}
          onSeen={k => pipe.wantThumb(k)} onPrintAll={ks => void pipe.printAll(ks)} />

        <div className="st-work">
          <div className="st-stage-col">
            <LiveStage ref={stage} camera={camera} keyParams={settings.key} scene={scene} frame={frame} shape={shape} autoSize={settings.autoSize !== false}
              guides={guides} count={count} flashId={flashId} note={note} resting={resting} onWake={wake} getEngine={() => pipe.engineReady()} publisher={publisher} onHealth={setGreen} />
            {practice && <div className="st-practice-bar" role="status"><Icon name="flask" size={18} /><span>practice mode. no numbers, no paper.</span><button onClick={togglePractice}>end practice</button></div>}
          </div>

          <aside className="st-side" aria-label="capture controls">
            <button className={`st-capture${phase !== 'idle' ? ' busy' : ''}`} onClick={() => void capture()} disabled={!shoot || !scene || phase !== 'idle'} aria-keyshortcuts={staff.captureKey === ' ' ? 'Space' : staff.captureKey}>
              <span className="st-cap-main">{phase === 'counting' ? `get ready… ${count}` : phase === 'shooting' ? 'hold still…' : practice ? 'practice' : 'capture'}</span>
              <span className="st-cap-sub">{!scene ? 'add a scene in admin first' : !shoot ? (camera.state === 'starting' ? 'starting the camera…' : 'waiting for the camera') : resting ? <><kbd>{keyLabel(staff.captureKey)}</kbd> wakes the camera</> : phase !== 'idle' ? <><kbd>esc</kbd> stops the countdown</> : <><kbd>{keyLabel(staff.captureKey)}</kbd> {oneTap}{burst ? ' · burst of 3' : ''}</>}</span>
            </button>
            <p className="st-status" role="status" aria-live="polite">{status || idle}</p>
            {pipe.redo && <div className="st-strip"><Icon name="retake" size={18} /><span>taking <b>{pipe.label(pipe.redo)}</b> again</span><button className="st-link" onClick={() => pipe.keepRetaken()}>undo</button></div>}

            {live && <div className={`st-health lvl-${green?.level ?? 'idle'}`} role="status" aria-live="polite">
              <i aria-hidden="true" />
              <span>{green ? green.text : 'checking the green screen…'}</span>
            </div>}

            <section className="st-group" aria-labelledby="st-g-shot">
              <h3 className="im-eyebrow" id="st-g-shot">next shot</h3>
              <div className="st-list">
                <div className="st-li">
                  <Icon name="timer" />
                  <span className="st-li-text">countdown<small>{staff.countdownSec === 0 ? 'instant' : `${staff.countdownSec} seconds`}</small></span>
                  <div className="st-stepper sm" role="group" aria-label="countdown seconds">
                    <button aria-label="shorter countdown" onClick={() => void saveStaff({ countdownSec: Math.max(0, staff.countdownSec - 1) })} disabled={staff.countdownSec <= 0}>−</button>
                    <b>{staff.countdownSec}</b>
                    <button aria-label="longer countdown" onClick={() => void saveStaff({ countdownSec: Math.min(10, staff.countdownSec + 1) })} disabled={staff.countdownSec >= 10}>+</button>
                  </div>
                </div>
                <Toggle icon="burst" label="burst of 3" hint="pick the best one later" on={burst} onChange={toggle(setBurst, 'imagine-staff-burst')} />
                <Toggle icon="guides" label="guides" hint="framing lines on the preview" on={guides} onChange={toggle(setGuides, 'imagine-staff-guides')} />
                <Toggle icon="printer" label="auto-print" hint="print as soon as it is ready" on={staff.autoPrint} onChange={v => void saveStaff({ autoPrint: v })} />
              </div>
            </section>
            {cfg.frames.length > 0 && (
              <section className="st-group" aria-labelledby="st-g-frame">
                <h3 className="im-eyebrow" id="st-g-frame">frame</h3>
                <div className="st-seg" role="group" aria-label="frame for the next capture">
                  <button aria-pressed={!frameId} onClick={() => chooseFrame(undefined)}>none</button>
                  {cfg.frames.map(f => <button key={f.id} aria-pressed={frameId === f.id} onClick={() => chooseFrame(f.id)}>{f.name}</button>)}
                </div>
              </section>
            )}
          </aside>

          {selected && (
            <DetailPanel item={selected} pipe={pipe} cfg={cfg} scenes={shown} categories={categories} category={category} onCategory={setCategory}
              adding={adding} onAdding={setAdding} onScene={sceneForSelected} onSelect={select} onClose={() => select(undefined)} onPrint={printSel} onRetake={retake}
              showing={shownKey === selected.key} onShow={displayOpen ? () => void toggleShow(selected) : undefined}
              mailTo={mailTo?.key === selected.key ? mailTo.email : undefined} onMailToUsed={() => setMailTo(undefined)} />
          )}
        </div>
      </main>

      {!selected && <SceneStrip scenes={shown} categories={categories} category={category} onCategory={setCategory} selectedId={sceneId} onSelect={chooseScene} title="scene for the next group"
        exhibit={cfg.exhibits && cfg.exhibits.length > 1 ? { list: cfg.exhibits, activeId: settings.activeExhibitId || GENERAL_EXHIBIT.id, onChange: id => void chooseExhibit(id) } : undefined} />}

      {overlay === 'check' && <CheckPanel cfg={cfg} camera={camera} health={booth} green={green} displayOpen={displayOpen} test={items.find(i => i.key === testKey)} onTest={() => void testPhoto()} testing={testing}
        save={save} onExhibit={id => void chooseExhibit(id)} onDisplay={openDisplay} onClose={closeOverlay} />}
      {overlay === 'today' && <DayPanel currency={settings.currency} onClose={closeOverlay} onNote={setStatus} />}
      {overlay === 'help' && <HelpOverlay captureKey={staff.captureKey} onClose={closeOverlay} tickets={ticketsOn} />}
      {overlay === 'ticket' && <TicketPanel item={selected} pipe={pipe} shareEnabled={cfg.shareEnabled} scanned={scanned} onClose={closeOverlay}
        onSendTo={email => { if (!selected) return; setMailTo({ key: selected.key, email }); setOverlay(null); setStatus('the email from the ticket is filled in. ask the guest, tick the box, then send.') }} />}
      {overlay === 'pin' && <PinPad onCancel={() => setOverlay(null)} onOk={() => { setOverlay(null); onAdmin() }} />}
    </div>
  )
}
