import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Chip, Confirm, Field, LibImg, Seg, Slider, Toggle, invalidateLibImage, libImage, useLoad, useToast } from '../ui'
import { download, fileToDataUrl, loadImg, toRGBA } from '../imgutil'
import { detectTrim, sceneSourceRect } from '@core/index'
import type { BackgroundScene, Exhibit, FrameOverlay, SceneCrop } from '../../../shared/types'
import {
  GENERAL_EXHIBIT, IMAGE_EXT, MANIFEST_FILE, exhibitOf, manifestFor, parseManifest, sceneForImage, scenesForExhibit, slugify, type ExhibitManifest
} from '../../../shared/exhibits'

/** Person silhouette in unit space: feet at (0,0), total height 1. */
export function Silhouette({ x, y, scale, W = 100, H = 150, fill = '#fff' }: { x: number; y: number; scale: number; W?: number; H?: number; fill?: string }) {
  return (
    <g transform={`translate(${x * W} ${y * H}) scale(${scale * H})`} fill={fill} opacity=".6">
      <circle cx="0" cy="-0.91" r="0.09" />
      <rect x="-0.17" y="-0.78" width="0.34" height="0.42" rx="0.1" />
      <rect x="-0.12" y="-0.42" width="0.24" height="0.42" rx="0.04" />
    </g>
  )
}

/** The backdrop exactly as it will be framed in the photo (trim + shape + focus), with a draggable guest silhouette. */
export function AnchorPreview({ scene, onChange, frameFile }: { scene: BackgroundScene; onChange?(a: BackgroundScene['anchor']): void; frameFile?: string }) {
  const { file, anchor } = scene
  const [img, setImg] = useState<{ src: string; w: number; h: number }>()
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef(false)
  const land = scene.orientation === 'landscape'
  const [W, H] = land ? [150, 100] : [100, 150]
  useEffect(() => { let l = true; libImage(file).then(async s => { const i = await loadImg(s); if (l) setImg({ src: s, w: i.naturalWidth, h: i.naturalHeight }) }).catch(() => {}); return () => { l = false } }, [file])
  const bg = useMemo(() => {
    if (!img) return undefined
    const r = sceneSourceRect(img.w, img.h, W, H, scene.crop, scene.focus)
    const pos = (o: number, v: number, full: number) => (full - v > 0.5 ? (o / (full - v)) * 100 : 50)
    return { backgroundImage: `url(${img.src})`, backgroundSize: `${(img.w / r.w) * 100}% ${(img.h / r.h) * 100}%`, backgroundPosition: `${pos(r.x, r.w, img.w)}% ${pos(r.y, r.h, img.h)}%` }
  }, [img, W, H, scene.crop, scene.focus])
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !onChange || !box.current) return
    const r = box.current.getBoundingClientRect()
    onChange({ ...anchor, x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0.2, (e.clientY - r.top) / r.height)) })
  }
  const key = (e: React.KeyboardEvent) => {
    if (!onChange) return
    const d = e.shiftKey ? 0.05 : 0.01
    const m: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
    const v = m[e.key]; if (!v) return
    e.preventDefault(); onChange({ ...anchor, x: Math.min(1, Math.max(0, anchor.x + v[0])), y: Math.min(1, Math.max(0.2, anchor.y + v[1])) })
  }
  return (
    <div ref={box} className="ad-view" tabIndex={onChange ? 0 : undefined} role={onChange ? 'slider' : 'img'} aria-label={`subject anchor x ${anchor.x.toFixed(2)} y ${anchor.y.toFixed(2)}. drag or use arrow keys`}
      style={{ aspectRatio: `${W}/${H}`, width: '100%', cursor: onChange ? 'grab' : 'default', touchAction: 'none', backgroundRepeat: 'no-repeat', ...bg }}
      onPointerDown={e => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); move(e) }} onPointerMove={move} onPointerUp={() => { drag.current = false }} onKeyDown={key}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        <Silhouette {...anchor} W={W} H={H} fill="#fff" />
        <circle cx={anchor.x * W} cy={anchor.y * H} r="2.2" fill="#e0153b" stroke="#fff" strokeWidth=".6" />
      </svg>
      {frameFile && <LibImg file={frameFile} className="" alt="" />}
    </div>
  )
}

const slug = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
const pct = (v: number) => Math.round(v * 100) + '%'

