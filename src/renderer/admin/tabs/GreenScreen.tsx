// Green screen: the booth's own live picture with the green removed, and the values that decide how. Uses the same camera
// setup as the booth (the chosen webcam, the camera's own live picture, a camera mounted on its side) and the same code that
// cuts people out of a photo.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { chromaKey, detectScreen, keyQuality, matteThresholds } from '@core/index'
import { Confirm, GoLink, NumBox, SaveBar, Seg, Slider, sayError, libImage, useLoad, useSettings, useToast, useUnsaved } from '../ui'
import {
  KEY_MODES, KEY_SLIDERS, STAGE_LIMIT, alongRange, analyzeFrame, applyKeyEdits, cleanStage, cutoutWords, freshId, keyAdvice, keyEdits, orderKey, profileNameProblem, resetKey, rgbToHex,
  sameKey, screenLook, tipsFromStats, usefulRange, type KeySliderId, type ScreenLook
} from '../helpers'
import { fileToDataUrl } from '../imgutil'
import { paint, photoPixels, videoPixels, type Img } from '../preview'
import StageOverlay from './StageOverlay'
import { useCamera } from '../../kiosk/useCamera'
import { NO_GREEN_BORDER, autoStage, chooseKeyer, cropToStage, effectiveKey, greenBorderFraction, keyFrame, stageGapSides, subsample } from '../../keying/autoKey'
import { kioskEngines } from '../../keying/aiBridge'
import { scenesForExhibit } from '../../../shared/exhibits'
import { DEFAULT_KEY, type KeyParams, type KeyProfile } from '../../../shared/types'

/** each slider covers only the travel that changes what the booth does */
const RANGE: Record<KeySliderId, [number, number]> = {
  similarity: usefulRange(0, 1, 0.01, v => matteThresholds({ ...DEFAULT_KEY, similarity: v })), smoothness: usefulRange(0, 1, 0.01, v => matteThresholds({ ...DEFAULT_KEY, smoothness: v })),
  spill: usefulRange(0, 1, 0.01, v => matteThresholds({ ...DEFAULT_KEY, spill: v })), edgeShrink: [0, 4]
}
const MAX_SETUPS = 20
type Ask = null | { kind: 'delete' | 'replace'; setup: KeyProfile }

