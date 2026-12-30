import jsQR from 'jsqr'
import { useEffect, useRef, useState, type RefObject } from 'react'

// The camera at the door: the back camera of a phone or tablet, looked at a few times a second for a QR code.
// Where the browser reads codes itself (BarcodeDetector) that is used; everywhere else (Safari on an iPad, Firefox)
// the frame is drawn on a canvas and read with jsQR.

/**
 * off: switched off, or the page is not showing · starting: asking for the camera · on: looking
 * blocked: the browser was told not to let this page use it · missing: no camera · insecure: the address is not https
 * busy: something else has the camera, or it stopped · failed: anything else
 */
export type CameraState = 'off' | 'starting' | 'on' | 'blocked' | 'missing' | 'insecure' | 'busy' | 'failed'

export interface Camera {
  /** put this on the <video> that shows the camera */
  video: RefObject<HTMLVideoElement>
  state: CameraState
  /** what is reading the frames: the browser's own reader, or ours */
  reader: 'browser' | 'jsqr' | null
  torch: { there: boolean; on: boolean; flip: () => void }
  retry: () => void
}

/** five looks a second: plenty for a ticket held still, and easy on the battery */
const LOOK_EVERY = 200
/** frames are made no bigger than this before jsQR reads them */
const LONGEST_SIDE = 800

interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
interface DetectorMaker { new (options?: { formats?: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> }

async function browserReader(): Promise<Detector | null> {
  const Maker = (window as unknown as { BarcodeDetector?: DetectorMaker }).BarcodeDetector
  if (typeof Maker !== 'function') return null
  try {
    const formats = await Maker.getSupportedFormats?.()
    if (formats && !formats.includes('qr_code')) return null
    return new Maker({ formats: ['qr_code'] })
  } catch { return null }
}

function whyNot(error: unknown): CameraState {
  const name = (error as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'blocked'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'missing'
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') return 'busy'
  return 'failed'
}

/**
 * on: the camera is wanted · looking: codes are wanted right now (the camera can stay open while nobody is looking)
 * onCode is told about every code in view, every time it looks (so several times a second): the caller decides what is new.
 */
export function useCamera({ on, looking, onCode }: { on: boolean; looking: boolean; onCode: (text: string) => void }): Camera {
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<MediaStreamTrack | null>(null)
  const [state, setState] = useState<CameraState>('off')
  const [reader, setReader] = useState<Camera['reader']>(null)
  const [torch, setTorch] = useState({ there: false, on: false })
  const [turn, setTurn] = useState(0)
  const [hidden, setHidden] = useState(() => document.visibilityState === 'hidden')
  const tell = useRef(onCode)
  tell.current = onCode
  const wanted = useRef(looking)
  wanted.current = looking

  useEffect(() => {
    const changed = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])

  useEffect(() => {
    setReader(null)
    setTorch({ there: false, on: false })
    // the camera is let go whenever the page is not showing, and opened again when it is back
    if (!on || hidden) { setState('off'); return }
    const el = video.current
    let over = false
    let stream: MediaStream | null = null
    let timer = 0

    const start = async () => {
      setState('starting')
      if (!navigator.mediaDevices?.getUserMedia) { setState(window.isSecureContext === false ? 'insecure' : 'missing'); return }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } })
      } catch (e) {
        if (!over) setState(whyNot(e))
        return
      }
      if (over) { stream.getTracks().forEach(t => t.stop()); return }
      const camera = stream.getVideoTracks()[0]
      if (!camera) { setState('missing'); return }
      track.current = camera
      camera.addEventListener('ended', () => { if (!over) setState('busy') })   // unplugged, or taken by something else
      if (el) { el.srcObject = stream; await el.play().catch(() => {}) }
      if (over) return
      setTorch({ there: !!(camera.getCapabilities?.() as { torch?: boolean } | undefined)?.torch, on: false })
      setState('on')

      let detector = await browserReader()
      if (over) return
      setReader(detector ? 'browser' : 'jsqr')
      const canvas = document.createElement('canvas')
      const pen = canvas.getContext('2d', { willReadFrequently: true })
      let stumbles = 0
      const look = async () => {
        if (over) return
        const began = performance.now()
        if (wanted.current && el && el.readyState >= 2 && el.videoWidth) {
          let found: string[] = []
          if (detector) {
            try { found = (await detector.detect(el)).map(code => code.rawValue).filter(Boolean); stumbles = 0 }
            catch { if (++stumbles >= 2) { detector = null; setReader('jsqr') } }   // the browser's reader is there but not working: read the frames ourselves
          } else if (pen) {
            const shrink = Math.min(1, LONGEST_SIDE / Math.max(el.videoWidth, el.videoHeight))
            const w = Math.round(el.videoWidth * shrink), h = Math.round(el.videoHeight * shrink)
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
            pen.drawImage(el, 0, 0, w, h)
            const text = jsQR(pen.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data
            if (text) found = [text]
          }
          if (!over) for (const text of found) tell.current(text)
        }
        if (!over) timer = window.setTimeout(look, Math.max(60, LOOK_EVERY - (performance.now() - began)))
      }
      void look()
    }
    void start()

    return () => {
      over = true
      window.clearTimeout(timer)
      stream?.getTracks().forEach(t => t.stop())
      if (track.current && stream?.getVideoTracks().includes(track.current)) track.current = null
      if (el && el.srcObject === stream) el.srcObject = null
    }
  }, [on, hidden, turn])

  const flip = () => {
    const camera = track.current
    if (!camera || !torch.there) return
    const next = !torch.on
    camera.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }).then(() => setTorch(t => ({ ...t, on: next })), () => { /* this camera would not */ })
  }

  return { video, state, reader, torch: { ...torch, flip }, retry: () => setTurn(t => t + 1) }
}