/** Trim detection in the browser (same code the booth runs on dropped-in folders). */
async function trimOf(url: string): Promise<{ w: number; h: number; crop: SceneCrop | null }> {
  const img = await loadImg(url)
  return { w: img.naturalWidth, h: img.naturalHeight, crop: detectTrim(toRGBA(img, 1400)) }
}

/** Import a folder of images (+ optional exhibit.json) chosen with the folder picker as a new exhibit. */
async function importFolder(files: File[], existing: Exhibit[], progress: (t: string) => void): Promise<{ exhibit: Exhibit; count: number }> {
  const top = (f: File) => (f.webkitRelativePath || f.name).split('/')
  const folder = top(files[0]).length > 1 ? top(files[0])[0] : 'new exhibit'
  let manifest: ExhibitManifest = parseManifest(undefined)
  const mf = files.find(f => f.name === MANIFEST_FILE)
  if (mf) { try { manifest = parseManifest(JSON.parse(await mf.text())) } catch { /* bad json: defaults */ } }
  const images = files.filter(f => IMAGE_EXT.test(f.name) && !f.name.startsWith('.') && !top(f).some(p => p.startsWith('.'))).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  if (!images.length) throw new Error('no jpg/png/webp images in that folder')
  const base = slugify(manifest.name ?? folder)
  let id = base, n = 2
  while (id === GENERAL_EXHIBIT.id || existing.some(e => e.id === id)) id = `${base}-${n++}`
  const exhibit: Exhibit = { id, name: manifest.name ?? folder, ...(manifest.location ? { location: manifest.location } : {}) }
  await window.booth.library.saveExhibit(exhibit)
  const used = new Set<string>()
  for (const [i, f] of images.entries()) {
    progress(`importing ${i + 1} of ${images.length}…`)
    const url = await fileToDataUrl(f)
    const entry = manifest.scenes[f.name]
    const t = await trimOf(url)
    let sid = `${id}-${slugify(f.name.replace(IMAGE_EXT, ''))}`, k = 2
    while (used.has(sid)) sid = `${id}-${slugify(f.name.replace(IMAGE_EXT, ''))}-${k++}`
    used.add(sid)
    const scene = sceneForImage({ id: sid, exhibitId: id, fileName: f.name, file: `backgrounds/${sid}.jpg`, width: t.w, height: t.h, detectedCrop: entry?.crop ? null : t.crop, entry })
    await window.booth.library.saveScene(scene, url)
  }
  return { exhibit, count: images.length }
}

