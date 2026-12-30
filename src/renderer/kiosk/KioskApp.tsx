import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { keyFrame } from '../keying/autoKey'
import { kioskEngines } from '../keying/aiBridge'
import { DEFAULT_SETTINGS } from '../../shared/types'
import { flowReducer, initialFlow } from './flow'
import { Header } from './Chrome'
import IdleScreen from './IdleScreen'
import WelcomeScreen from './WelcomeScreen'
import PoseScreen from './PoseScreen'
import ReviewScreen from './ReviewScreen'
import ScenesScreen from './ScenesScreen'
import PreviewScreen from './PreviewScreen'
import ShareScreen, { type Reservation } from './ShareScreen'
import { PrintingScreen, ThanksScreen, type PrintStage } from './PrintScreens'
import { useCamera } from './useCamera'
import { dataUrlToImageData, toImageData, type Pixels } from './imaging'
import type { Cfg, Shot } from './types'
import { scenesForExhibit } from '../../shared/exhibits'
import { cleanError } from '../../shared/friendly'
import { planSheet } from '@core/index'
import { sheetFlags } from '../print/sheet'
import { clearAssetCache } from './assets'
import './kiosk.css'

const THANKS_SECONDS = 8
const WARN_SECONDS = 10

async function loadCfg(): Promise<Cfg> {
  const b = window.booth
  clearAssetCache()
  const [settings, scenes, frames, layouts] = await Promise.all([
    b.settings.get().catch(() => DEFAULT_SETTINGS), b.library.scenes().catch(() => []), b.library.frames().catch(() => []), b.library.layouts().catch(() => [])
  ])
  const layout = layouts.find(l => l.id === settings.defaultLayoutId) ?? layouts[0]
    ?? { id: 'fallback', name: 'classic', size: '4x6' as const, photosPerSheet: 1 as const, showLogo: true, qrCode: false }
  return {
    settings, layout,
    scenes: scenesForExhibit(scenes, settings.activeExhibitId), // guests only ever see the active exhibit
    frames: frames.filter(f => f.enabled),
    photos: Math.min(4, Math.max(1, planSheet(layout, sheetFlags(layout, undefined, {})).panels[0].photos.length))
  }
}

/**
 * Prints and waits until the printer has really taken the job, so a guest is never sent to an empty tray.
 * `onStage` hears what the print queue itself reports, which is what the guest's screen shows. Answers whether paper came out:
 * a booth with no printer set up saves a pdf instead.
 */
async function printAndWait(id: string, copies: number, onStage: (s: PrintStage) => void): Promise<{ paper: boolean }> {
  const b = window.booth
  let finish!: (r: { paper: boolean } | Error) => void
  const over = new Promise<{ paper: boolean }>((ok, no) => { finish = r => (r instanceof Error ? no(r) : ok(r)) })
  const off = b.printer.onStatus(e => {
    if (e.sessionId !== id) return
    if (e.status === 'done') finish({ paper: !e.virtual })
    else if (e.status === 'failed' || e.status === 'cancelled') finish(new Error(cleanError(e.error, 'the printer did not take this one.')))
    else onStage(e.status)
  })
  const t = setTimeout(() => finish(new Error('the printer is taking very long.')), 180_000)
  try { over.catch(() => undefined); await b.printer.print(id, copies); return await over } finally { clearTimeout(t); off() }
}

async function loadShareEnabled(): Promise<boolean> {
  try { return !!(await window.booth.share?.enabled()) } catch { return false }
}

