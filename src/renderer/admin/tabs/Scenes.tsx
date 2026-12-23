// Scenes: every exhibit and its scenes. Find an exhibit, see which one is on the booth, switch scenes on and off, and tune
// where guests stand and how they blend in. Scenes that came with the app, or sit in the venue's own exhibit folder, can be removed and brought back.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_LOOK, composeScene, detectTrim } from '@core/index'
import { Confirm, Field, LibImg, Seg, Slider, Toggle, Unsaved, invalidateLibImage, sayError, useLoad, useSettings, useToast, useUnsaved } from '../ui'
import { builtInFolders, cleanLook, count, freshId, matches, removeExhibitWords, removeSceneWords, sameValue, sceneOrigin, type SceneOrigin } from '../helpers'
import { fileToDataUrl, loadImg, toRGBA } from '../imgutil'
import { forgetPixels, libPixels, paint, standIn, type Img } from '../preview'
import { Icon } from '../../theme/Icon'
import { GENERAL_EXHIBIT, exhibitOf, sceneForImage, scenesForExhibit } from '../../../shared/exhibits'
import type { BackgroundScene, Exhibit, FrameOverlay, SceneCrop } from '../../../shared/types'

const pct = (v: number) => `${Math.round(v * 100)}%`
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const ORIGIN: Record<SceneOrigin, string> = { 'built-in': 'came with the app', folder: 'from your folder', own: 'added here' }
const LOOKS: { id: keyof typeof DEFAULT_LOOK; label: string }[] = [
  { id: 'shadow', label: 'shadow on the ground' }, { id: 'wall', label: 'shadow on a wall behind' },
  { id: 'wrap', label: 'scene light on their edges' }, { id: 'match', label: 'match brightness and colour' }
]
async function trimOf(url: string): Promise<{ w: number; h: number; crop: SceneCrop | null }> {
  const img = await loadImg(url)
  return { w: img.naturalWidth, h: img.naturalHeight, crop: detectTrim(toRGBA(img, 1400)) }
}

/** The photo as the booth would make it on this scene, with a drawn group. Drag the group, or use the arrow keys. */
function Placement({ scene, autoSize, onMove }: { scene: BackgroundScene; autoSize: boolean; onMove(a: BackgroundScene['anchor']): void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [art, setArt] = useState<{ scene: Img; front?: Img }>()
  const [gone, setGone] = useState(false)
  const [w, h] = scene.orientation === 'landscape' ? [540, 360] : [360, 540]
  useEffect(() => {
    let live = true
    setArt(undefined); setGone(false)
    Promise.all([libPixels(scene.file, 1100), scene.foreground ? libPixels(scene.foreground, 1100).catch(() => undefined) : undefined])
      .then(([sc, front]) => { if (live) setArt({ scene: sc, front }) }).catch(() => { if (live) setGone(true) })
    return () => { live = false }
  }, [scene.file, scene.foreground])
  useEffect(() => {
    if (!art) return
    const t = requestAnimationFrame(() => {
      try { paint(canvas.current, composeScene({ subject: standIn(), scene: art.scene, foreground: art.front, anchor: scene.anchor, crop: scene.crop, focus: scene.focus, look: scene.look, autoSize, outW: w, outH: h }) as Img) } catch { setGone(true) }
    })
    return () => cancelAnimationFrame(t)
  }, [art, scene.anchor, scene.crop, scene.focus, scene.look, autoSize, w, h])
  const to = (x: number, y: number) => onMove({ ...scene.anchor, x: Math.round(clamp(x, 0, 1) * 100) / 100, y: Math.round(clamp(y, 0.2, 1) * 100) / 100 })
  const drag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const r = e.currentTarget.getBoundingClientRect()
    to((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
  }
  const key = (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 0.05 : 0.01, m: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
    const v = m[e.key]; if (!v) return
    e.preventDefault(); to(scene.anchor.x + v[0], scene.anchor.y + v[1])
  }
  return (
    <div className="ad-stagewrap">
      {gone ? <p className="ad-note" role="alert">the picture of this scene could not be opened.</p>
        : <canvas ref={canvas} className="ad-place" width={w} height={h} tabIndex={0} role="img" aria-label="the photo on this scene, with a drawn group. drag the group, or use the arrow keys, to move where guests stand."
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag(e) }} onPointerMove={drag} onPointerUp={e => e.currentTarget.releasePointerCapture(e.pointerId)} onKeyDown={key} />}
      <p className="ad-note">this is how the photo comes out. drag the people to where guests should stand.</p>
    </div>
  )
}

