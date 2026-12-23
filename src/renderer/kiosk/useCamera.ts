// The booth's cameras, for every screen that needs one. Two jobs that may be done by two different cameras:
//   - the live picture on screen (a webcam / hdmi dongle, or the tethered camera's own live view)
//   - the photos themselves (the tethered camera or a photo folder when one is chosen, else the webcam)
// Anything can be unplugged at any time: it says so in plain words and picks up by itself when the plug goes back in.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CameraStatus, VenueSettings } from '../../shared/types'
import { webcamMessage } from '../../shared/friendly'
import { createSyntheticCamera } from './syntheticCamera'

export interface Webcam { deviceId: string; label: string }
export type CameraPrefs = Pick<VenueSettings, 'webcam' | 'preview' | 'turn'>
export interface BoothCamera {
  /** the live picture; null while there is none */
  stream: MediaStream | null
  source: 'webcam' | 'camera' | 'drawn' | null
  /** what takes the photos */
  takes: 'webcam' | 'camera'
  /** what to call it ('canon eos r50') */
  label: string
  /** can a photo be taken right now? */
  state: 'starting' | 'ready' | 'problem'
  /** what is wrong and what to do about it */
  message?: string
  /** photos work, but something could be better */
  hint?: string
  /** true when the photos come from a folder other software saves into */
  folder: boolean
  /** a live picture should appear any moment (false: this setup has none) */
  expectsPicture: boolean
  webcams: Webcam[]
  retry(): void
}

const isWeb = () => !!(window as unknown as { __BOOTH_MOCK__?: boolean }).__BOOTH_MOCK__
export const platformName = (): string => (isWeb() ? 'web' : /Mac/i.test(navigator.platform) ? 'darwin' : /Win/i.test(navigator.platform) ? 'win32' : 'linux')

const BUILT_IN = /facetime|integrated|built[- ]?in|internal|easycamera|truevision|user[- ]facing|front camera|\bir camera|infrared/i
const VIRTUAL = /virtual|obs|snap camera|manycam|ndi|continuity|iphone|ipad/i
/**
 * Which webcam to open. The chosen one by id, else by name (ids can change with the usb port). Nothing chosen yet: something that was
 * plugged in on purpose beats the laptop's own lens, which would film the attendant.
 */
export function pickWebcam(list: Webcam[], want?: Webcam): Webcam | undefined {
  if (want?.deviceId || want?.label) return list.find(d => d.deviceId === want.deviceId) ?? list.find(d => !!want.label && d.label === want.label)
  return list.find(d => d.label && !BUILT_IN.test(d.label) && !VIRTUAL.test(d.label)) ?? list.find(d => !VIRTUAL.test(d.label)) ?? list[0]
}
/** 'Logitech BRIO (046d:085e)' -> 'logitech brio' */
export const webcamName = (label: string): string => label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim().toLowerCase() || 'webcam'

export async function listWebcams(): Promise<Webcam[]> {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').map(d => ({ deviceId: d.deviceId, label: d.label })) } catch { return [] }
}

const stopAll = (s?: MediaStream | null) => s?.getTracks().forEach(t => t.stop())
/** draw onto a canvas turned by 0, 90 or 270 degrees */
function drawTurned(c: HTMLCanvasElement, src: CanvasImageSource, w: number, h: number, turn: number): void {
  const W = turn ? h : w, H = turn ? w : h
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H }
  const x = c.getContext('2d')!
  if (!turn) { x.drawImage(src, 0, 0, w, h); return }
  x.setTransform(1, 0, 0, 1, W / 2, H / 2); x.rotate(turn * Math.PI / 180); x.drawImage(src, -w / 2, -h / 2, w, h); x.setTransform(1, 0, 0, 1, 0, 0)
}

interface Live { stream: MediaStream | null; source: BoothCamera['source']; label: string; problem?: string }
const NOTHING: Live = { stream: null, source: null, label: '' }