export default function KioskApp() {
  const [flow, dispatch] = useReducer(flowReducer, undefined, () => initialFlow())
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [shots, setShots] = useState<Shot[]>([])
  const [warn, setWarn] = useState<number | null>(null)
  /** where the print really is, as the print queue reports it; and whether paper came out at the end */
  const [printStage, setPrintStage] = useState<PrintStage>('sending')
  const [paper, setPaper] = useState(true)
  const sessionId = useRef<Promise<string> | null>(null)
  const sheet = useRef<{ url: string; photo?: string }>({ url: '' })
  const reservation = useRef<Promise<Reservation | null> | null>(null)
  const epoch = useRef(flow.epoch); epoch.current = flow.epoch
  const last = useRef(Date.now())
  const ping = useCallback(() => { last.current = Date.now() }, [])

  // config (re)loads on boot and each time we return to idle, so admin changes show up for the next guest
  useEffect(() => {
    if (flow.screen !== 'idle' && cfg) return
    let dead = false
    Promise.all([loadCfg(), loadShareEnabled()]).then(([c, shareEnabled]) => {
      if (dead) return
      setCfg(c)
      dispatch({ type: 'configure', shotsNeeded: c.photos, maxCopies: c.settings.maxPrintsPerSession, shareEnabled })
    })
    return () => { dead = true }
  }, [flow.screen === 'idle', flow.epoch]) // eslint-disable-line react-hooks/exhaustive-deps

  // a new epoch = a dead session: wipe every in-memory image
  useEffect(() => { setShots([]); sessionId.current = null; sheet.current = { url: '' }; reservation.current = null; setWarn(null); setPrintStage('sending'); setPaper(true); ping() }, [flow.epoch, ping])

  // guest scenes default
  useEffect(() => {
    if (flow.screen === 'scenes' && !flow.sceneId && cfg?.scenes[0]) dispatch({ type: 'pickScene', id: cfg.scenes[0].id })
  }, [flow.screen, flow.sceneId, cfg])

  // global idle timeout
  useEffect(() => {
    const touch = () => { last.current = Date.now() }
    window.addEventListener('pointerdown', touch, true); window.addEventListener('keydown', touch, true)
    const t = setInterval(() => {
      if (flow.screen === 'idle') { setWarn(null); return }
      const limit = (cfg?.settings.idleTimeoutSec ?? 60) * 1000
      const left = limit - (Date.now() - last.current)
      if (left <= 0) dispatch({ type: 'timeout' })
      else setWarn(left <= WARN_SECONDS * 1000 && flow.screen !== 'printing' && flow.screen !== 'thanks' && flow.screen !== 'share' ? Math.ceil(left / 1000) : null)
    }, 500)
    return () => { clearInterval(t); window.removeEventListener('pointerdown', touch, true); window.removeEventListener('keydown', touch, true) }
  }, [flow.screen, cfg?.settings.idleTimeoutSec])

  // thanks -> idle
  useEffect(() => {
    if (flow.screen !== 'thanks') return
    const t = setTimeout(() => dispatch({ type: 'reset' }), THANKS_SECONDS * 1000)
    return () => clearTimeout(t)
  }, [flow.screen])

  const camera = useCamera(!!cfg && ['welcome', 'pose', 'review'].includes(flow.screen), cfg?.settings)

  const keyShot = useCallback(async (index: number, raw: string, ep: number) => {
    try {
      const px = await dataUrlToImageData(raw, 1600)
      // never throws: ai problems fall back to the green key and say why in `reason`
      const r = await keyFrame(px, cfg!.settings.key, kioskEngines())
      const keyed = toImageData(r.image as unknown as Pixels)
      if (ep === epoch.current) setShots(s => s.map((x, i) => i === index ? { ...x, keyed, engine: r.engineUsed, note: r.reason } : x))
    } catch {
      if (ep === epoch.current) setShots(s => s.map((x, i) => i === index ? { ...x, failed: true } : x))
    }
  }, [cfg])

  const onConsent = () => dispatch({ type: 'consent' })

  const onCapture = useCallback((raw: string) => {
    const ep = epoch.current, index = shots.length
    setShots(s => [...s, { raw }])
    dispatch({ type: 'captured' })
    keyShot(index, raw, ep)
    // a group begins with its first photo: a guest who leaves before that is neither counted nor listed
    const idp = sessionId.current ?? (sessionId.current = window.booth.session.start().then(s => s.id))
    idp.then(id => window.booth.session.saveShot(id, raw)).catch(() => {})
  }, [shots.length, keyShot])

  const onRetake = () => { setShots(s => s.slice(0, -1)); dispatch({ type: 'retake' }) }

  // one guest link per session, reserved before the print sheet is built (so its QR can be printed). null => no share, never throws.
  const reserve = useCallback((): Promise<Reservation | null> => {
    if (!reservation.current) {
      const idp = sessionId.current ?? (sessionId.current = window.booth.session.start().then(s => s.id))
      reservation.current = idp.then(id => window.booth.share.reserve(id)).then(r => r ?? null).catch(() => null)
    }
    return reservation.current
  }, [])

  const doPrint = useCallback(async () => {
    dispatch({ type: 'print' })
    setPrintStage('sending')
    const ep = epoch.current
    try {
      const id = await (sessionId.current ?? (sessionId.current = window.booth.session.start().then(s => s.id)))
      if (flow.shareEnabled) await reserve() // the upload starts when the composite is saved: the link must exist first
      await window.booth.session.update(id, { sceneId: flow.sceneId, frameId: flow.frameId ?? '' }).catch(() => undefined) // for the day report
      await window.booth.session.saveComposite(id, sheet.current.url, sheet.current.photo)
      const done = await printAndWait(id, flow.copies, st => { if (ep === epoch.current) setPrintStage(st) })
      if (ep === epoch.current) { setPaper(done.paper); dispatch({ type: 'printOk' }) }
    } catch (e) {
      if (ep === epoch.current) dispatch({ type: 'printFail', error: cleanError(e, 'the printer did not take this one.') })
    }
  }, [flow.copies, flow.shareEnabled, flow.sceneId, flow.frameId, reserve])

  const accent = cfg?.settings.brand.accent
  const style = accent ? ({ '--im-red': accent } as React.CSSProperties) : undefined
  const s = flow.screen
  const showHeader = s !== 'idle'

  return (
    <div className="kiosk" style={style} data-screen={s}>
      {showHeader && <Header screen={s} onStartOver={() => dispatch({ type: 'reset' })} />}
      {s === 'idle' && <IdleScreen cfg={cfg} onTouch={() => dispatch({ type: 'touch' })} />}
      {s === 'welcome' && <WelcomeScreen cfg={cfg} shareEnabled={flow.shareEnabled} onConsent={onConsent} onBack={() => dispatch({ type: 'back' })} />}
      {s === 'pose' && cfg && (
        <PoseScreen key={flow.shots} cfg={cfg} camera={camera} shotIndex={flow.shots} onCapture={onCapture}
          onBack={() => dispatch({ type: 'back' })} ping={ping} />
      )}
      {s === 'review' && cfg && (
        <ReviewScreen cfg={cfg} shot={shots[flow.reviewIndex]} index={flow.reviewIndex} onRetake={onRetake}
          onContinue={() => dispatch({ type: 'continue' })} />
      )}
      {s === 'scenes' && cfg && (
        <ScenesScreen cfg={cfg} shots={shots} sceneId={flow.sceneId} frameId={flow.frameId}
          onPickScene={id => dispatch({ type: 'pickScene', id })} onPickFrame={id => dispatch({ type: 'pickFrame', id })}
          onNext={() => dispatch({ type: 'toPreview' })} onBack={() => dispatch({ type: 'back' })} />
      )}
      {s === 'preview' && cfg && (
        <PreviewScreen cfg={cfg} shots={shots} sceneId={flow.sceneId} frameId={flow.frameId} copies={flow.copies} maxCopies={flow.maxCopies}
          shareEnabled={flow.shareEnabled} reserve={reserve}
          onCopies={n => dispatch({ type: 'setCopies', copies: n })} onSheet={(url, photo) => { sheet.current = { url, photo } }}
          onPrint={doPrint} onBack={() => dispatch({ type: 'back' })} />
      )}
      {s === 'printing' && <PrintingScreen error={flow.printError} copies={flow.copies} stage={printStage} onRetry={doPrint} onBack={() => dispatch({ type: 'back' })} />}
      {s === 'share' && cfg && <ShareScreen cfg={cfg} reservation={reserve()} onDone={() => dispatch({ type: 'done' })} />}
      {s === 'thanks' && <ThanksScreen venue={cfg?.settings.venueName} seconds={THANKS_SECONDS} paper={paper} onDone={() => dispatch({ type: 'reset' })} />}
      {warn !== null && (
        <div className="k-warn" onPointerDown={ping}>
          <div><h3>still there?</h3><p>tap anywhere to keep going ({warn})</p></div>
        </div>
      )}
    </div>
  )
}
