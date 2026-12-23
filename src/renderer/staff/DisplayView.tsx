// Guest-facing display (#/display): fullscreen copy of the operator's live picture, countdown, flash, the finished photo and "next please".
import { useEffect, useRef, useState } from 'react'
import { createDisplayReceiver, PHOTO_MS, type DisplayMsg } from './displayBus'
import Wordmark from '../kiosk/Wordmark'
import { QrTile } from '../theme/Qr'
import './staff.css'

interface Photo { url: string; ticket?: string; link?: string }

export default function DisplayView() {
  const main = useRef<HTMLCanvasElement>(null)
  const back = useRef<HTMLCanvasElement>(null)
  const [count, setCount] = useState(0)
  const [flash, setFlash] = useState(0)
  const [scene, setScene] = useState('')
  const [next, setNext] = useState('')
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [look, setLook] = useState<{ mirror: boolean; accent?: string }>({ mirror: false })
  const [live, setLive] = useState(false)
  const lastFrame = useRef(0)

  useEffect(() => {
    document.title = 'imagine · guest display'
    let photoTimer = 0, nextTimer = 0
    const say = (text: string, ms = 0) => { window.clearTimeout(nextTimer); setNext(text); if (text && ms) nextTimer = window.setTimeout(() => setNext(''), ms) }
    const hidePhoto = () => { window.clearTimeout(photoTimer); setPhoto(null) }
    const draw = (bmp: ImageBitmap) => {
      for (const c of [main.current, back.current]) {
        if (!c) continue
        if (c.width !== bmp.width || c.height !== bmp.height) { c.width = bmp.width; c.height = bmp.height }
        c.getContext('2d')!.drawImage(bmp, 0, 0)
      }
      bmp.close()
    }
    const rx = createDisplayReceiver((m: DisplayMsg) => {
      switch (m.type) {
        case 'frame': lastFrame.current = Date.now(); setLive(true); draw(m.bitmap); break
        case 'countdown': setCount(m.n); if (m.n > 0) { hidePhoto(); say('') } break
        case 'flash': hidePhoto(); setFlash(f => f + 1); break
        case 'scene': setScene(m.name); break
        case 'next': say(m.text, 12_000); break
        case 'live': hidePhoto(); break
        case 'look': setLook({ mirror: m.mirror, accent: m.accent }); break
        case 'photo':
          say(''); window.clearTimeout(photoTimer); setPhoto({ url: m.url, ticket: m.ticket, link: m.link })
          if (m.ms !== 0) photoTimer = window.setTimeout(() => { setPhoto(null); say('next group, please', 4000) }, m.ms ?? PHOTO_MS)
          break
      }
    })
    const t = window.setInterval(() => { if (Date.now() - lastFrame.current > 3000) setLive(false) }, 1000)
    return () => { rx.close(); window.clearInterval(t); window.clearTimeout(photoTimer); window.clearTimeout(nextTimer) }
  }, [])

  const goFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}) }

  return (
    <div className={`gd${look.mirror ? ' mirror' : ''}`} onDoubleClick={goFull} style={look.accent ? ({ '--im-red': look.accent } as React.CSSProperties) : undefined}>
      <canvas ref={back} className="gd-back" aria-hidden="true" />
      <canvas ref={main} className="gd-main" aria-label="live preview of you in the scene" />
      {!live && !photo && (
        <div className="gd-wait" role="status">
          <Wordmark size={96} />
          <p>step onto the green</p>
          <small><span className="gd-pulse" aria-hidden="true" />waiting for the attendant · double-click for fullscreen</small>
        </div>
      )}
      {live && !photo && scene && <div className="gd-scene"><i aria-hidden="true" />{scene}</div>}
      {photo && (
        <div className="gd-photo" key={photo.url.length + photo.url.slice(-40)} role="status">
          <img src={photo.url} alt="your finished photo" />
          {(photo.ticket || photo.link) && (
            <div className="gd-photo-side">
              {photo.ticket && <div className="gd-ticket"><span>your number</span><b>{photo.ticket}</b></div>}
              {photo.link && <div className="gd-link"><QrTile text={photo.link} className="gd-qr" /><span>scan to get your photo</span></div>}
            </div>
          )}
        </div>
      )}
      {count > 0 && <div className="gd-count" key={`count-${count}`} aria-live="assertive">{count}</div>}
      {next && <div className="gd-next" role="status">{next}</div>}
      {flash > 0 && <div className="gd-flash" key={`flash-${flash}`} />}
    </div>
  )
}