export function useCamera(active: boolean, prefs: CameraPrefs = {}): BoothCamera {
  const [main, setMain] = useState<CameraStatus | null>(null)
  const [live, setLive] = useState<Live>(NOTHING)
  const [webcams, setWebcams] = useState<Webcam[]>([])
  const [again, setAgain] = useState(0)
  const turn = prefs.turn ?? 0
  const want = prefs.webcam, wantId = want?.deviceId ?? '', wantLabel = want?.label ?? ''

  useEffect(() => {
    if (!active) return
    let dead = false
    window.booth.camera.status().then(s => { if (!dead) setMain(s) }).catch(() => { if (!dead) setMain({ state: 'ready', kind: 'webcam', live: false }) })
    const off = window.booth.camera.onStatus(s => setMain(s))
    return () => { dead = true; off() }
  }, [active])

  const takes: BoothCamera['takes'] = main?.kind && main.kind !== 'webcam' ? 'camera' : 'webcam'
  const pref = prefs.preview ?? 'auto'
  const picture: 'webcam' | 'camera' | 'none' | 'wait' = !main ? 'wait' : takes === 'webcam' ? 'webcam' : pref !== 'auto' ? pref
    : main.state === 'ready' ? (main.live ? 'camera' : 'webcam')
    : main.kind === 'folder' ? 'webcam' : 'camera' // it is coming back: don't jump to another camera meanwhile

  // ─── webcam ───
  useEffect(() => {
    if (!active || picture !== 'webcam') return
    let dead = false, opening = false, timer = 0
    let close: () => void = () => {}
    // what is on screen right now, so a plug going in or out can be judged without asking react
    let shown: Live = NOTHING
    const show = (l: Live) => { shown = l; setLive(l) }
    const drawn = () => { const c = createSyntheticCamera(); close = () => c.stop(); show({ stream: c.stream, source: 'drawn', label: 'demo camera' }) }
    const fail = (reason: string, label?: string) => {
      close(); close = () => {}
      if (dead) return
      if (isWeb()) { drawn(); return } // the public demo works without a camera; a real booth never shows a drawn person
      show({ ...NOTHING, problem: webcamMessage(reason, { platform: platformName(), label }) })
      window.clearTimeout(timer); timer = window.setTimeout(() => void open(), 3000)
    }
    const open = async () => {
      if (dead || opening) return
      opening = true; window.clearTimeout(timer)
      close(); close = () => {}
      let name: string | undefined
      try {
        let devs = await listWebcams()
        const chosen = wantId || wantLabel ? { deviceId: wantId, label: wantLabel } : undefined
        let pick = pickWebcam(devs, chosen)
        if (chosen && !pick && devs.some(d => d.label)) { fail('missing', webcamName(wantLabel)); return }
        const size = { width: { ideal: 1920 }, height: { ideal: 1080 } }
        const get = (id?: string) => navigator.mediaDevices.getUserMedia({ video: { ...(id ? { deviceId: { exact: id } } : {}), ...size }, audio: false })
        let stream = await get(pick?.deviceId)
        if (dead) { stopAll(stream); return }
        // names are hidden until the first camera has opened: now that they are known, choose again
        devs = await listWebcams(); setWebcams(devs)
        const better = pickWebcam(devs, chosen), got = stream.getVideoTracks()[0]?.getSettings().deviceId
        if (better && got && better.deviceId !== got) { stopAll(stream); stream = await get(better.deviceId); pick = better } else pick = better ?? pick
        name = pick?.label ? webcamName(pick.label) : undefined
        // wait for a real picture, and keep an eye on it: some dongles freeze without telling anyone
        const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream
        const track = stream.getVideoTracks()[0]
        let frames = 0, seen = 0, still = 0, raf = 0, out = stream
        const canvas = turn ? document.createElement('canvas') : null
        const tick = () => { frames++; if (canvas && v.videoWidth) drawTurned(canvas, v, v.videoWidth, v.videoHeight, turn); raf = v.requestVideoFrameCallback(tick) }
        raf = v.requestVideoFrameCallback(tick)
        const watch = window.setInterval(() => {
          if (document.hidden) return
          if (frames !== seen) { seen = frames; still = 0 } else if (++still >= 6) { window.clearInterval(watch); fail('no-picture', name) }
        }, 1000)
        track?.addEventListener('ended', () => { if (!dead) fail('missing', name) })
        close = () => { window.clearInterval(watch); v.cancelVideoFrameCallback(raf); v.srcObject = null; stopAll(stream); if (out !== stream) stopAll(out) }
        if (dead) { close(); return }
        await v.play().catch(() => undefined)
        for (let i = 0; i < 160 && !frames && !dead; i++) await new Promise(r => setTimeout(r, 50))
        if (dead) { close(); return }
        if (!frames) { fail('no-picture', name); return }
        if (canvas) out = canvas.captureStream(30)
        show({ stream: out, source: 'webcam', label: name ?? 'webcam' })
      } catch (e) { fail(e instanceof Error ? e.name : 'unknown', name) } finally { opening = false }
    }
    // a webcam was plugged in or pulled out: refresh the list, and start one if there is no picture
    const changed = async () => {
      const devs = await listWebcams()
      if (dead) return
      setWebcams(devs)
      if (!shown.stream || shown.source === 'drawn' && !isWeb()) void open()
    }
    navigator.mediaDevices?.addEventListener?.('devicechange', changed)
    void open()
    return () => { dead = true; window.clearTimeout(timer); navigator.mediaDevices?.removeEventListener?.('devicechange', changed); close(); setLive(NOTHING) }
  }, [active, picture, wantId, wantLabel, turn, again])

  // ─── the tethered camera's own live view, played through a canvas so everything downstream sees an ordinary video ───
  const ready = main?.state === 'ready'
  useEffect(() => {
    if (!active || picture !== 'camera' || !ready) return
    let dead = false, busy = false
    const canvas = document.createElement('canvas')
    let stream: MediaStream | null = null
    const off = window.booth.camera.onFrame(async jpeg => {
      if (busy || dead) return
      busy = true
      try {
        const bmp = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }))
        if (dead) { bmp.close(); return }
        drawTurned(canvas, bmp, bmp.width, bmp.height, bmp.width > bmp.height ? turn : 0); bmp.close()
        if (!stream) { stream = canvas.captureStream(); setLive({ stream, source: 'camera', label: 'the camera' }) }
      } catch { /* one broken frame */ } finally { busy = false }
    })
    window.booth.camera.startLive().catch(() => false)
    return () => { dead = true; off(); void window.booth.camera.stopLive().catch(() => undefined); stopAll(stream); setLive(NOTHING) }
  }, [active, picture, ready, turn])

  const retryRef = useRef<() => void>(() => {})
  retryRef.current = () => { if (takes === 'camera' && !ready) void window.booth.camera.retry().then(setMain).catch(() => undefined); if (!live.stream) setAgain(n => n + 1) }
  const retry = useCallback(() => retryRef.current(), [])

  return useMemo<BoothCamera>(() => {
    const base = { stream: live.stream, source: live.source, takes, folder: main?.kind === 'folder', webcams, retry, expectsPicture: active && picture !== 'none' && !live.problem }
    if (takes === 'webcam') {
      return { ...base, label: live.label || (wantLabel ? webcamName(wantLabel) : 'webcam'), state: live.stream ? 'ready' : live.problem ? 'problem' : 'starting', message: live.problem }
    }
    const label = main?.kind === 'folder' ? 'photo folder' : main?.label?.toLowerCase() ?? 'camera'
    if (main?.state !== 'ready') return { ...base, label, state: main?.state === 'missing' ? 'problem' : 'starting', message: main?.message }
    const noPicture = live.problem ? `photos work, but there is no live picture. ${live.problem}` : undefined
    return { ...base, label, state: 'ready', hint: main.hint ?? noPicture }
  }, [live, takes, main, webcams, retry, wantLabel, active, picture])
}