/** `to`: the exhibit that was clicked while a scene had unsaved changes, so leaving goes there */
type Ask = null | { kind: 'scene' | 'exhibit' } | { kind: 'leave'; to?: string }

export default function Scenes() {
  const st = useSettings(), s = st.saved
  const scenes = useLoad(() => window.booth.library.scenes())
  const exhibits = useLoad(() => window.booth.library.exhibits())
  const removed = useLoad(() => window.booth.library.removedBuiltIn())
  const frames = useLoad(() => window.booth.library.frames())
  const [toast, toastNode] = useToast(), oops = sayError(toast)
  const [q, setQ] = useState('')
  const [exId, setExId] = useState<string>()
  const [show, setShow] = useState<'all' | 'on' | 'off'>('all')
  const [draft, setDraft] = useState<BackgroundScene>()
  const [exForm, setExForm] = useState<Exhibit | null>(null)
  const [ask, setAsk] = useState<Ask>(null)
  const [busy, setBusy] = useState('')

  const all = scenes.data ?? [], exList = exhibits.data ?? [GENERAL_EXHIBIT]
  const activeId = s?.activeExhibitId || GENERAL_EXHIBIT.id
  const shown = exList.find(e => e.id === exId) ?? exList.find(e => e.id === activeId) ?? exList[0]
  const builtIn = useMemo(() => builtInFolders(all, exList, removed.data ?? []), [scenes.data, exhibits.data, removed.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const inEx = (id: string) => all.filter(x => exhibitOf(x) === id)
  const mine = inEx(shown.id), hits = q ? mine.filter(x => matches(q, x.name)) : mine
  const list = (q && hits.length ? hits : mine).filter(x => show === 'all' || (show === 'on') === x.enabled)
  const exShown = exList.filter(e => !q || matches(q, e.name, e.location) || inEx(e.id).some(x => matches(q, x.name)))
  const guestsGet = scenesForExhibit(all, activeId)
  const fellBack = shown.id === activeId && activeId !== GENERAL_EXHIBIT.id && !mine.some(x => x.enabled)
  const orig = draft && all.find(x => x.id === draft.id)
  const dirty = !!draft && !!orig && !sameValue(draft, orig)
  useUnsaved(dirty)
  const reload = () => { scenes.reload(); exhibits.reload(); removed.reload() }
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); try { await fn() } catch (e) { oops(e) } finally { setBusy('') } }

  // ─── exhibits ───
  const makeActive = () => run('', async () => {
    await st.save(f => ({ ...f, activeExhibitId: shown.id === GENERAL_EXHIBIT.id ? undefined : shown.id }))
    toast(`guests now get the scenes of “${shown.name.toLowerCase()}”`)
  })
  const saveEx = () => run('', async () => {
    if (!exForm) return
    const name = exForm.name.trim()
    if (!name) { toast('give the exhibit a name', true); return }
    const id = exForm.id || freshId(name, [GENERAL_EXHIBIT.id, ...exList.map(e => e.id)], 'exhibit')
    await window.booth.library.saveExhibit({ ...exForm, id, name })
    setExForm(null); setExId(id); exhibits.reload(); toast(exForm.id ? 'the exhibit is saved' : 'the exhibit is made. add pictures to it.')
  })
  const removeEx = () => run('removing…', async () => {
    if (shown.id === activeId) await st.save(f => ({ ...f, activeExhibitId: undefined }))
    await window.booth.library.deleteExhibit(shown.id)
    setAsk(null); setExId(undefined); reload(); toast(`“${shown.name.toLowerCase()}” is removed`)
  })
  const exportZip = () => run('', async () => { if (await window.booth.library.exportExhibit(shown.id)) toast('the exhibit is saved as a zip file') })
  const importZip = () => run('', async () => { const e = await window.booth.library.importExhibit(); if (e) { reload(); setExId(e.id); toast(`“${e.name.toLowerCase()}” is added`) } })
  const bringBack = (pack?: { folder: string; own?: boolean }) => run('bringing back…', async () => {
    await window.booth.library.restoreBuiltIn(pack?.folder); reload()
    toast(!pack ? 'they are all back' : pack.own ? 'they are back, as your folder has them' : 'they are back, as they came with the app')
  })
  const addPictures = (files: File[]) => run('adding…', async () => {
    const ids = all.map(x => x.id)
    for (const [i, f] of files.entries()) {
      setBusy(`adding ${i + 1} of ${files.length}…`)
      const url = await fileToDataUrl(f), t = await trimOf(url)
      const id = freshId(`${shown.id === GENERAL_EXHIBIT.id ? 'scene' : shown.id}-${f.name.replace(/\.[a-z0-9]+$/i, '')}`, ids, 'scene'); ids.push(id)
      const sc = sceneForImage({ id, exhibitId: shown.id, fileName: f.name, file: `backgrounds/${id}.jpg`, width: t.w, height: t.h, detectedCrop: t.crop })
      await window.booth.library.saveScene({ ...sc, exhibitId: shown.id === GENERAL_EXHIBIT.id ? undefined : shown.id, category: shown.id }, url)
    }
    scenes.reload(); toast(`${count(files.length, 'scene')} added to “${shown.name.toLowerCase()}”`)
  })

  // ─── one scene ───
  const flip = (sc: BackgroundScene) => run('', async () => { await window.booth.library.saveScene({ ...sc, enabled: !sc.enabled }); scenes.reload() })
  const reopen = async (id: string) => { const fresh = (await window.booth.library.scenes()).find(x => x.id === id); setDraft(fresh && structuredClone(fresh)); scenes.reload() }
  const saveScene = () => run('saving…', async () => {
    if (!draft) return
    const next: BackgroundScene = { ...draft, name: draft.name.trim() || orig?.name || 'scene' }
    const look = cleanLook(draft.look, DEFAULT_LOOK); if (look) next.look = look; else delete next.look
    if (next.focus && next.focus.x === 0.5 && next.focus.y === 0.5) delete next.focus
    await window.booth.library.saveScene(next)
    invalidateLibImage(next.thumb); invalidateLibImage(`backgrounds/${next.id}.thumb.jpg`)
    await reopen(next.id); toast('the scene is saved')
  })
  const removeScene = () => run('removing…', async () => {
    if (!draft) return
    await window.booth.library.deleteScene(draft.id)
    setAsk(null); setDraft(undefined); reload(); toast(`“${draft.name.toLowerCase()}” is removed`)
  })
  const addFront = (f: File) => run('saving…', async () => {
    if (!draft || !orig) return
    const file = await window.booth.library.saveAsset('foreground', draft.id, await fileToDataUrl(f))
    await window.booth.library.saveScene({ ...orig, foreground: file })   // kept at once: the older front picture is gone from the disk now
    forgetPixels(file); setDraft({ ...draft, foreground: file }); scenes.reload(); toast('the front picture is saved')
  })
  const replacePicture = (f: File) => run('saving…', async () => {
    if (!orig) return
    const url = await fileToDataUrl(f), t = await trimOf(url)
    const next = { ...orig }; if (t.crop) next.crop = t.crop; else delete next.crop
    await window.booth.library.saveScene(next, url)
    for (const x of [orig.file, orig.thumb, `backgrounds/${orig.id}.jpg`, `backgrounds/${orig.id}.thumb.jpg`]) { invalidateLibImage(x); forgetPixels(x) }
    await reopen(orig.id); toast('the picture is replaced')
  })
  const setCrop = (k: keyof SceneCrop, v: number) => {
    if (!draft) return
    const c = { left: 0, right: 0, top: 0, bottom: 0, ...draft.crop, [k]: v }, next = { ...draft }
    if (c.left || c.right || c.top || c.bottom) next.crop = c; else delete next.crop
    setDraft(next)
  }
  const findTrim = () => run('', async () => {
    if (!draft) return
    const t = await trimOf(await window.booth.library.imageUrl(draft.file)), next = { ...draft }
    if (t.crop) next.crop = t.crop; else delete next.crop
    setDraft(next); toast(t.crop ? 'a border was found and trimmed off' : 'no border or crop marks were found')
  })
  const flipFrame = (f: FrameOverlay) => run('', async () => { await window.booth.library.saveFrame({ ...f, enabled: !f.enabled }); frames.reload() })

  /** the list of exhibits is one stop for the tab key: the arrow keys move through it, enter opens one */
  const listKey = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step && e.key !== 'Home' && e.key !== 'End') return
    const l = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('.ad-ex')), i = l.indexOf(document.activeElement as HTMLElement)
    if (i < 0) return
    e.preventDefault(); l[e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : clamp(i + step, 0, l.length - 1)]?.focus()
  }
  const origin = draft ? sceneOrigin(draft, builtIn) : 'own'
  const words = ask?.kind === 'scene' && draft ? removeSceneWords(draft.name.toLowerCase(), origin)
    : ask?.kind === 'exhibit' ? removeExhibitWords(shown.name.toLowerCase(), mine.map(x => sceneOrigin(x, builtIn)), shown.id === activeId) : undefined
  const filePick = (label: string, onFiles: (f: File[]) => void, o: { multiple?: boolean; accept?: string; cls?: string } = {}) => (
    <span className={`${o.cls ?? 'ad-btn ghost sm'} ad-file${busy ? ' off' : ''}`}>{label}
      <input type="file" accept={o.accept ?? 'image/*'} multiple={o.multiple} disabled={!!busy} aria-label={label} onChange={e => { const l = Array.from(e.target.files ?? []); e.target.value = ''; if (l.length) onFiles(l) }} />
    </span>
  )

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>scenes</h2><p>the pictures guests stand in. the booth shows the scenes of one exhibit at a time. scenes that came with the app, or that sit in your own exhibit folder, can be removed and brought back; nothing here touches photos already taken.</p></div></div>
      <div className="ad-sc">
        <aside className="ad-sc-side" aria-label="exhibits">
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="find an exhibit or a scene" aria-label="find an exhibit or a scene" />
          <nav className="ad-exlist" aria-label="exhibits. the up and down arrow keys move through the list." onKeyDown={listKey}>
            {exShown.map((e, i) => {
              const n = inEx(e.id), on = n.filter(x => x.enabled).length
              return (
                <button key={e.id} type="button" className="ad-ex" aria-current={e.id === shown.id} tabIndex={e.id === shown.id || (i === 0 && !exShown.some(x => x.id === shown.id)) ? 0 : -1} onClick={() => { if (dirty) { setAsk({ kind: 'leave', to: e.id }); return } setDraft(undefined); setExId(e.id); setShow('all') }}>
                  <span>{e.name}</span><span className={`n${on < n.length ? ' some' : ''}`}>{on} of {n.length} on</span>
                  <small>{e.id === activeId && <span className="ad-now"><i aria-hidden />on the booth now</span>}<span>{e.builtIn || (e.id === GENERAL_EXHIBIT.id && n.some(x => sceneOrigin(x, builtIn) === 'built-in')) ? 'came with the app' : 'yours'}</span></small>
                </button>
              )
            })}
            {!exShown.length && <p className="ad-note">nothing is called that. <button type="button" className="ad-link" onClick={() => setQ('')}>show everything</button></p>}
          </nav>
          <div className="ad-stack">
            <div className="ad-row tight">
              <button type="button" className="ad-btn ghost sm" onClick={() => setExForm({ id: '', name: '' })} disabled={!!busy}>new exhibit</button>
              <button type="button" className="ad-btn ghost sm" onClick={importZip} disabled={!!busy}>add from a zip…</button>
            </div>
            {!!removed.data?.length && (
              <details className="ad-details">
                <summary>removed scenes ({removed.data.reduce((a, r) => a + r.scenes, 0)})</summary>
                <ul className="ad-list">
                  {removed.data.map(r => <li key={`${r.own ? 'own' : 'app'}:${r.folder}`}><span className="sp">{r.name.toLowerCase()} · {count(r.scenes, 'scene')}{r.own ? ' · from your folder' : ''}</span><button type="button" className="ad-link" onClick={() => bringBack(r)} disabled={!!busy}>bring back</button></li>)}
                </ul>
                <p className="ad-note">{removed.data.some(r => r.own) ? 'removed on this booth; the pictures are still on this computer. scenes that came with the app come back as they shipped, scenes from your own folder as the folder has them.' : 'these came with the app and were removed on this booth. they come back as they shipped.'}</p>
                {removed.data.length > 1 && <button type="button" className="ad-btn ghost sm" onClick={() => bringBack()} disabled={!!busy}>bring them all back</button>}
              </details>
            )}
          </div>
        </aside>

        {draft && orig ? (
          <div className="ad-ed">
            <Placement scene={draft} autoSize={s?.autoSize !== false} onMove={a => setDraft({ ...draft, anchor: a })} />
            <section className="ad-card" aria-label={`change the scene ${draft.name}`}>
              <div className="ad-row">
                <button type="button" className="ad-btn ghost sm" onClick={() => (dirty ? setAsk({ kind: 'leave' }) : setDraft(undefined))}><Icon name="back" size={16} /> all scenes</button>
                <span className="sp" />{dirty ? <Unsaved /> : <span className="ad-tag">{ORIGIN[origin]}</span>}
              </div>
              <Field label="name"><input type="text" value={draft.name} maxLength={60} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
              <Toggle checked={draft.enabled} onChange={v => setDraft({ ...draft, enabled: v })} label="guests can choose this scene" hint={draft.enabled ? undefined : 'it is switched off: guests and staff do not see it.'} />
              <div className="ad-row sp"><span className="ad-note">shape of the photo</span><Seg label="shape of the photo" value={draft.orientation ?? 'portrait'} options={['portrait', 'landscape'] as const} names={{ portrait: 'upright', landscape: 'wide' }} onChange={v => setDraft({ ...draft, orientation: v })} /></div>
              <h4>where guests stand</h4>
              <Slider label="left or right" value={draft.anchor.x} onChange={v => setDraft({ ...draft, anchor: { ...draft.anchor, x: v } })} fmt={pct} />
              <Slider label="where their feet are" value={draft.anchor.y} min={0.2} onChange={v => setDraft({ ...draft, anchor: { ...draft.anchor, y: v } })} fmt={pct} />
              <Slider label="how big they are" value={draft.anchor.scale} min={0.2} max={1.2} onChange={v => setDraft({ ...draft, anchor: { ...draft.anchor, scale: v } })} fmt={pct} />
              <details className="ad-details">
                <summary>how they blend in{draft.look ? ' (changed)' : ''}</summary>
                {LOOKS.map(l => <Slider key={l.id} label={l.label} value={draft.look?.[l.id] ?? DEFAULT_LOOK[l.id]} onChange={v => setDraft({ ...draft, look: { ...draft.look, [l.id]: v } })} fmt={pct} />)}
                <button type="button" className="ad-link" disabled={!draft.look} onClick={() => { const n = { ...draft }; delete n.look; setDraft(n) }}>back to the usual look</button>
              </details>
              <details className="ad-details">
                <summary>which part of the picture shows{draft.crop || draft.focus ? ' (changed)' : ''}</summary>
                <Slider label="move the picture ↔" value={draft.focus?.x ?? 0.5} onChange={v => setDraft({ ...draft, focus: { x: v, y: draft.focus?.y ?? 0.5 } })} fmt={pct} />
                <Slider label="move the picture ↕" value={draft.focus?.y ?? 0.5} onChange={v => setDraft({ ...draft, focus: { x: draft.focus?.x ?? 0.5, y: v } })} fmt={pct} />
                <p className="ad-note">trim the edges, to cut off a printed border or crop marks:</p>
                {(['left', 'right', 'top', 'bottom'] as const).map(k => <Slider key={k} label={`trim ${k}`} value={draft.crop?.[k] ?? 0} max={0.45} step={0.005} onChange={v => setCrop(k, v)} fmt={v => `${(v * 100).toFixed(1)}%`} />)}
                <div className="ad-row tight"><button type="button" className="ad-link" onClick={findTrim} disabled={!!busy}>find the border by itself</button><button type="button" className="ad-link" disabled={!draft.crop} onClick={() => { const n = { ...draft }; delete n.crop; setDraft(n) }}>no trim</button></div>
              </details>
              <details className="ad-details">
                <summary>a picture in front of the guests{draft.foreground ? ' (has one)' : ''}</summary>
                <p className="ad-note">a see-through png the same shape as the scene (a railing, plants, a frame edge), so guests stand inside the picture. it is saved as soon as you add it.</p>
                <div className="ad-row tight">
                  {filePick(draft.foreground ? 'use another png…' : 'add a png…', l => addFront(l[0]), { accept: 'image/png' })}
                  {draft.foreground && !draft.foreground.startsWith('exhibits/') && <button type="button" className="ad-link" onClick={() => { const n = { ...draft }; delete n.foreground; setDraft(n) }}>take it away</button>}
                </div>
              </details>
              {exList.length > 1 && (
                <Field label="exhibit this scene belongs to">
                  <select value={exhibitOf(draft)} onChange={e => { const n = { ...draft }; if (e.target.value === GENERAL_EXHIBIT.id) delete n.exhibitId; else n.exhibitId = e.target.value; setDraft(n) }}>
                    {exList.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                </Field>
              )}
              <div className="ad-row">
                <button type="button" className="ad-btn primary" onClick={saveScene} disabled={!dirty || !!busy}>{busy === 'saving…' ? busy : 'save this scene'}</button>
                <button type="button" className="ad-btn ghost" onClick={() => setDraft(structuredClone(orig))} disabled={!dirty || !!busy}>undo changes</button>
              </div>
              <hr className="ad-sep" />
              <div className="ad-row tight">
                {origin === 'own' && filePick('replace the picture…', l => replacePicture(l[0]), { cls: 'ad-link' })}
                <span className="sp" />
                <button type="button" className="ad-btn danger sm" onClick={() => setAsk({ kind: 'scene' })} disabled={!!busy}>{origin === 'own' ? 'delete this scene…' : 'remove this scene…'}</button>
              </div>
            </section>
          </div>
        ) : (
          <div className="ad-stack loose">
            <section className="ad-card" aria-label={`exhibit ${shown.name}`}>
              <div className="ad-row top">
                <header style={{ flex: '1 1 260px', display: 'grid', gap: 3 }}>
                  <h3>{shown.name}</h3>
                  <p className="ad-note">{[shown.location && (shown.builtIn ? `made for ${shown.location.toLowerCase()}` : shown.location), `${mine.filter(x => x.enabled).length} of ${count(mine.length, 'scene')} on`].filter(Boolean).join(' · ')}</p>
                </header>
                {shown.id === activeId
                  ? <span className="ad-chip ok"><b aria-hidden />on the booth now</span>
                  : <button type="button" className="ad-btn" onClick={makeActive} disabled={!!busy || !s}>show this exhibit on the booth</button>}
              </div>
              {fellBack && <p className="ad-banner" role="status">no scene of this exhibit is switched on, so guests get the {count(guestsGet.length, 'general scene')} instead. switch at least one on below.</p>}
              {exForm ? (
                <div className="ad-fields" style={{ alignItems: 'end' }}>
                  <Field label="name of the exhibit"><input type="text" autoFocus value={exForm.name} maxLength={80} placeholder="like: banksy" onChange={e => setExForm({ ...exForm, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') saveEx(); if (e.key === 'Escape') setExForm(null) }} /></Field>
                  <Field label="a note for staff (optional)"><input type="text" value={exForm.location ?? ''} maxLength={120} placeholder="like: chicago, spring 2027" onChange={e => setExForm({ ...exForm, location: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') saveEx(); if (e.key === 'Escape') setExForm(null) }} /></Field>
                  <div className="ad-row tight"><button type="button" className="ad-btn" onClick={saveEx} disabled={!!busy}>{exForm.id ? 'save the name' : 'make the exhibit'}</button><button type="button" className="ad-btn ghost" onClick={() => setExForm(null)}>cancel</button></div>
                </div>
              ) : (
                <div className="ad-row tight">
                  <Seg<'all' | 'on' | 'off'> label="which scenes to show" value={show} options={['all', 'on', 'off'] as const} names={{ all: `all ${mine.length}`, on: `on ${mine.filter(x => x.enabled).length}`, off: `off ${mine.filter(x => !x.enabled).length}` }} onChange={setShow} />
                  <span className="sp" />
                  {filePick(busy.startsWith('adding') ? busy : 'add pictures…', addPictures, { multiple: true })}
                  <button type="button" className="ad-link" onClick={exportZip} disabled={!!busy || !mine.length}>save as a zip…</button>
                  {shown.id !== GENERAL_EXHIBIT.id && <button type="button" className="ad-link" onClick={() => setExForm({ ...shown })} disabled={!!busy}>rename</button>}
                  {shown.id !== GENERAL_EXHIBIT.id && <button type="button" className="ad-link" onClick={() => setAsk({ kind: 'exhibit' })} disabled={!!busy}>remove this exhibit…</button>}
                </div>
              )}
              <div className="ad-tiles">
                {list.map(x => {
                  const o = sceneOrigin(x, builtIn)
                  return (
                    <div key={x.id} className={`ad-tile${x.enabled ? '' : ' off'}`}>
                      <button type="button" className="pic" onClick={() => setDraft(structuredClone(x))} aria-label={`change the scene ${x.name}${x.enabled ? '' : ' (switched off)'}`}>
                        <LibImg file={x.thumb ?? x.file} />
                        <span className="badges">{!x.enabled && <span className="ad-tag white">off</span>}{o !== 'built-in' && <span className="ad-tag">{ORIGIN[o]}</span>}{x.orientation === 'landscape' && <span className="ad-tag">wide</span>}</span>
                      </button>
                      <div className="foot">
                        <span title={x.name}>{x.name}</span>
                        <label className="ad-toggle"><input type="checkbox" role="switch" checked={x.enabled} disabled={!!busy} aria-label={`guests can choose ${x.name}`} onChange={() => flip(x)} /><span className="tr" /></label>
                      </div>
                    </div>
                  )
                })}
              </div>
              {scenes.error && <p className="ad-banner bad" role="alert">the scenes could not be read. {scenes.error}</p>}
              {!list.length && !scenes.loading && <p className="ad-note">{mine.length ? `no scene of this exhibit is ${show === 'on' ? 'switched on' : 'switched off'}.` : 'this exhibit has no scenes yet. add pictures (jpg or png) with the button above.'}</p>}
              <p className="ad-note">click a picture to change where guests stand and how they blend in. scenes marked “off” are not shown to guests: use the switch to turn one on.</p>
            </section>
            {!!frames.data?.length && (
              <details className="ad-card">
                <summary>frames ({frames.data.filter(f => f.enabled).length} of {frames.data.length} on)</summary>
                <p className="ad-note">a frame is a see-through picture laid over the whole photo. staff choose one for a photo in the staff console.</p>
                <ul className="ad-list">{frames.data.map(f => <li key={f.id}><Toggle checked={f.enabled} onChange={() => flipFrame(f)} label={f.name} disabled={!!busy} /></li>)}</ul>
              </details>
            )}
          </div>
        )}
      </div>
      {ask?.kind === 'leave' && <Confirm title="leave without saving?" body="the changes to this scene are not saved yet. if you leave now they are lost." yes="leave without saving" no="stay here" onNo={() => setAsk(null)} onYes={() => { const to = ask.to; setAsk(null); setDraft(undefined); if (to) { setExId(to); setShow('all') } }} />}
      {words && <Confirm title={words.title} body={words.body} yes={words.yes} busy={!!busy} onNo={() => setAsk(null)} onYes={ask?.kind === 'scene' ? removeScene : removeEx} />}
      {toastNode}
    </div>
  )
}