export default function GreenScreen() {
  const st = useSettings(), s = st.saved
  const camera = useCamera(!!s, { webcam: s?.webcam, preview: s?.preview, turn: s?.turn })
  const scenes = useLoad(() => window.booth.library.scenes())
  const [toast, toastNode] = useToast(), oops = sayError(toast)
  const [edits, setEdits] = useState<Partial<KeyParams>>({})
  const key = useMemo(() => (s ? applyKeyEdits(s.key, edits) : undefined), [s, edits])
  const dirty = Object.keys(edits).length > 0
  useUnsaved(dirty)
  const [view, setView] = useState<'cut' | 'camera'>('cut')
  const [held, setHeld] = useState(false)
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const [full, setFull] = useState<{ img: Img; text: string; fine: boolean; ms: number } | null>(null)
  const [look, setLook] = useState<ScreenLook | null>(null)
  const [found, setFound] = useState<{ color: [number, number, number]; kind: string }>()
  const [picking, setPicking] = useState(false)
  const [backdrop, setBackdrop] = useState('checks')
  const [bgUrl, setBgUrl] = useState<string>()
  const [busy, setBusy] = useState('')
  const [name, setName] = useState('')
  const [ask, setAsk] = useState<Ask>(null)
  const [boxW, setBoxW] = useState(0)
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null)
  const work = useRef<HTMLCanvasElement>(), frame = useRef<Img | null>(null), big = useRef<Img | null>(null)
  const now = useRef({ key, view, full }); now.current = { key, view, full }

  useEffect(() => { const v = video.current; if (!v) return; v.srcObject = camera.stream; if (camera.stream) void v.play().catch(() => undefined) }, [camera.stream, !!key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth)); ro.observe(el); setBoxW(el.clientWidth)
    return () => ro.disconnect()
  }, [!!key]) // eslint-disable-line react-hooks/exhaustive-deps
  const guestScenes = s ? scenesForExhibit(scenes.data ?? [], s.activeExhibitId) : []
  useEffect(() => {
    const sc = guestScenes.find(x => x.id === backdrop)
    let live = true
    setBgUrl(undefined)
    if (sc) libImage(sc.file).then(u => { if (live) setBgUrl(u) }).catch(() => undefined)
    return () => { live = false }
  }, [backdrop, scenes.data]) // eslint-disable-line react-hooks/exhaustive-deps

  /** put the current picture on screen: as the camera sees it, or with the people cut out */
  const draw = useCallback(() => {
    const f = frame.current, { key: k, view: v, full: fu } = now.current
    if (!f || !k) return
    let out: Img = f
    try { if (v === 'cut') out = fu?.img ?? (k.mode === 'ai' ? f : chromaKey(f, effectiveKey(f, k)) as Img) } catch { out = f }
    paint(canvas.current, out)
    setDims(d => (d && d.w === out.width && d.h === out.height ? d : { w: out.width, h: out.height }))
  }, [])
  /** how the screen looks in the current picture, in words */
  const analyse = useCallback(() => {
    const f = frame.current, k = now.current.key
    if (!f || !k) return
    try {
      if (k.mode === 'ai') { setFound(undefined); setLook(screenLook({ mode: 'ai', found: false, gaps: [], fixedPart: false })); return }
      const small = subsample(f, 320), scr = detectScreen(small), eff = effectiveKey(small, k)
      const used = cropToStage(small, eff.stage), flat: KeyParams = { ...eff, stage: undefined }
      const gaps = k.stage ? [] : stageGapSides(k.mode === 'auto' ? eff.stage : autoStage(small, eff))
      const quality = tipsFromStats(analyzeFrame(used.data, used.width, used.height, eff.keyColor, chromaKey(used, flat).data))
      setFound(scr ? { color: scr.color, kind: scr.kind } : undefined)
      setLook(screenLook({ mode: k.mode, found: greenBorderFraction(used, eff) >= NO_GREEN_BORDER, gaps, fixedPart: !!k.stage, quality, advice: keyAdvice(keyQuality(used, flat)).filter(t => !t.startsWith('edges')) }))
    } catch { /* one odd picture: the last words stay */ }
  }, [])
  // live: a new picture a few times a second, and a fresh look at the screen about once a second
  useEffect(() => {
    if (held || !key) return
    let n = 0
    const t = window.setInterval(() => {
      const f = videoPixels(video.current, 640, work.current ??= document.createElement('canvas'))
      if (!f) return
      frame.current = f; draw()
      if (n++ % 7 === 0) analyse()
    }, 150)
    return () => window.clearInterval(t)
  }, [held, !!key, draw, analyse]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { draw(); if (held) analyse() }, [key, view, full, held, draw, analyse])

  if (!s || !key) return <div className="ad-page"><div className="ad-head"><div><h2>green screen</h2><p>{st.error ?? 'reading the settings…'}</p></div></div></div>

  const change = (p: Partial<KeyParams>) => { setFull(null); setEdits(keyEdits(s.key, applyKeyEdits(key, p))) }
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); try { await fn() } catch (e) { oops(e) } finally { setBusy('') } }
  const usePicture = (img: Img) => { big.current = img; frame.current = subsample(img, 640) as Img; setFull(null); setHeld(true); draw(); analyse() }
  const live = () => { big.current = null; setFull(null); setHeld(false) }
  const hold = () => { const b = videoPixels(video.current, 1280, document.createElement('canvas')); if (b) usePicture(b) }
  const takePhoto = () => run(camera.folder ? 'press the shutter on the camera now…' : 'taking a photo…', async () => usePicture(await photoPixels(await window.booth.camera.capture(), 1280, s.turn ?? 0)))
  const tryIt = () => run('cutting out, as on a real photo…', async () => {
    const src = big.current ?? videoPixels(video.current, 1280, document.createElement('canvas')) ?? frame.current
    if (!src) { toast('there is no picture yet', true); return }
    if (!held) usePicture(src)
    const t0 = performance.now(), r = await keyFrame(src, key, kioskEngines())
    const w = cutoutWords(key.mode, r.engineUsed, r.report?.coverage, key.mode === 'auto' ? chooseKeyer('auto', r.report).engine : r.engineUsed)
    setFull({ img: r.image as Img, ...w, ms: performance.now() - t0 }); setView('cut')
  })
  const pickAt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const f = frame.current
    if (!picking || !f) return
    const r = e.currentTarget.getBoundingClientRect()
    const x = Math.floor((e.clientX - r.left) / r.width * f.width), y = Math.floor((e.clientY - r.top) / r.height * f.height)
    let R = 0, G = 0, B = 0, n = 0
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= f.width || yy >= f.height) continue
      const i = (yy * f.width + xx) * 4; R += f.data[i]; G += f.data[i + 1]; B += f.data[i + 2]; n++
    }
    if (!n) return
    change({ keyColor: [Math.round(R / n), Math.round(G / n), Math.round(B / n)] }); setPicking(false); toast('that colour is on this page now. save the changes to keep it.')
  }
  const findPart = () => {
    const f = frame.current
    const part = f && cleanStage(autoStage(f, effectiveKey(f, { ...key, stage: undefined })))
    if (part) { change({ stage: part }); setView('camera'); toast('found. everything outside the white edges is left out.') }
    else toast('the screen already fills this picture, or no screen was found, so nothing is left out.')
  }
  const save = () => run('saving…', async () => { await st.save(f => ({ ...f, key: applyKeyEdits(f.key, edits) })); setEdits({}); toast('the green screen values are saved') })

  // ─── lighting setups ───
  const setups = s.keyProfiles ?? []
  const keepSetup = () => run('', async () => {
    const problem = profileNameProblem(name, setups.map(p => p.name))
    if (problem) { toast(problem, true); return }
    await st.save(f => { const l = f.keyProfiles ?? []; return { ...f, keyProfiles: [...l, { id: freshId(name, l.map(p => p.id), 'lighting'), name: name.trim(), key: orderKey(key) }] } })
    setName(''); toast(`“${name.trim().toLowerCase()}” is kept. staff can switch to it in the booth check.`)
  })
  const loadSetup = (p: KeyProfile) => {
    const e = keyEdits(s.key, p.key)
    setFull(null); setEdits(e)
    toast(Object.keys(e).length ? `“${p.name.toLowerCase()}” is on this page now. save the changes to use it on the booth.` : `the booth already uses “${p.name.toLowerCase()}”.`)
  }
  const confirmSetup = () => run('saving…', async () => {
    if (!ask) return
    const { kind, setup } = ask
    await st.save(f => ({ ...f, keyProfiles: (f.keyProfiles ?? []).flatMap(p => (p.id !== setup.id ? [p] : kind === 'delete' ? [] : [{ ...p, key: orderKey(key) }])) }))
    setAsk(null); toast(kind === 'delete' ? `“${setup.name.toLowerCase()}” is deleted` : `“${setup.name.toLowerCase()}” now holds the values on this page`)
  })

  const hasPicture = !!dims && (held || !!camera.stream)
  const maxH = Math.min(window.innerHeight * 0.56, 520), k = dims ? Math.min(Math.max(0, boxW - 24) / dims.w, maxH / dims.h) : 0
  const surface: React.CSSProperties = view !== 'cut' ? {} : backdrop === 'white' ? { background: '#fff' } : backdrop === 'black' ? { background: '#000' } : bgUrl ? { backgroundImage: `url(${bgUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}
  const caption = !hasPicture ? ''
    : view === 'camera' ? (picking ? 'click on the green screen in the picture.' : key.mode === 'ai' ? 'what the camera sees.' : 'what the camera sees. drag a white edge (or tab to it and use the arrow keys) to leave out what is beside the screen.')
    : full ? `${full.text} this is the full result, as on a real photo. it took ${(full.ms / 1000).toFixed(1)} seconds.`
    : key.mode === 'ai' ? 'with “no green screen” there is no quick look. press “try it on this picture”.'
    : `${held ? 'held picture' : 'live'}: the green removed, the quick way. a real photo gets a second, more careful pass: press “try it on this picture” to see that.`
  const mode = KEY_MODES.find(m => m.id === key.mode) ?? KEY_MODES[0]
  const part = key.stage ?? { left: 0, right: 0, top: 0, bottom: 0 }

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>green screen</h2><p>how people are cut out of the photo. this page uses the booth’s own camera setup; change the camera in <GoLink to="hardware">hardware</GoLink>. nothing here is saved until you press save.</p></div></div>
      <div className="ad-gs">
        <div className="ad-stack">
          <section className="ad-card" aria-label="the picture">
            <div className="ad-row">
              <Seg<'cut' | 'camera'> label="which picture to show" value={view} options={['cut', 'camera'] as const} names={{ cut: 'people cut out', camera: 'what the camera sees' }} onChange={v => { setView(v); setPicking(false) }} />
              <span className="sp" />
              {held ? <button type="button" className="ad-btn ghost sm" onClick={live} disabled={!!busy}>back to the live picture</button> : <button type="button" className="ad-btn ghost sm" onClick={hold} disabled={!!busy || !camera.stream}>hold this picture</button>}
              {camera.takes === 'camera' && <button type="button" className="ad-btn ghost sm" onClick={takePhoto} disabled={!!busy || camera.state !== 'ready'}>take a photo with the camera</button>}
              <button type="button" className="ad-btn sm" onClick={tryIt} disabled={!!busy || !hasPicture}>try it on this picture</button>
            </div>
            <div ref={box} className={`ad-gsview${picking ? ' pick' : ''}`}>
              <div className={`ad-gsframe${view === 'cut' && backdrop === 'checks' ? ' ad-checker' : ''}`} style={{ width: Math.floor((dims?.w ?? 0) * k), height: Math.floor((dims?.h ?? 0) * k), ...surface }}>
                <canvas ref={canvas} onClick={pickAt} role="img" aria-label={view === 'cut' ? 'the picture with the people cut out' : 'the picture as the camera sees it'} />
                {view === 'camera' && !picking && key.mode !== 'ai' && hasPicture && <StageOverlay stage={key.stage} onChange={st2 => change({ stage: st2 })} />}
              </div>
              {!hasPicture && (
                <div className="ad-empty">
                  <p>{camera.message ?? (camera.expectsPicture ? 'waiting for the live picture…' : 'this camera setup has no live picture. take a photo with the camera, or use a photo from this computer.')}</p>
                  {camera.state === 'problem' && <button type="button" className="ad-btn sm" onClick={camera.retry}>try again</button>}
                </div>
              )}
              {busy && busy !== 'saving…' && <span className="ad-cap">{busy}</span>}
            </div>
            <p className="ad-note" role="status" style={full && !full.fine ? { color: 'var(--im-warn)' } : undefined}>{caption}</p>
            <div className="ad-row">
              <label className="ad-row tight ad-note">show the people on
                <select value={backdrop} onChange={e => setBackdrop(e.target.value)} style={{ width: 190 }} aria-label="what to show behind the people">
                  <option value="checks">grey checks</option><option value="white">white</option><option value="black">black</option>
                  {guestScenes.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
              <span className="sp" />
              <span className={`ad-link ad-file${busy ? ' off' : ''}`}>use a photo from this computer…
                <input type="file" accept="image/*" disabled={!!busy} aria-label="use a photo from this computer" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run('reading the photo…', async () => usePicture(await photoPixels(await fileToDataUrl(f), 1280))) }} />
              </span>
            </div>
          </section>
          <section className={`ad-ck lvl-${look?.light ?? 'off'}`} aria-label="how the screen looks" aria-live="polite">
            <div className="ad-ck-main">
              <h3>{look?.title ?? 'looking at the screen…'}</h3>
              <ul className="ad-tips">{(look?.tips ?? ['a picture is needed first.']).map(t => <li key={t}>{t}</li>)}</ul>
            </div>
          </section>
        </div>

        <div className="ad-stack">
          <section className="ad-card" aria-label="how people are cut out">
            <h3>how people are cut out</h3>
            <Seg<KeyParams['mode']> label="how people are cut out" value={key.mode} options={KEY_MODES.map(m => m.id)} names={Object.fromEntries(KEY_MODES.map(m => [m.id, m.label]))} onChange={m => change({ mode: m })} stack />
            <p className="ad-note">{mode.about}</p>
          </section>
          <section className="ad-card" aria-label="fine-tuning">
            <h3>fine-tuning</h3>
            {key.mode === 'ai' && <p className="ad-note">with “no green screen” these are only used if cutting out fails and the booth removes green instead.</p>}
            {KEY_SLIDERS.map(sl => (
              <div key={sl.id} title={sl.about}>
                <Slider label={sl.label} value={key[sl.id]} min={RANGE[sl.id][0]} max={RANGE[sl.id][1]} step={sl.step} onChange={v => change({ [sl.id]: v })} fmt={v => (sl.id === 'edgeShrink' ? (v ? String(v) : 'off') : alongRange(v, RANGE[sl.id]))} />
              </div>
            ))}
            <details className="ad-details">
              <summary>what do these do?</summary>
              <ul className="ad-tips">{KEY_SLIDERS.map(sl => <li key={sl.id}><b>{sl.label}</b>: {sl.about}</li>)}</ul>
            </details>
            <details className="ad-details">
              <summary>the colour of the screen</summary>
              <p className="ad-note">the booth measures the colour of the screen in every photo by itself{found ? `: in this picture it found a ${found.kind} one` : key.mode === 'ai' ? '' : ', but found none in this picture'}. the colour kept here is only used when it finds no screen.</p>
              <div className="ad-row tight">
                <span className="ad-chip"><b style={{ background: rgbToHex(key.keyColor) }} aria-hidden />kept colour</span>
                {found && <span className="ad-chip"><b style={{ background: rgbToHex(found.color) }} aria-hidden />found in this picture</span>}
              </div>
              <div className="ad-row tight">
                <button type="button" className="ad-link" disabled={!found} onClick={() => found && change({ keyColor: found.color })}>keep the colour found in this picture</button>
                <button type="button" className="ad-link" disabled={!hasPicture} aria-pressed={picking} onClick={() => { setView('camera'); setPicking(p => !p) }}>{picking ? 'stop picking' : 'pick it by clicking the picture'}</button>
              </div>
            </details>
            <button type="button" className="ad-link" onClick={() => change({ ...resetKey(), stage: undefined })}>back to the values the booth came with</button>
          </section>
          <section className="ad-card" aria-label="part of the picture to use">
            <header><h3>part of the picture to use</h3>
              <p>{key.mode === 'ai' ? 'not used with “no green screen”.' : key.stage ? 'fixed: the booth always leaves out what is outside this part.' : key.mode === 'auto' ? 'the booth finds it by itself in every photo. fix it here only if the camera always sees the same wall or ceiling beside the screen.' : 'the whole picture is used. if the camera sees past the screen, leave that part out here.'}</p></header>
            <div className="ad-row tight">
              {(['left', 'right', 'top', 'bottom'] as const).map(side => (
                <label key={side} className="ad-field" style={{ width: 74 }}><span>{side} %</span>
                  <NumBox label={`percent left out at the ${side}`} value={Math.round(part[side] * 100)} min={0} max={STAGE_LIMIT * 100} onChange={v => change({ stage: cleanStage({ ...part, [side]: (v || 0) / 100 }) })} />
                </label>
              ))}
            </div>
            <div className="ad-row tight">
              <button type="button" className="ad-btn ghost sm" onClick={findPart} disabled={!hasPicture || key.mode === 'ai'}>find it in this picture</button>
              <button type="button" className="ad-link" onClick={() => setView('camera')} disabled={view === 'camera'}>show the edges</button>
              <button type="button" className="ad-link" onClick={() => change({ stage: undefined })} disabled={!key.stage}>use the whole picture</button>
            </div>
          </section>
          <section className="ad-card" aria-label="lighting setups">
            <header><h3>lighting setups</h3><p>keep the values on this page under a name, for example one for daylight and one for the evening. staff switch between them in the booth check, under “lighting”.</p></header>
            {!!setups.length && (
              <ul className="ad-list">
                {setups.map(p => (
                  <li key={p.id} style={{ flexWrap: 'wrap' }}>
                    <span className="sp ad-keep">{p.name}{sameKey(s.key, p.key) && <> <span className="ad-tag"><i aria-hidden />the booth uses this</span></>}{dirty && sameKey(key, p.key) && <> <span className="ad-tag">on this page</span></>}</span>
                    <button type="button" className="ad-link" onClick={() => loadSetup(p)} disabled={sameKey(key, p.key)}>load</button>
                    <button type="button" className="ad-link" onClick={() => setAsk({ kind: 'replace', setup: p })} disabled={sameKey(key, p.key) || !!busy}>replace…</button>
                    <button type="button" className="ad-link" onClick={() => setAsk({ kind: 'delete', setup: p })} disabled={!!busy}>delete…</button>
                  </li>
                ))}
              </ul>
            )}
            {setups.length < MAX_SETUPS
              ? <div className="ad-row tight" style={{ flexWrap: 'nowrap' }}><input type="text" value={name} maxLength={40} placeholder="a name, like: evening" aria-label="name for a new lighting setup" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') keepSetup() }} /><button type="button" className="ad-btn ghost sm" onClick={keepSetup} disabled={!!busy || !name.trim()}>keep these values</button></div>
              : <p className="ad-note">there are {MAX_SETUPS} setups, which is the most the booth keeps. delete one to add another.</p>}
          </section>
        </div>
      </div>
      <SaveBar show={dirty} saving={busy === 'saving…'} onSave={save} onUndo={() => { setEdits({}); setFull(null) }} />
      <video ref={video} className="ad-offscreen" muted playsInline aria-hidden />
      {ask && <Confirm title={ask.kind === 'delete' ? `delete the lighting setup “${ask.setup.name.toLowerCase()}”?` : `replace “${ask.setup.name.toLowerCase()}” with the values on this page?`} yes={ask.kind === 'delete' ? 'delete' : 'replace'} busy={!!busy} onNo={() => setAsk(null)} onYes={confirmSetup}
        body={ask.kind === 'delete' ? 'this cannot be undone. the values the booth uses right now stay as they are.' : 'its old values are lost and cannot be brought back. the values the booth uses right now stay as they are until you save this page.'} />}
      {toastNode}
    </div>
  )
}
