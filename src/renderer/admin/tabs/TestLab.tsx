// Test lab: one button that walks through everything a photo goes through (camera, cut-out, scene, print layout, print queue)
// without using paper, and a checklist for the things only a person can judge. A real page is only ever printed from hardware,
// after being asked for in so many words.
import React, { useEffect, useRef, useState } from 'react'
import { subjectBox } from '@core/index'
import { Confirm, GoLink, LiveVideo, sayError, useSettings, useToast } from '../ui'
import { CHECKLIST, buildReportJson, buildReportMarkdown, checklistProgress, cutoutWords, freshSteps, printerLine, stepsToTimings, testVerdict } from '../helpers'
import type { AdminSettings, CheckState, TestStep } from '../helpers'
import { paint, photoPixels, previewSheet, standIn, type Img } from '../preview'
import { download } from '../imgutil'
import { useCamera, type BoothCamera } from '../../kiosk/useCamera'
import { grabFrame, imageDataToDataUrl } from '../../kiosk/imaging'
import { chooseKeyer, keyFrame } from '../../keying/autoKey'
import { kioskEngines } from '../../keying/aiBridge'
import { scenesForExhibit } from '../../../shared/exhibits'
import { cleanError } from '../../../shared/friendly'
import type { PrintJobEvent } from '../../../shared/types'

const LS_C = 'imagine.admin.checks', LS_N = 'imagine.admin.notes', LS_S = 'imagine.admin.boothtest'
const load = <T,>(k: string, d: T): T => { try { return (JSON.parse(localStorage.getItem(k) || 'null') as T) ?? d } catch { return d } }
const store = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* nowhere to keep it */ } }

export interface TestCamera { takes: BoothCamera['takes']; folder: boolean; message?: string; grab(): string | undefined }

/**
 * The booth test. Uses the real camera, the saved green-screen values, the scene and layout guests get, and the real print queue
 * in practice mode: `practice: true` goes through the motions in the main process and never reaches a printer or the paper counter.
 * The test photo is marked as a test and removed again at the end.
 */
