// Print layouts: what goes on the paper around the photo. The preview is built by the same code the booth prints with.
import React, { useEffect, useRef, useState } from 'react'
import { detectWindows } from '@core/index'
import { Confirm, Field, GoLink, Seg, Toggle, Unsaved, sayError, useLoad, useSettings, useToast, useUnsaved } from '../ui'
import { PAPER_SIZES, checkLayout, count, footerMode, freshId, layoutLine, sameValue, type FooterMode } from '../helpers'
import { fileToDataUrl } from '../imgutil'
import { forgetPixels, paint, previewSheet, urlPixels } from '../preview'
import { scenesForExhibit } from '../../../shared/exhibits'
import { cleanError } from '../../../shared/friendly'
import type { PrintLayout, PrintSize } from '../../../shared/types'

const tidy = (l: PrintLayout) => checkLayout(l).layout
type Ask = null | { kind: 'delete' } | { kind: 'leave'; to: string }

export default function Layouts() {
  const st = useSettings(), s = st.saved
  const layouts = useLoad(() => window.booth.library.layouts())
  const scenes = useLoad(() => window.booth.library.scenes())
  const [toast, toastNode] = useToast(), oops = sayError(toast)
  const [sel, setSel] = useState<string>()
  const [draft, setDraft] = useState<PrintLayout>()
  const [ask, setAsk] = useState<Ask>(null)
  const [busy, setBusy] = useState('')
  const [shown, setShown] = useState<'drawing' | 'ok' | string>('drawing')
  const canvas = useRef<HTMLCanvasElement>(null)

  const all = layouts.data ?? []
  const base = all.find(l => l.id === sel) ?? all.find(l => l.id === s?.defaultLayoutId) ?? all[0]
  // a fresh working copy when another layout is opened (not when the list is read again: that would drop what was typed)
  useEffect(() => { setDraft(base ? structuredClone(base) : undefined) }, [base?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !!draft && !!base && draft.id === base.id && !sameValue(tidy(draft), tidy(base))
  useUnsaved(dirty)
  const check = draft ? checkLayout(draft) : undefined
  const art = !!(draft?.template && draft.windows?.length)
  const onBooth = !!base && s?.defaultLayoutId === base.id
  const scene = s ? scenesForExhibit(scenes.data ?? [], s.activeExhibitId)[0] : undefined
  const edit = (p: Partial<PrintLayout>) => setDraft(d => (d ? { ...d, ...p } : d))
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); try { await fn() } catch (e) { oops(e) } finally { setBusy('') } }

  // the print as the booth would make it, a moment after the last change
  const look = draft ? JSON.stringify(tidy(draft)) : ''
  useEffect(() => {
    if (!draft || !s) return
    let live = true
    const t = window.setTimeout(() => {
      previewSheet({ layout: tidy(draft), settings: s, scene }).then(img => { if (live) { paint(canvas.current, img); setShown('ok') } }).catch(e => { if (live) setShown(cleanError(e)) })
    }, 180)
    return () => { live = false; window.clearTimeout(t) }
  }, [look, s?.venueName, s?.brand?.logoFile, s?.autoSize, s?.staff?.ticketPrefix, scene?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string) => { if (id === base?.id) return; if (dirty) setAsk({ kind: 'leave', to: id }); else setSel(id) }
  const add = (from?: PrintLayout) => run('', async () => {
    const name = from ? `${from.name} copy` : 'new layout'
    const id = freshId(name, all.map(l => l.id), 'layout')
    const src: PrintLayout = from ?? { id, name, size: '4x6', photosPerSheet: 1, showLogo: true, qrCode: false }
    const { template: _t, windows: _w, wide: _d, ...rest } = src
    await window.booth.library.saveLayout(tidy({ ...rest, id, name }))
    layouts.reload(); setSel(id); toast(from?.template ? 'copied, without the artwork: add artwork to the copy if it needs some' : from ? 'copied' : 'a new layout is made. change it on the right.')
  })
  const save = () => run('saving…', async () => {
    if (!check) return
    if (!check.ok) { toast(Object.values(check.errors)[0] ?? 'something is not right yet', true); return }
    await window.booth.library.saveLayout(check.layout)
    setDraft(structuredClone(check.layout)); layouts.reload(); toast('the layout is saved')
  })
  const remove = () => run('deleting…', async () => {
    if (!base) return
    const other = all.find(l => l.id !== base.id)
    if (onBooth && other) await st.save(f => ({ ...f, defaultLayoutId: other.id }))
    await window.booth.library.deleteLayout(base.id)
    setAsk(null); setSel(undefined); layouts.reload(); toast(`“${base.name.toLowerCase()}” is deleted`)
  })
  const useOnBooth = () => run('', async () => { if (!base) return; await st.save(f => ({ ...f, defaultLayoutId: base.id })); toast(`the booth now prints with “${base.name.toLowerCase()}”`) })
  const addArtwork = (f: File) => run('reading the artwork…', async () => {
    if (!base || !draft) return
    const url = await fileToDataUrl(f), px = await urlPixels(url)
    const windows = detectWindows(px)
    if (!windows.length) { toast('this picture has no see-through places for the photos. the artwork must be a png as big as the print, with see-through windows where the photos go.', true); return }
    const template = await window.booth.library.saveAsset('template', base.id, url)
    const extra = { template, windows, ...(px.width > px.height ? { wide: true } : {}) }
    const { wide: _a, ...saved } = base, { wide: _b, ...mine } = draft
    await window.booth.library.saveLayout(tidy({ ...saved, ...extra }))   // kept at once: the older artwork file is gone from the disk now
    forgetPixels(template); layouts.reload(); setDraft({ ...mine, ...extra })
    toast(`the artwork is saved. ${windows.length === 1 ? 'one photo shows' : `${windows.length} windows show`} through it.`)
  })
  const dropArtwork = () => setDraft(d => { if (!d) return d; const { template: _t, windows: _w, wide: _d, ...rest } = d; return rest })
  const addLogo = (f: File) => run('saving the logo…', async () => {
    const file = await window.booth.library.saveAsset('logo', 'venue', await fileToDataUrl(f))
    await st.save(x => ({ ...x, brand: { ...x.brand, logoFile: file } })); toast('your logo is on every print now')
  })
  const dropLogo = () => run('', async () => { await st.save(x => { const { logoFile: _l, ...brand } = x.brand; return { ...x, brand } }); toast('prints carry the imagine logo again') })
  const filePick = (label: string, on: (f: File) => void, accept = 'image/png') => (
    <span className={`ad-btn ghost sm ad-file${busy ? ' off' : ''}`}>{label}
      <input type="file" accept={accept} disabled={!!busy} aria-label={label} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) on(f) }} />
    </span>
  )
  const foot: FooterMode = draft ? footerMode(draft) : 'venue'
  const other = base && all.find(l => l.id !== base.id)

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>print layouts</h2><p>what goes on the paper around the photo. the booth prints with one layout at a time. the picture on the right is the real print, made the same way.</p></div></div>
      {layouts.error && <p className="ad-banner bad" role="alert">the layouts could not be read. {layouts.error}</p>}
      <div className="ad-ly">
        <aside className="ad-card" aria-label="layouts">
          <nav className="ad-stack" style={{ gap: 4 }} aria-label="layouts">
            {all.map(l => (
              <button key={l.id} type="button" className="ad-lyitem" aria-current={l.id === base?.id} onClick={() => pick(l.id)}>
                {l.name}<small>{s?.defaultLayoutId === l.id && <span className="ad-now"><i aria-hidden />on the booth now</span>}<span>{layoutLine(l)}</span></small>
              </button>
            ))}
          </nav>
          <div className="ad-row tight">
            <button type="button" className="ad-btn ghost sm" onClick={() => add()} disabled={!!busy || dirty}>new layout</button>
            <button type="button" className="ad-btn ghost sm" onClick={() => base && add(base)} disabled={!!busy || dirty || !base}>copy this one</button>
          </div>
        </aside>

        {draft && base ? (
          <section className="ad-card" aria-label={`the layout ${base.name}`}>
            <div className="ad-row">
              <h3 style={{ flex: 1, font: '700 17px/1.25 var(--im-font)' }}>{base.name}</h3>
              {dirty ? <Unsaved /> : onBooth ? <span className="ad-chip ok"><b aria-hidden />the booth prints with this one</span> : <button type="button" className="ad-btn sm" onClick={useOnBooth} disabled={!!busy || !s}>use this layout on the booth</button>}
            </div>
            <div className="ad-fields">
              <Field label="name" error={check?.errors.name}><input type="text" value={draft.name} maxLength={60} aria-invalid={!!check?.errors.name || undefined} onChange={e => edit({ name: e.target.value })} /></Field>
              <Field label="paper" hint="the printer must have this paper in it.">
                <select value={draft.size} onChange={e => edit({ size: e.target.value as PrintSize })}>{PAPER_SIZES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
              </Field>
            </div>
            {art ? (
              <p className="ad-banner plain"><span>this layout uses <b>your own artwork</b> with {count(draft.windows!.length, 'window')}. the logo and the words come from the artwork. the ticket number prints small in a corner, and the code for the guest’s phone prints only where the artwork has a small square window for it.</span></p>
            ) : (
              <>
                <div className="ad-row sp"><span className="ad-note">photos on a sheet</span><Seg<'1' | '2' | '3' | '4'> label="photos on a sheet" value={String(draft.photosPerSheet) as '1'} options={['1', '2', '3', '4'] as const} onChange={v => edit({ photosPerSheet: Number(v) as 1 | 2 | 3 | 4 })} /></div>
                <div className="ad-row sp"><span className="ad-note">the photo</span><Seg<'card' | 'full'> label="how the photo sits on the paper" value={draft.style === 'full' ? 'full' : 'card'} options={['card', 'full'] as const} names={{ card: 'has a paper border', full: 'runs to the edge' }} onChange={v => edit({ style: v })} /></div>
                <div className="ad-row">
                  <label className="ad-row tight ad-note"><input type="color" value={draft.paper ?? '#ffffff'} onChange={e => edit({ paper: e.target.value })} aria-label="colour of the paper border" />paper colour</label>
                  <label className="ad-row tight ad-note"><input type="color" value={draft.ink ?? '#181818'} onChange={e => edit({ ink: e.target.value })} aria-label="colour of the words" />colour of the words</label>
                  {draft.ink && <button type="button" className="ad-link" onClick={() => edit({ ink: undefined })}>choose it for me</button>}
                </div>
                <Toggle checked={draft.showLogo} onChange={v => edit({ showLogo: v })} label="print the logo" hint={s?.brand?.logoFile ? 'your own logo, on every layout.' : 'the imagine logo, unless you add your own.'} />
                {draft.showLogo && <div className="ad-row tight">{filePick(s?.brand?.logoFile ? 'use another logo…' : 'use your own logo (png)…', addLogo, 'image/png,image/jpeg')}{s?.brand?.logoFile && <button type="button" className="ad-link" onClick={dropLogo} disabled={!!busy}>back to the imagine logo</button>}</div>}
                <div className="ad-row sp"><span className="ad-note">words under the photo</span><Seg<FooterMode> label="words under the photo" value={foot} options={['venue', 'own', 'none'] as const} names={{ venue: 'the venue’s name', own: 'my own words', none: 'none' }} onChange={v => edit({ footerText: v === 'venue' ? undefined : v === 'none' ? '' : (draft.footerText || s?.venueName || 'thank you for visiting') })} /></div>
                {foot === 'own' && <Field label="the words"><input type="text" value={draft.footerText ?? ''} maxLength={80} onChange={e => edit({ footerText: e.target.value })} /></Field>}
                {foot === 'venue' && <p className="ad-note">prints “{s?.venueName || 'the venue’s name'}”. change it in <GoLink to="settings">settings</GoLink>.</p>}
              </>
            )}
            <Toggle checked={draft.showTicket !== false} onChange={v => edit({ showTicket: v })} label="print the ticket number" hint="only when staff run the booth: it matches the number they call out." />
            <Toggle checked={draft.qrCode} onChange={v => edit({ qrCode: v })} label="code for the guest’s phone" hint={s?.share?.enabled ? 'a square code guests scan to get their photo.' : 'a square code guests scan to get their photo. it only prints when sharing is switched on, and it is off now.'} />
            <details className="ad-details" open={art}>
              <summary>your own artwork{art ? ' (in use)' : ''}</summary>
              <p className="ad-note">a designer can make the whole print: a png as big as the paper, with see-through windows where the photos go. the booth finds the windows by itself. the artwork is saved as soon as you add it.</p>
              <div className="ad-row tight">{filePick(art ? 'use other artwork (png)…' : 'add artwork (png)…', addArtwork)}{art && <button type="button" className="ad-link" onClick={dropArtwork}>stop using the artwork</button>}</div>
            </details>
            <div className="ad-row">
              <button type="button" className="ad-btn primary" onClick={save} disabled={!dirty || !!busy}>{busy === 'saving…' ? busy : 'save this layout'}</button>
              <button type="button" className="ad-btn ghost" onClick={() => setDraft(structuredClone(base))} disabled={!dirty || !!busy}>undo changes</button>
              <span className="sp" />
              <button type="button" className="ad-btn danger sm" onClick={() => setAsk({ kind: 'delete' })} disabled={!!busy || all.length < 2} title={all.length < 2 ? 'the booth needs at least one layout' : undefined}>delete…</button>
            </div>
          </section>
        ) : <p className="ad-note">{layouts.loading ? 'reading the layouts…' : 'there is no layout yet. make one with “new layout”.'}</p>}

        <figure className="ad-sheet" style={{ margin: 0 }}>
          <canvas ref={canvas} role="img" aria-label={draft ? `the print with the layout ${draft.name}` : 'the print'} />
          <figcaption className="ad-note" role="status">{shown === 'ok' ? `the print${scene ? `, on the scene “${scene.name.toLowerCase()}”` : ''}. the people are drawn.${dirty ? ' not saved yet.' : ''}` : shown === 'drawing' ? 'making the print…' : `the print could not be made. ${shown}`}</figcaption>
        </figure>
      </div>
      {ask?.kind === 'leave' && <Confirm title="leave without saving?" body="the changes to this layout are not saved yet. if you leave now they are lost." yes="leave without saving" no="stay here" onNo={() => setAsk(null)} onYes={() => { const to = ask.to; setAsk(null); setSel(to) }} />}
      {ask?.kind === 'delete' && base && <Confirm title={`delete the layout “${base.name.toLowerCase()}”?`} yes="delete for good" busy={!!busy} onNo={() => setAsk(null)} onYes={remove}
        body={`this cannot be undone.${base.template ? ' its artwork file is deleted too.' : ''}${onBooth && other ? ` the booth prints with it now: it will print with “${other.name.toLowerCase()}” instead.` : ''} photos already printed are not changed.`} />}
      {toastNode}
    </div>
  )
}
