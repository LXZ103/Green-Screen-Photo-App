import { useEffect, useMemo, useState } from 'react'
import { assetUrl } from './assets'
import SceneCanvas from './SceneCanvas'
import { photoShape } from '../print/sheet'
import type { Cfg, Shot } from './types'
import { Icon } from '../theme/Icon'

function Thumb({ file, name }: { file: string; name: string }) {
  const [u, setU] = useState('')
  useEffect(() => { let d = false; assetUrl(file).then(x => { if (!d) setU(x) }).catch(() => {}); return () => { d = true } }, [file])
  return <span className="thumb" style={u ? { backgroundImage: `url(${u})` } : undefined}><em>{name}</em></span>
}

export default function ScenesScreen({ cfg, shots, sceneId, frameId, onPickScene, onPickFrame, onNext, onBack }: {
  cfg: Cfg; shots: Shot[]; sceneId?: string; frameId?: string
  onPickScene: (id: string) => void; onPickFrame: (id?: string) => void; onNext: () => void; onBack: () => void
}) {
  const cats = useMemo(() => ['all', ...Array.from(new Set(cfg.scenes.map(s => s.category)))], [cfg.scenes])
  const [cat, setCat] = useState('all')
  const scene = cfg.scenes.find(s => s.id === sceneId)
  const frame = cfg.frames.find(f => f.id === frameId)
  const list = cfg.scenes.filter(s => cat === 'all' || s.category === cat)
  const n = shots.length
  const shape = useMemo(() => photoShape(cfg.layout, scene, { footerText: cfg.settings.venueName }), [cfg, scene])

  return (
    <main className="k-screen k-scenes">
      <div className="scenes-stage im-card" data-count={n} data-wide={shape[0] > shape[1] || undefined}>
        {shots.map((s, i) => (
          <SceneCanvas key={i} keyed={s.keyed} scene={scene} frameFile={frame?.file} shape={shape} autoSize={cfg.settings.autoSize} className="scenes-canvas" />
        ))}
      </div>
      <div className="scenes-panel">
        <h2>pick your world</h2>
        {cats.length > 2 && (
          <div className="chips" role="tablist">
            {cats.map(c => <button key={c} role="tab" aria-selected={c === cat} className={`chip ${c === cat ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
          </div>
        )}
        <div className="scene-grid">
          {list.map(s => (
            <button key={s.id} className={`scene-btn ${s.id === sceneId ? 'on' : ''}`} onClick={() => onPickScene(s.id)} aria-label={s.name} aria-pressed={s.id === sceneId}>
              <Thumb file={s.thumb ?? s.file} name={s.name} />
              {s.id === sceneId && <i className="scene-check"><Icon name="check" size={18} /></i>}
            </button>
          ))}
        </div>
        {cfg.frames.length > 0 && (
          <div className="frames">
            <span className="label">frame</span>
            <div className="chips">
              <button className={`chip ${!frameId ? 'on' : ''}`} onClick={() => onPickFrame(undefined)}>none</button>
              {cfg.frames.map(f => <button key={f.id} className={`chip ${f.id === frameId ? 'on' : ''}`} onClick={() => onPickFrame(f.id)}>{f.name}</button>)}
            </div>
          </div>
        )}
        <div className="row">
          <button className="im-btn ghost" onClick={onBack}><Icon name="back" />back</button>
          <button className="im-btn big" onClick={onNext} disabled={!sceneId}>see my print<Icon name="next" /></button>
        </div>
      </div>
    </main>
  )
}