export async function runBoothTest(s: AdminSettings, cam: TestCamera, onSteps: (s: TestStep[]) => void): Promise<{ steps: TestStep[]; sheet?: Img }> {
  const steps = freshSteps(), b = window.booth
  const set = (id: string, p: Partial<TestStep>) => { Object.assign(steps.find(x => x.id === id)!, p); onSteps(steps.map(x => ({ ...x }))) }
  /** run one step; whatever it returns is its note and state. a thrown error is a failed step. */
  const step = async (id: string, fn: () => Promise<{ state?: TestStep['state']; note?: string } | void>, running?: string) => {
    set(id, { state: 'run', note: running })
    const t0 = performance.now()
    try { const r = await fn(); set(id, { state: r?.state ?? 'ok', note: r?.note, ms: performance.now() - t0 }) }
    catch (e) { set(id, { state: 'bad', note: cleanError(e), ms: performance.now() - t0 }) }
  }
  let photo: string | undefined, subject: Img | undefined, sheet: Img | undefined, sessionId: string | undefined

  await step('photo', async () => {
    if (cam.takes === 'webcam') {
      photo = cam.grab()
      if (!photo) throw new Error(`${cam.message ?? 'there is no live picture yet.'} the next steps use a drawn group instead.`)
      return { note: 'taken from the live picture, as the booth does with a webcam.' }
    }
    try { photo = await b.camera.capture() } catch (e) { throw new Error(`${cleanError(e)} the next steps use a drawn group instead.`) }
    return { note: 'the camera sent a photo.' }
  }, cam.folder ? 'press the shutter on the camera now…' : undefined)

  if (photo) await step('cutout', async () => {
    // a camera mounted on its side gives photos lying down: put upright as the booth does (a webcam's picture already is)
    const px = await photoPixels(photo!, 1800, cam.takes === 'camera' ? s.turn ?? 0 : 0)
    const r = await keyFrame(px, s.key, kioskEngines())
    subject = r.image
    const w = cutoutWords(s.key.mode, r.engineUsed, r.report?.coverage, s.key.mode === 'auto' ? chooseKeyer('auto', r.report).engine : r.engineUsed)
    if (!subjectBox(r.image)) return { state: 'warn', note: `${w.text} nobody was found in the photo: have someone stand in front of the screen and run the test again.` }
    return { state: w.fine ? 'ok' : 'warn', note: w.text }
  })
  else set('cutout', { state: 'skip', note: 'left out: there was no photo to cut out.' })

  await step('sheet', async () => {
    const [scenes, layouts] = await Promise.all([b.library.scenes(), b.library.layouts()])
    const scene = scenesForExhibit(scenes, s.activeExhibitId)[0]
    const layout = layouts.find(l => l.id === s.defaultLayoutId) ?? layouts[0]
    if (!layout) throw new Error('there is no print layout. add one in layouts.')
    sheet = await previewSheet({ layout, settings: s, scene, subject: subject ?? standIn(), ticket: 'test', withCode: false })
    const used = `layout “${layout.name.toLowerCase()}”${scene ? ` with the scene “${scene.name.toLowerCase()}”` : ''}.`
    if (!scene) return { state: 'warn', note: `${used} no scene is switched on for guests, so a plain backdrop was used: switch one on in scenes.` }
    if (layout.id !== s.defaultLayoutId) return { state: 'warn', note: `${used} the layout saved for the booth is gone, so the first one was used: choose one in layouts.` }
    return { note: used }
  })

  if (sheet) await step('queue', async () => {
    const se = await b.session.start()
    sessionId = se.id
    await b.session.update(se.id, { test: true })
    await b.session.saveComposite(se.id, imageDataToDataUrl(sheet!, 'image/jpeg', 0.9))
    const seen: PrintJobEvent[] = []
    let wake: () => void = () => {}
    const off = b.printer.onStatus(e => { seen.push(e); wake() })
    try {
      const { jobId } = await b.printer.print(se.id, 1, { practice: true, staff: true })
      const end = Date.now() + 10000
      for (;;) {
        const last = seen.filter(e => e.jobId === jobId).find(e => e.status === 'done' || e.status === 'failed' || e.status === 'cancelled')
        if (last) {
          if (last.status !== 'done') throw new Error(last.error ?? 'the practice print did not finish.')
          if (!last.virtual) return { state: 'bad' as const, note: 'this practice print was sent to a real printer. that must never happen: tell whoever looks after the booth.' }
          return { note: 'the booth queued a print and finished it. nothing was sent to a printer and no paper was used.' }
        }
        if (Date.now() > end) throw new Error('the practice print did not finish in 10 seconds.')
        await new Promise<void>(r => { wake = r; window.setTimeout(r, 300) })
      }
    } finally { off() }
  })
  else set('queue', { state: 'skip', note: 'left out: there was no print to queue.' })

  await step('printer', async () => {
    const h = await b.printer.health(), line = printerLine(h)
    if (h.state === 'pdf') return { state: 'warn', note: line.text }
    return { state: line.light === 'ok' ? 'ok' : line.light === 'bad' ? 'bad' : 'warn', note: `${line.text} this test did not print: for a real page, use “print a test page” in hardware (one sheet of paper).` }
  })

  await step('tidy', async () => {
    if (!sessionId) return { note: 'nothing was saved, so there is nothing to throw away.' }
    await b.session.remove(sessionId)
    return { note: 'the test photo is deleted. it never counted in the numbers.' }
  })
  return { steps, sheet }
}