export default function Scenes() {
  const scenes = useLoad(() => window.booth.library.scenes())
  const frames = useLoad(() => window.booth.library.frames())
  const exhibits = useLoad(() => window.booth.library.exhibits())
  const settings = useLoad(() => window.booth.settings.get())
  const [exId, setExId] = useState<string>()
  const [sel, setSel] = useState<string>()
  const [draft, setDraft] = useState<BackgroundScene>()
  const [confirm, setConfirm] = useState<'scene' | 'exhibit' | null>(null)
  const [exEdit, setExEdit] = useState<Exhibit | null>(null)
  const [busy, setBusy] = useState('')
  const [toast, toastNode] = useToast()

  const activeId = settings.data?.activeExhibitId || GENERAL_EXHIBIT.id
  const exList = exhibits.data ?? [GENERAL_EXHIBIT]
  const shownEx = exList.find(e => e.id === exId) ?? exList.find(e => e.id === activeId) ?? exList[0]
  const mine = (scenes.data ?? []).filter(s => exhibitOf(s) === shownEx.id)
  const guestsSee = scenesForExhibit(scenes.data ?? [], activeId)

  useEffect(() => { const s = scenes.data?.find(x => x.id === sel); setDraft(s ? structuredClone(s) : undefined) }, [sel, scenes.data])
  useEffect(() => { if (!mine.some(s => s.id === sel)) setSel(mine[0]?.id) }, [shownEx.id, scenes.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const orig = scenes.data?.find(s => s.id === sel)
  const dirty = !!draft && !!orig && JSON.stringify(draft) !== JSON.stringify(orig)
  const cats = Array.from(new Set((scenes.data ?? []).map(s => s.category)))
  const reloadAll = () => { scenes.reload(); exhibits.reload(); settings.reload() }
  const fail = (e: unknown) => toast(String((e as Error)?.message ?? e))

  const save = async (s = draft, img?: string) => { if (!s) return; await window.booth.library.saveScene(s, img); if (img) invalidateLibImage(s.file); scenes.reload(); toast('scene saved') }
  const upload = async (f: File, replace?: BackgroundScene) => {
    const url = await fileToDataUrl(f)
    const t = await trimOf(url)
    if (replace) { await save({ ...replace, crop: t.crop ?? undefined }, url); return }
    const id = 'scene-' + slug()
    const exhibitId = shownEx.id === GENERAL_EXHIBIT.id ? undefined : shownEx.id
    const s = sceneForImage({ id, exhibitId: exhibitId ?? GENERAL_EXHIBIT.id, fileName: f.name, file: `backgrounds/${id}.jpg`, width: t.w, height: t.h, detectedCrop: t.crop })
    await save({ ...s, exhibitId, category: exhibitId ? s.category : (cats[0] ?? 'new') }, url); setSel(id)
  }
  const delScene = async () => { if (!draft) return; await window.booth.library.deleteScene(draft.id); setConfirm(null); setSel(undefined); scenes.reload(); toast('scene deleted') }
  const toggleFrame = async (f: FrameOverlay) => {
    try { await window.booth.library.saveFrame({ ...f, enabled: !f.enabled }); frames.reload() } catch (e) { toast('could not save frame: ' + (e as Error).message) }
  }

  // ─── exhibits ───
  const makeActive = async (id: string) => {
    await window.booth.settings.set({ activeExhibitId: id === GENERAL_EXHIBIT.id ? undefined : id }); settings.reload()
    toast(`guests now see ${exList.find(e => e.id === id)?.name ?? id}`)
  }
  const saveEx = async () => {
    if (!exEdit) return
    const isNew = !exList.some(e => e.id === exEdit.id)
    try {
      await window.booth.library.saveExhibit({ ...exEdit, name: exEdit.name.trim() })
      setExEdit(null); exhibits.reload(); setExId(exEdit.id); toast(isNew ? 'exhibit created' : 'exhibit saved')
    } catch (e) { fail(e) }
  }
  const newEx = () => {
    let id = 'exhibit-' + slug().slice(-4)
    while (exList.some(e => e.id === id)) id = 'exhibit-' + slug().slice(-4)
    setExEdit({ id, name: '' })
  }
  const delEx = async () => {
    try {
      if (activeId === shownEx.id) await window.booth.settings.set({ activeExhibitId: undefined })
      await window.booth.library.deleteExhibit(shownEx.id); setConfirm(null); setExId(undefined); reloadAll(); toast('exhibit removed')
    } catch (e) { fail(e) }
  }
  const onFolder = async (list: FileList | null) => {
    const files = Array.from(list ?? []); if (!files.length) return
    try {
      setBusy('reading folder…')
      const r = await importFolder(files, exList, setBusy)
      reloadAll(); setExId(r.exhibit.id); toast(`imported ${r.count} backdrops into ${r.exhibit.name}`)
    } catch (e) { fail(e) } finally { setBusy('') }
  }
  const exportEx = () => {
    const m = manifestFor(shownEx, scenes.data ?? [])
    download(MANIFEST_FILE, JSON.stringify(m, null, 2))
    toast('exhibit.json saved — put it in the exhibit folder with the images')
  }

  const setCrop = (k: keyof SceneCrop, v: number) => {
    if (!draft) return
    const c = { left: 0, right: 0, top: 0, bottom: 0, ...draft.crop, [k]: v }
    setDraft({ ...draft, crop: c.left || c.right || c.top || c.bottom ? c : undefined })
  }
  const autoTrim = async () => {
    if (!draft) return
    try { const t = await trimOf(await libImage(draft.file)); setDraft({ ...draft, crop: t.crop ?? undefined }); toast(t.crop ? 'border found and trimmed' : 'no border or crop marks found') } catch (e) { fail(e) }
  }

  return (
    <div className="ad-grid" style={{ gridTemplateColumns: '1fr 400px', alignItems: 'start' }}>
      <div className="ad-grid">
        <div className="ad-card">
          <div className="ad-row sp" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>exhibits <span className="ad-muted">· each exhibit has its own backdrops</span></h3>
            <div className="ad-row">
              <button className="ad-btn ghost sm" onClick={newEx} disabled={!!busy}>new exhibit</button>
              <label className="ad-btn sm" style={{ cursor: busy ? 'wait' : 'pointer' }} aria-disabled={!!busy}>{busy || 'import folder'}
                <input type="file" hidden multiple disabled={!!busy} {...{ webkitdirectory: '', directory: '' }} onChange={e => { void onFolder(e.target.files); e.target.value = '' }} />
              </label>
            </div>
          </div>
          <div className="ad-ex-list" role="tablist" aria-label="exhibits">
            {exList.map(e => {
              const n = (scenes.data ?? []).filter(s => exhibitOf(s) === e.id)
              return (
                <button key={e.id} role="tab" aria-selected={e.id === shownEx.id} className={`ad-ex${e.id === shownEx.id ? ' sel' : ''}`} onClick={() => setExId(e.id)}>
                  <b>{e.name}</b>
                  <small>{n.filter(s => s.enabled).length} of {n.length} on{e.location ? ` · ${e.location}` : ''}</small>
                  {e.id === activeId && <span className="ad-ex-live">live</span>}
                </button>
              )
            })}
          </div>
          {exEdit ? (
            <div className="ad-grid" style={{ gridTemplateColumns: '1fr 1fr auto auto', gap: 10, alignItems: 'end', marginTop: 14 }}>
              <Field label="exhibit name"><input type="text" autoFocus value={exEdit.name} placeholder="e.g. banksy" onChange={e => setExEdit({ ...exEdit, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') void saveEx() }} /></Field>
              <Field label="where / when (optional)"><input type="text" value={exEdit.location ?? ''} placeholder="e.g. chicago · spring 2027" onChange={e => setExEdit({ ...exEdit, location: e.target.value })} /></Field>
              <button className="ad-btn" onClick={() => void saveEx()} disabled={!exEdit.name.trim()}>save</button>
              <button className="ad-btn ghost" onClick={() => setExEdit(null)}>cancel</button>
            </div>
          ) : (
            <div className="ad-row sp" style={{ marginTop: 14 }}>
              <div className="ad-row">
                {shownEx.id === activeId
                  ? <Chip tone="ok">guests see this exhibit</Chip>
                  : <button className="ad-btn sm" onClick={() => void makeActive(shownEx.id)}>show this exhibit to guests</button>}
                {shownEx.id === activeId && guestsSee.length > 0 && exhibitOf(guestsSee[0]) !== activeId && <Chip tone="warn">no backdrops switched on — guests get the general set</Chip>}
                {shownEx.folder && <span className="ad-muted" style={{ fontSize: 13 }}>folder: exhibits/{shownEx.folder}</span>}
              </div>
              <div className="ad-row">
                {shownEx.id !== GENERAL_EXHIBIT.id && <button className="ad-btn ghost sm" onClick={() => setExEdit({ ...shownEx })}>rename</button>}
                <button className="ad-btn ghost sm" onClick={exportEx} disabled={!mine.length}>export exhibit.json</button>
                {shownEx.id !== GENERAL_EXHIBIT.id && <button className="ad-btn danger sm" onClick={() => setConfirm('exhibit')}>remove</button>}
              </div>
            </div>
          )}
        </div>

        <div className="ad-card">
          <div className="ad-row sp" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>{shownEx.name} backdrops <span className="ad-muted">· {mine.filter(s => s.enabled).length} of {mine.length} on</span></h3>
            <label className="ad-btn ghost sm" style={{ cursor: 'pointer' }}>add image
              <input type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; if (f) upload(f).catch(fail); e.target.value = '' }} />
            </label>
          </div>
          <div className="ad-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 }}>
            {mine.map(s => (
              <button key={s.id} className={`ad-tile ${s.enabled ? '' : 'off'}`} aria-pressed={sel === s.id} onClick={() => setSel(s.id)}>
                <LibImg file={s.thumb ?? s.file} alt={s.name} />
                <div>{s.name}<br /><span className="ad-muted" style={{ fontSize: 12 }}>{s.orientation === 'landscape' ? 'landscape' : 'portrait'}{s.crop ? ' · trimmed' : ''}{s.enabled ? '' : ' · hidden'}</span></div>
              </button>
            ))}
          </div>
          {mine.length === 0 && <p className="ad-muted">no backdrops in this exhibit yet — add images, or import a whole folder above.</p>}
        </div>

        <div className="ad-card">
          <h3>frames <span className="ad-muted">· transparent png overlays</span></h3>
          <div className="ad-grid" style={{ gridTemplateColumns: 'repeat(5, 1fr)', gap: 14 }}>
            {(frames.data ?? []).map(f => (
              <div key={f.id} className={`ad-tile ${f.enabled ? '' : 'off'}`} style={{ cursor: 'default' }}>
                <div className="ad-checker" style={{ padding: 0, borderRadius: 14, overflow: 'hidden' }}><LibImg file={f.file} alt={f.name} className="ad-thumb frame" /></div>
                <div>{f.name}</div>
                <Toggle checked={f.enabled} onChange={() => toggleFrame(f)} label={f.enabled ? 'on' : 'off'} />
              </div>
            ))}
            {frames.data?.length === 0 && <p className="ad-muted">no frames installed. drop transparent pngs into the frames folder of the data directory.</p>}
          </div>
        </div>
      </div>

      <div className="ad-card" style={{ position: 'sticky', top: 0 }}>
        {draft ? (
          <>
            <div className="ad-row sp"><h3 style={{ margin: 0 }}>edit backdrop</h3>{dirty && <Chip tone="warn">unsaved</Chip>}</div>
            <div style={{ margin: '12px auto 0', width: draft.orientation === 'landscape' ? '100%' : '62%' }}>
              <AnchorPreview scene={draft} onChange={a => setDraft({ ...draft, anchor: a })} />
            </div>
            <p className="ad-muted" style={{ fontSize: 12, textAlign: 'center', margin: '6px 0 10px' }}>this is the photo's framing · drag to place the guest's feet</p>
            <div className="ad-grid" style={{ gap: 10 }}>
              <Field label="name"><input type="text" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
              <div className="ad-row sp">
                <Seg label="photo shape" value={draft.orientation ?? 'portrait'} options={['portrait', 'landscape'] as const} onChange={v => setDraft({ ...draft, orientation: v })} />
                <Toggle checked={draft.enabled} onChange={v => setDraft({ ...draft, enabled: v })} label="shown to guests" />
              </div>
              <Slider label="guest size" value={draft.anchor.scale} min={0.2} max={1.2} onChange={v => setDraft({ ...draft, anchor: { ...draft.anchor, scale: v } })} fmt={pct} />
              <Slider label="move art ↔" value={draft.focus?.x ?? 0.5} onChange={v => setDraft({ ...draft, focus: { x: v, y: draft.focus?.y ?? 0.5 } })} fmt={pct} />
              <Slider label="move art ↕" value={draft.focus?.y ?? 0.5} onChange={v => setDraft({ ...draft, focus: { x: draft.focus?.x ?? 0.5, y: v } })} fmt={pct} />
              <details className="ad-details" open={!!draft.crop}>
                <summary>trim edges <span className="ad-muted">· removes print borders and crop marks</span></summary>
                {(['left', 'right', 'top', 'bottom'] as const).map(k => (
                  <Slider key={k} label={k} value={draft.crop?.[k] ?? 0} max={0.45} step={0.002} onChange={v => setCrop(k, v)} fmt={v => (v * 100).toFixed(1) + '%'} />
                ))}
                <div className="ad-row"><button className="ad-btn ghost sm" onClick={() => void autoTrim()}>find border automatically</button>{draft.crop && <button className="ad-btn ghost sm" onClick={() => setDraft({ ...draft, crop: undefined })}>no trim</button>}</div>
              </details>
              {exList.length > 1 && (
                <Field label="exhibit">
                  <select value={exhibitOf(draft)} onChange={e => setDraft({ ...draft, exhibitId: e.target.value === GENERAL_EXHIBIT.id ? undefined : e.target.value })}>
                    {exList.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                </Field>
              )}
            </div>
            <div className="ad-row" style={{ marginTop: 12 }}>
              <button className="ad-btn" onClick={() => save().catch(fail)} disabled={!dirty}>save</button>
              <label className="ad-btn ghost" style={{ cursor: 'pointer' }}>replace image
                <input type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; if (f) upload(f, draft).catch(fail); e.target.value = '' }} />
              </label>
              <button className="ad-btn danger" onClick={() => setConfirm('scene')}>delete</button>
            </div>
          </>
        ) : <p className="ad-muted">pick a backdrop to edit it.</p>}
      </div>
      {confirm === 'scene' && draft && <Confirm title={`delete "${draft.name}"?`} body="the backdrop is removed from this booth. past sessions keep their photos." onYes={delScene} onNo={() => setConfirm(null)} />}
      {confirm === 'exhibit' && <Confirm title={`remove the ${shownEx.name} exhibit?`} body={`its ${mine.length} backdrops are removed from this booth${shownEx.folder ? ' (the images stay in its folder)' : ''}. past sessions keep their photos.`} yes="remove" onYes={() => void delEx()} onNo={() => setConfirm(null)} />}
      {toastNode}
    </div>
  )
}
