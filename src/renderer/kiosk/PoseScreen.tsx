import { useCallback, useEffect, useRef, useState } from 'react'
import { createKeyPreview } from '@core/index'
import { assetPixels } from './assets'
import { newCanvas, grabFrame, toImageData } from './imaging'
import { Spinner } from './Chrome'
import { isWebDemo, useBackdropWatch, warmUpAi } from '../keying/aiBridge'
import type { BoothCamera } from './useCamera'
import type { Cfg } from './types'
import { Icon } from '../theme/Icon'

interface Props {
  cfg: Cfg
  camera: BoothCamera
  shotIndex: number
  onCapture: (raw: string) => void
  onBack: () => void
  ping: () => void
}

type Phase = 'ready' | 'counting' | 'shooting'

export default function PoseScreen({ cfg, camera, shotIndex, onCapture, onBack, ping }: Props) {
  const { stream } = camera
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [phase, setPhase] = useState<Phase>('ready')
  const [count, setCount] = useState(0)
  const [flash, setFlash] = useState(false)
  const [camErr, setCamErr] = useState('')
  const keyRef = useRef(cfg.settings.key)
  const live = useBackdropWatch(videoRef, !!stream, cfg.settings.key)
  // auto mode: the live preview also trims what the camera sees past the screen
  keyRef.current = { ...cfg.settings.key, ...(live.stage ? { stage: live.stage } : {}), ...(live.keyColor ? { keyColor: live.keyColor } : {}) }
  const raw = live.noGreen   // no green backdrop: show the camera as is (an un-keyed rectangle would look like a broken result)
  useEffect(() => { if (raw) warmUpAi() }, [raw])
  const useVideo = camera.takes === 'webcam'
  const canShoot = camera.state === 'ready' && (!useVideo || !!stream)

  // live keyed preview over the webcam stream (plain video draw if the keyer is unavailable)
  useEffect(() => {
    const v = videoRef.current, c = canvasRef.current
    if (!v || !c || !stream) return
    v.srcObject = stream
    let preview: ReturnType<typeof createKeyPreview> | null = null
    let raf = 0, dead = false
    const startPreview = async () => {
      try {
        await v.play().catch(() => {})
        preview = createKeyPreview(c, v, () => keyRef.current)
        const bg = cfg.scenes[0]
        if (bg) {
          const px = await assetPixels(bg.file, 1200)
          const bc = newCanvas(px.width, px.height); bc.getContext('2d')!.putImageData(toImageData(px), 0, 0)
          if (!dead) preview.setBackground(bc)
        }
        preview.start()
      } catch {
        const ctx = c.getContext('2d')!
        const draw = () => { if (dead) return; c.width = v.videoWidth || 1280; c.height = v.videoHeight || 720; ctx.drawImage(v, 0, 0, c.width, c.height); raf = requestAnimationFrame(draw) }
        draw()
      }
    }
    startPreview()
    return () => { dead = true; cancelAnimationFrame(raf); try { preview?.stop() } catch { /* noop */ } }
  }, [stream, cfg.scenes])

  const shoot = useCallback(async () => {
    setPhase('shooting'); setFlash(true)
    setTimeout(() => setFlash(false), 450)
    try {
      if (useVideo && !videoRef.current?.videoWidth) throw new Error('no picture')
      const raw = useVideo ? grabFrame(videoRef.current!) : await window.booth.camera.capture()
      onCapture(raw)
    } catch {
      setCamErr('the camera needs a hand. please ask a team member.')
      setPhase('ready')
    }
  }, [onCapture, useVideo])

  useEffect(() => {
    if (phase !== 'counting') return
    ping()
    if (count <= 0) { shoot(); return }
    const t = setTimeout(() => setCount(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [phase, count, shoot, ping])

  const start = () => { setCamErr(''); setCount(Math.max(1, cfg.settings.countdownSec)); setPhase('counting') }
  const total = cfg.photos

  return (
    <main className="k-screen k-pose">
      <div className={`pose-frame im-card${raw ? ' raw' : ''}`}>
        <video ref={videoRef} muted playsInline className="pose-video" />
        <canvas ref={canvasRef} className="pose-canvas" />
        {!stream && (camera.state === 'problem' ? <div className="pose-off"><h3>the camera needs a hand</h3><p>please ask a team member.</p></div>
          : canShoot && !camera.expectsPicture ? <div className="pose-off"><h3>look at the camera</h3></div> : <Spinner label="warming up the camera" />)}
        <div className="pose-guide" aria-hidden="true" />
        {phase === 'counting' && count > 0 && <div className="pose-count" key={count}>{count}</div>}
        {flash && <div className="pose-flash" />}
        {total > 1 && <div className="pose-badge">photo {shotIndex + 1} of {total}</div>}
      </div>
      <div className="pose-bar">
        <h2>{phase === 'counting' ? 'hold that pose!' : phase === 'shooting' ? 'got it!' : 'strike a pose'}</h2>
        <p className="pose-hint">
          {camErr || (phase !== 'ready' ? 'look at the camera' : raw && isWebDemo() ? 'no green screen needed in the demo — just pose, we’ll cut you out' : 'step onto the green and strike your best pose')}
        </p>
        {live.hint && phase === 'ready' && !camErr && <p className="pose-warn" role="status">{live.hint}</p>}
        <div className="row">
          <button className="im-btn ghost" onClick={onBack} disabled={phase !== 'ready'}><Icon name="back" />back</button>
          <button className="im-btn big" onClick={start} disabled={phase !== 'ready' || !canShoot}>
            {phase === 'ready' ? <><Icon name="camera" />i'm ready</> : '...'}
          </button>
        </div>
      </div>
    </main>
  )
}
