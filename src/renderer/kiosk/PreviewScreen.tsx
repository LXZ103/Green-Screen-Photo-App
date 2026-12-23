import { useEffect, useState } from 'react'
import { qrMatrix } from '@core/index'
import { assetPixels } from './assets'
import { buildSheet } from '../print/sheet'
import { loadPrintFonts } from '../print/fonts'
import { brandLogo } from '../print/brand'
import { imageDataToDataUrl, type Pixels } from './imaging'
import { Spinner } from './Chrome'
import type { Cfg, Shot } from './types'
import { Icon } from '../theme/Icon'

const ART_MAX = 2400
/** Builds the final print (the same builder the staff console uses) and lets the guest pick copies. */
export default function PreviewScreen({ cfg, shots, sceneId, frameId, copies, maxCopies, shareEnabled = false, reserve, onCopies, onSheet, onPrint, onBack }: {
  shareEnabled?: boolean; reserve?: () => Promise<{ shareId: string; guestUrl: string } | null>
  cfg: Cfg; shots: Shot[]; sceneId?: string; frameId?: string; copies: number; maxCopies: number
  onCopies: (n: number) => void; onSheet: (sheet: string, photo?: string) => void; onPrint: () => void; onBack: () => void
}) {
  const [sheet, setSheet] = useState('')
  const [err, setErr] = useState(false)

  useEffect(() => {
    let dead = false
    setSheet(''); setErr(false)
    ;(async () => {
      try {
        const scene = cfg.scenes.find(s => s.id === sceneId)!, frame = cfg.frames.find(f => f.id === frameId)
        const [bg, foreground, over, template, logo] = await Promise.all([
          assetPixels(scene.file, ART_MAX), scene.foreground ? assetPixels(scene.foreground, ART_MAX).catch(() => undefined) : undefined,
          frame ? assetPixels(frame.file, ART_MAX).catch(() => undefined) : undefined, cfg.layout.template ? assetPixels(cfg.layout.template, ART_MAX).catch(() => undefined) : undefined,
          brandLogo(cfg.settings), loadPrintFonts()
        ])
        // reserve the guest link first so its QR can be printed on the sheet; never block or fail printing over it
        let qr: boolean[][] | undefined
        if (shareEnabled && reserve) {
          try { const r = await reserve(); if (r && cfg.layout.qrCode) qr = qrMatrix(r.guestUrl) } catch { qr = undefined }
        }
        await new Promise(r => setTimeout(r, 30)) // let the spinner show first
        if (dead) return
        const out = buildSheet({
          subjects: shots.map(s => s.keyed!), scene: bg, sceneInfo: scene, foreground, frame: over, layout: cfg.layout, template, logo, qr,
          footerText: cfg.layout.footerText ?? cfg.settings.venueName, autoSize: cfg.settings.autoSize !== false
        })
        const url = imageDataToDataUrl(out.sheet as Pixels, 'image/jpeg', 0.95), photo = out.photo ? imageDataToDataUrl(out.photo as Pixels, 'image/jpeg', 0.93) : undefined
        if (!dead) { setSheet(url); onSheet(url, photo) }
      } catch { if (!dead) setErr(true) }
    })()
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, shots, sceneId, frameId, shareEnabled])

  return (
    <main className="k-screen k-preview">
      <div className={`sheet-stage size-${cfg.layout.size}`}>
        {sheet ? <img src={sheet} alt="your print" className="sheet" /> : err
          ? <p className="soft">we couldn't build your print. please go back and try again.</p>
          : <Spinner label="laying out your print" />}
      </div>
      <div className="preview-panel">
        <h2>that's a keeper!</h2>
        <div className="copies">
          <span className="label">copies</span>
          <div className="stepper">
            <button aria-label="fewer copies" onClick={() => onCopies(copies - 1)} disabled={copies <= 1}>−</button>
            <b>{copies}</b>
            <button aria-label="more copies" onClick={() => onCopies(copies + 1)} disabled={copies >= maxCopies}>+</button>
          </div>
          <span className="note">{maxCopies > 1 ? `up to ${maxCopies} per visit` : 'one print per visit'}</span>
        </div>
        <div className="row">
          <button className="im-btn ghost" onClick={onBack}><Icon name="back" />change scene</button>
          <button className="im-btn big" onClick={onPrint} disabled={!sheet}><Icon name="printer" />print it</button>
        </div>
      </div>
    </main>
  )
}
