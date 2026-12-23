// Live lineup: camera -> GPU key -> placed in the selected scene exactly as it will print, plus countdown/flash/guides.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import { createKeyPreview, placeSubject, sceneSourceRect, subjectBox, type SubjectBox } from '@core/index'
import type { BackgroundScene, FrameOverlay, KeyParams } from '../../shared/types'
import { assetUrl } from '../kiosk/assets'
import { loadImage } from '../kiosk/imaging'
import { Spinner } from '../kiosk/Chrome'
import type { BoothCamera } from '../kiosk/useCamera'
import { Icon } from '../theme/Icon'
import type { Frame } from './pipeline'
import type { Engine } from './engineClient'
import { DISPLAY_FPS, type createDisplayPublisher } from './displayBus'
import { useBackdropWatch } from '../keying/aiBridge'
import { healthFromQuality, type Health } from './staffLogic'

const LONG_SIDE = 960
/** Canvas for the live picture: the shape of the photo on the print, long side 960. */
export const stageSize = ([w, h]: [number, number]): [number, number] => { const k = LONG_SIDE / Math.max(w, h); return [Math.round(w * k), Math.round(h * k)] }

export interface StageHandle { grab(): Promise<Frame> }

interface Props {
  camera: BoothCamera
  keyParams: KeyParams
  scene?: BackgroundScene
  frame?: FrameOverlay
  /** pixel size of the photo on the print sheet */
  shape: [number, number]
  autoSize: boolean
  guides: boolean
  count: number                  // countdown number on screen (0 = none)
  flashId: number                // increments to fire the flash
  note?: string                  // e.g. 'hold still 2/3'
  /** live view is paused to keep the camera cool */
  resting: boolean
  onWake(): void
  getEngine: () => Promise<Engine>
  publisher: ReturnType<typeof createDisplayPublisher>
  onHealth(h: Health | null): void
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const mix = (a: SubjectBox, b: SubjectBox, t: number): SubjectBox => ({ x0: a.x0 + (b.x0 - a.x0) * t, y0: a.y0 + (b.y0 - a.y0) * t, x1: a.x1 + (b.x1 - a.x1) * t, y1: a.y1 + (b.y1 - a.y1) * t })

const LiveStage = forwardRef<StageHandle, Props>(function LiveStage(p, ref) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const outRef = useRef<HTMLCanvasElement>(null)
  const gl = useMemo(() => {
    const c = document.createElement('canvas')
    // pre-create the context so reads outside the keyer's own frame loop stay valid (getContext returns this one later)
    try { c.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: true, alpha: true, antialias: false }) } catch { /* keyer falls back below */ }
    return c
  }, [])
  const { stream, takes } = p.camera
  const [SW, SH] = stageSize(p.shape)
  const st = useRef({ sw: SW, sh: SH, bg: null as HTMLCanvasElement | null, front: null as HTMLCanvasElement | null, frameImg: null as HTMLImageElement | null, scene: p.scene, key: p.keyParams, health: p.onHealth, autoSize: p.autoSize, keyer: false, hint: '', raw: false })
  // no green backdrop / screen doesn't fill the picture: checked ~2x per second on a tiny frame (not per video frame)
  const live = useBackdropWatch(videoRef, !!stream, p.keyParams)
  Object.assign(st.current, {
    scene: p.scene, sw: SW, sh: SH, health: p.onHealth, autoSize: p.autoSize, hint: live.hint, raw: live.noGreen,
    key: { ...p.keyParams, ...(live.stage ? { stage: live.stage } : {}), ...(live.keyColor ? { keyColor: live.keyColor } : {}) }
  })
  useEffect(() => { if (live.hint) p.onHealth({ level: 'warn', text: live.hint }) }, [live.hint])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!stream) p.onHealth(null) }, [stream])  // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    async grab() {
      if (takes === 'camera') return { url: await window.booth.camera.capture() }
      const v = videoRef.current
      for (let i = 0; i < 40 && !v?.videoWidth; i++) await sleep(50)
      if (!v?.videoWidth) throw new Error('the webcam has no picture yet. try again in a moment.')
      return { bitmap: await createImageBitmap(v) }
    }
  }), [takes])

  // attach the stream + start the GPU keyer (video is drawn raw if WebGL is unavailable)
  useEffect(() => {
    const v = videoRef.current
    if (!v || !stream) return
    v.srcObject = stream
    v.play().catch(() => {})
    let preview: ReturnType<typeof createKeyPreview> | null = null
    try { preview = createKeyPreview(gl, v, () => st.current.key); preview.start(); st.current.keyer = true } catch { st.current.keyer = false }
    return () => { try { preview?.stop() } catch { /* noop */ } v.srcObject = null }
  }, [stream, gl])

  // backdrop and foreground, trimmed and framed like the print (fitted once, not per frame)
  useEffect(() => {
    let dead = false
    st.current.bg = null; st.current.front = null
    if (!p.scene) return
    const sc = p.scene
    const fit = async (file: string) => {
      const img = await loadImage(await assetUrl(file)), c = document.createElement('canvas'); c.width = SW; c.height = SH
      const r = sceneSourceRect(img.naturalWidth, img.naturalHeight, SW, SH, sc.crop, sc.focus)
      c.getContext('2d')!.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, SW, SH)
      return c
    }
    fit(sc.file).then(c => { if (!dead) st.current.bg = c }).catch(() => { /* backdrop stays plain */ })
    if (sc.foreground) fit(sc.foreground).then(c => { if (!dead) st.current.front = c }).catch(() => {})
    return () => { dead = true }
  }, [p.scene, SW, SH])
  useEffect(() => {
    let dead = false
    st.current.frameImg = null
    if (!p.frame) return
    assetUrl(p.frame.file).then(loadImage).then(img => { if (!dead) st.current.frameImg = img }).catch(() => {})
    return () => { dead = true }
  }, [p.frame])

  // draw loop + display feed
  useEffect(() => {
    const out = outRef.current; if (!out) return
    const ctx = out.getContext('2d')!
    const probe = document.createElement('canvas'), pctx = probe.getContext('2d', { willReadFrequently: true })!
    let raf = 0, dead = false, lastPub = 0, pubBusy = false, lastT = 0, lastProbe = 0, lastSeen = 0
    let target: SubjectBox | undefined, box: SubjectBox | undefined
    // where the group stands, five times a second on a thumbnail of the cut-out; the drawn position glides after it
    const look = (t: number, vw: number, vh: number) => {
      lastProbe = t
      const k = 96 / Math.max(vw, vh), w = Math.max(8, Math.round(vw * k)), h = Math.max(8, Math.round(vh * k))
      if (probe.width !== w || probe.height !== h) { probe.width = w; probe.height = h }
      pctx.clearRect(0, 0, w, h); pctx.drawImage(gl, 0, 0, w, h)
      const b = subjectBox(pctx.getImageData(0, 0, w, h))
      if (b) { target = b; lastSeen = t } else if (t - lastSeen > 1200) { target = undefined; box = undefined }
    }
    const loop = (t: number) => {
      if (dead) return
      raf = requestAnimationFrame(loop)
      const s = st.current, v = videoRef.current, W = s.sw, H = s.sh, dt = Math.min(100, t - lastT); lastT = t
      if (out.width !== W || out.height !== H) { out.width = W; out.height = H }
      ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, W, H)
      if (s.bg) ctx.drawImage(s.bg, 0, 0, W, H)
      if (v && v.videoWidth && v.readyState >= 2) {
        const vw = v.videoWidth, vh = v.videoHeight
        if (s.raw) {
          // no green screen: show the camera as it is (cover-fit); an un-keyed rectangle pasted on the scene would look like a failure
          const k = Math.max(W / vw, H / vh)
          ctx.drawImage(v, (W - vw * k) / 2, (H - vh * k) / 2, vw * k, vh * k)
        } else {
          if (s.keyer && s.autoSize && gl.width > 1 && t - lastProbe > 190) { try { look(t, vw, vh) } catch { target = undefined } }
          if (target) box = box ? mix(box, target, 1 - Math.exp(-dt / 240)) : target
          const r = placeSubject(s.scene?.anchor ?? { x: 0.5, y: 1, scale: 0.78 }, vw, vh, W, H, s.autoSize ? box : undefined)
          if (!s.keyer) ctx.drawImage(v, r.left, r.top, r.w, r.h)
          else if (gl.width > 1) ctx.drawImage(gl, r.left, r.top, r.w, r.h)
          if (s.front) ctx.drawImage(s.front, 0, 0, W, H)
        }
      }
      if (s.frameImg) ctx.drawImage(s.frameImg, 0, 0, W, H)
      if (!pubBusy && p.publisher.listening && t - lastPub >= 1000 / DISPLAY_FPS) {
        lastPub = t; pubBusy = true
        createImageBitmap(out).then(b => { p.publisher.send({ type: 'frame', bitmap: b }); b.close() }).catch(() => {}).finally(() => { pubBusy = false })
      }
    }
    raf = requestAnimationFrame(loop)
    return () => { dead = true; cancelAnimationFrame(raf) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, p.publisher])

  // green-screen health, every 2s on a small frame (analysed in the worker)
  useEffect(() => {
    if (!stream) return
    let dead = false, busy = false
    const t = window.setInterval(async () => {
      const v = videoRef.current
      if (dead || busy || !v || !v.videoWidth || v.readyState < 2) return
      busy = true
      try {
        const bmp = await createImageBitmap(v, { resizeWidth: 320, resizeQuality: 'low' })
        const eng = await p.getEngine()
        const q = await eng.call<{ coverage: number; edgeNoise: number; greenFrac: number }>('health', { bitmap: bmp, key: st.current.key }, [bmp])
        if (!dead && !st.current.hint && !st.current.raw) st.current.health(healthFromQuality(q))
      } catch { /* keep the previous reading */ } finally { busy = false }
    }, 2000)
    return () => { dead = true; window.clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream])

  const cam = p.camera
  return (
    <div className="st-stage" data-testid="stage">
      <div className={`st-frame${SW > SH ? ' wide' : ''}`} style={{ aspectRatio: `${SW} / ${SH}` }}>
        <video ref={videoRef} muted playsInline className="st-video" />
        <canvas ref={outRef} width={SW} height={SH} className="st-out" aria-label="live preview: the group in the selected scene" />
        {p.guides && (
          <div className="st-guides" aria-hidden="true">
            <i className="g-safe" /><i className="g-centre" /><i className="g-head"><b>heads here</b></i>
          </div>
        )}
        {p.scene && <div className="st-stage-chip" aria-hidden="true">{stream && <i className="st-rec" />}{p.scene.name}</div>}
        {!stream && (p.resting
          ? <div className="st-nocam"><Icon name="camera" size={34} /><b>the camera is resting</b><p>nobody has used the booth for a while, so its live picture is off to keep it cool.</p><button className="st-btn" onClick={p.onWake}>wake it up</button></div>
          : cam.state === 'problem'
            ? <div className="st-nocam bad" role="alert"><Icon name="camera" size={34} /><b>no picture from the camera</b><p>{cam.message}</p><button className="st-btn" onClick={cam.retry}>try again</button></div>
            : cam.state === 'ready' && !cam.expectsPicture
              ? <div className="st-nocam"><Icon name="camera" size={34} /><b>{cam.label} is ready</b><p>there is no live picture in this setup. line the group up in the camera’s own screen, then press capture.</p></div>
              : <Spinner label={cam.takes === 'camera' && cam.state !== 'ready' ? 'looking for the camera' : 'warming up the camera'} />)}
        {p.count > 0 && <div className="st-count" key={`count-${p.count}`} aria-hidden="true">{p.count}</div>}
        {p.note && <div className="st-note">{p.note}</div>}
        {p.flashId > 0 && <div className="st-flash" key={`flash-${p.flashId}`} />}
      </div>
    </div>
  )
})
export default LiveStage