export default function TestLab() {
  const st = useSettings(), s = st.saved
  const camera = useCamera(!!s, { webcam: s?.webcam, preview: s?.preview, turn: s?.turn })
  const video = useRef<HTMLVideoElement>(null), sheetRef = useRef<HTMLCanvasElement>(null)
  const [checks, setChecks] = useState<Record<string, CheckState>>(() => load(LS_C, {}))
  const [notes, setNotes] = useState<Record<string, string>>(() => load(LS_N, {}))
  const [last, setLast] = useState<{ steps: TestStep[]; at?: number }>(() => load(LS_S, { steps: [] }))
  const [running, setRunning] = useState(false)
  const [hasSheet, setHasSheet] = useState(false)
  const [ask, setAsk] = useState(false)
  const [toast, toastNode] = useToast()
  useEffect(() => store(LS_C, checks), [checks])
  useEffect(() => store(LS_N, notes), [notes])

  const run = async () => {
    if (!s) return
    setRunning(true); setHasSheet(false)
    try {
      const r = await runBoothTest(s, {
        takes: camera.takes, folder: camera.folder, message: camera.message,
        grab: () => { const v = video.current; return v && camera.stream && v.videoWidth ? grabFrame(v) : undefined }
      }, steps => setLast({ steps }))
      const done = { steps: r.steps, at: Date.now() }
      setLast(done); store(LS_S, done)
      if (r.sheet) { setHasSheet(true); requestAnimationFrame(() => paint(sheetRef.current, r.sheet!)) }
    } catch (e) { toast(`the test stopped. ${cleanError(e)}`, true) } finally { setRunning(false) }
  }

  const p = checklistProgress(checks)
  const mark = (id: string, v: CheckState) => setChecks(c => ({ ...c, [id]: c[id] === v ? 'unset' : v }))
  const report = () => ({ venue: s?.venueName || 'this venue', when: new Date(), checks, notes, selfTest: stepsToTimings(last.steps) })
  const stamp = new Date().toISOString().slice(0, 10)
  const save = (kind: 'md' | 'json') => { try { kind === 'md' ? download(`imagine-booth-report-${stamp}.md`, buildReportMarkdown(report()), 'text/markdown') : download(`imagine-booth-report-${stamp}.json`, JSON.stringify(buildReportJson(report()), null, 2)) } catch (e) { sayError(toast)(e) } }
  const groups = Array.from(new Set(CHECKLIST.map(c => c.group)))
  const steps = last.steps.length ? last.steps : freshSteps()
  const verdict = last.steps.length && !running ? testVerdict(last.steps) : undefined
  const total = last.steps.filter(x => ['photo', 'cutout', 'sheet'].includes(x.id)).reduce((a, x) => a + (x.ms ?? 0), 0)

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>test lab</h2><p>check the whole booth before guests arrive. nothing on this page prints on paper.</p></div></div>
      <div className="ad-two" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
        <section className="ad-card" aria-label="booth test">
          <header><h3>booth test</h3><p>takes a photo with the booth’s camera, cuts the people out, puts them in the scene guests get, builds the print and sends it through the print queue as a practice print. no paper is used, and the test photo is thrown away afterwards.</p></header>
          <div className="ad-row top" style={{ flexWrap: 'nowrap' }}>
            <div className="ad-view live" style={{ maxHeight: 150, width: 240, flex: 'none' }}>
              <LiveVideo stream={camera.stream} videoRef={video} />
              {!camera.stream && <div className="ad-empty ad-small">{camera.message ?? (camera.expectsPicture ? 'waiting for the live picture…' : 'no live picture with this setup.')}</div>}
            </div>
            <div className="ad-stack">
              <button type="button" className="ad-btn primary" onClick={() => void run()} disabled={running || !s}>{running ? 'testing…' : last.steps.length ? 'run the booth test again' : 'run the booth test'}</button>
              <p className="ad-note">have someone stand in front of the green screen first.{camera.folder ? ' this camera sends photos through a folder: press its shutter when the test asks.' : ''}</p>
            </div>
          </div>
          <ol className="ad-steps" aria-label="steps of the booth test" aria-live="polite">
            {steps.map(x => (
              <li key={x.id} className={x.state === 'warn' ? 'ok' : x.state}>
                <span className="dot" style={x.state === 'warn' ? { background: 'var(--im-warn)' } : undefined} role="img" aria-label={{ wait: 'not run yet', run: 'running', ok: 'worked', warn: 'worked, with something to look at', bad: 'did not work', skip: 'left out' }[x.state]} />
                <span>{x.title}{x.note && <small>{x.note}</small>}</span>
                <span className="ms">{x.ms !== undefined && x.state !== 'skip' ? `${(x.ms / 1000).toFixed(1)} s` : ''}</span>
              </li>
            ))}
          </ol>
          {verdict && <p className={`ad-banner ${verdict.light === 'bad' ? 'bad' : verdict.light === 'ok' ? 'plain' : ''}`} role="status"><span><b>{verdict.text}</b> from the photo to the finished print took {(total / 1000).toFixed(1)} seconds.{last.at ? ` tested ${new Date(last.at).toLocaleString().toLowerCase()}.` : ''}</span></p>}
          {hasSheet && <figure style={{ margin: 0 }}><div className="ad-sheet" style={{ position: 'static' }}><canvas ref={sheetRef} style={{ maxHeight: 300 }} aria-label="the print this test built" /></div><figcaption className="ad-note" style={{ marginTop: 6 }}>the print this test built. it was not printed.</figcaption></figure>}
          <p className="ad-note">to see a real page come out of the printer, go to <GoLink to="hardware">hardware</GoLink> and print a test page. that uses one sheet, and asks first.</p>
        </section>

        <div className="ad-stack">
          <section className="ad-card" aria-label="checklist">
            <header><h3>things only a person can judge</h3><p>tick each one off before the first day with guests. the ticks stay on this computer.</p></header>
            <div className="ad-row"><span className="ad-chip ok"><b aria-hidden />{p.pass} fine</span><span className={`ad-chip ${p.fail ? 'bad' : ''}`}><b aria-hidden />{p.fail} not right</span><span className="ad-chip"><b aria-hidden />{p.open} to do</span></div>
            <div className="ad-bar" role="progressbar" aria-valuenow={p.pass} aria-valuemin={0} aria-valuemax={p.total} aria-label="how much of the checklist is fine"><i style={{ width: `${(p.pass / p.total) * 100}%` }} /></div>
            {groups.map(g => (
              <section key={g} aria-label={g}>
                <h4>{g}</h4>
                {CHECKLIST.filter(c => c.group === g).map(c => (
                  <div key={c.id} className="ad-check">
                    <div>
                      <div>{c.text}</div>
                      {c.hint && <div className="ad-dim ad-small">{c.hint}</div>}
                    </div>
                    <div className="ad-seg" role="group" aria-label={c.text}>
                      <button type="button" aria-pressed={checks[c.id] === 'pass'} onClick={() => mark(c.id, 'pass')}>fine</button>
                      <button type="button" aria-pressed={checks[c.id] === 'fail'} onClick={() => mark(c.id, 'fail')}>not right</button>
                    </div>
                    {checks[c.id] === 'fail' && <input type="text" style={{ gridColumn: '1 / -1' }} placeholder="what went wrong?" aria-label={`what went wrong with: ${c.text}`} value={notes[c.id] ?? ''} onChange={e => setNotes({ ...notes, [c.id]: e.target.value })} />}
                  </div>
                ))}
              </section>
            ))}
          </section>
          <section className="ad-card" aria-label="report">
            <header><h3>report</h3><p>the checklist, your notes and the last booth test as one file, to keep or to send to whoever looks after the booth.</p></header>
            <div className="ad-row">
              <button type="button" className="ad-btn ghost" onClick={() => save('md')}>save the report…</button>
              <button type="button" className="ad-link" onClick={() => save('json')}>save it as data (json)…</button>
              <span className="sp" />
              <button type="button" className="ad-link" onClick={() => setAsk(true)} disabled={p.open === p.total && !Object.keys(notes).length}>clear the checklist…</button>
            </div>
          </section>
        </div>
      </div>
      {ask && <Confirm title="clear the checklist?" body="every tick and every note on this checklist is removed. this cannot be undone. save the report first if you want to keep them." yes="clear the checklist" onNo={() => setAsk(false)} onYes={() => { setChecks({}); setNotes({}); setAsk(false); toast('the checklist is empty again') }} />}
      {toastNode}
    </div>
  )
}
