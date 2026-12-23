// Camera, printer, paper, guest screen and this computer: what the booth really knows about each (same words and lights as the
// staff console's booth check), and the choices that belong to them. Everything here is saved the moment it is changed.
import React, { useEffect, useRef, useState } from 'react'
import { Confirm, LiveVideo, Pick, sayError, StatusRow, Toggle, useSettings, useToast } from '../ui'
import { cameraLine, paperLine, printerLine, screenLine, spaceLine, type AdminSettings } from '../helpers'
import { useCamera, webcamName } from '../../kiosk/useCamera'
import { grabFrame } from '../../kiosk/imaging'
import { useBoothHealth } from '../../staff/useBoothHealth'
import { cleanError } from '../../../shared/friendly'
import { Icon } from '../../theme/Icon'
import { DEFAULT_PAPER, type CameraDevice, type PrinterDevice, type SystemFolder, type VenueSettings } from '../../../shared/types'

type Ask = { title: string; body: React.ReactNode; yes: string; danger?: boolean; run(): void | Promise<void> }

export default function Hardware() {
  // read again every few seconds: the booth counts the paper down by itself while this page is open
  const st = useSettings(5000), s = st.saved
  const camera = useCamera(!!s, { webcam: s?.webcam, preview: s?.preview, turn: s?.turn })
  const health = useBoothHealth(true)
  const [cams, setCams] = useState<CameraDevice[]>([])
  const [printers, setPrinters] = useState<PrinterDevice[]>([])
  const [toast, toastNode] = useToast()
  const [ask, setAsk] = useState<Ask | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [shot, setShot] = useState<{ url?: string; ms?: number; error?: string; busy?: boolean } | null>(null)
  const [auto, setAuto] = useState<{ on: boolean; note?: string }>()
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    let dead = false
    const look = () => {
      window.booth.camera.list().then(l => { if (!dead) setCams(l) }).catch(() => {})
      window.booth.printer.list().then(l => { if (!dead) setPrinters(l) }).catch(() => {})
    }
    look(); const t = window.setInterval(look, 6000)
    window.booth.system.autoStart().then(on => { if (!dead) setAuto({ on }) }).catch(() => {})
    return () => { dead = true; window.clearInterval(t) }
  }, [])

  const save = (p: Partial<AdminSettings>) => st.save(f => ({ ...f, ...p })).then(() => health.refresh()).catch(sayError(toast))
  if (!s) return <div className="ad-page"><p className="ad-muted" role="status">{st.error ?? 'reading the settings…'}</p></div>

  // ─── camera ───
  const cam = cameraLine(camera)
  const tethered = cams.filter(c => c.kind !== 'webcam')
  const camId = s.cameraId && !s.cameraId.startsWith('webcam') ? s.cameraId : 'webcam'
  const camOptions: [string, string][] = [['webcam', 'the webcam'], ...tethered.map(c => [c.id, c.label.toLowerCase()] as [string, string])]
  if (!camOptions.some(([id]) => id === camId)) camOptions.push([camId, `${camera.label} (not found)`])
  const web = camera.webcams.filter(w => w.deviceId || w.label)
  const webOptions: [string, string][] = [['', 'choose for me'], ...web.map(w => [w.deviceId, webcamName(w.label)] as [string, string])]
  if (s.webcam?.deviceId && !webOptions.some(([id]) => id === s.webcam!.deviceId)) webOptions.push([s.webcam.deviceId, `${webcamName(s.webcam.label)} (not plugged in)`])
  const pickWeb = (id: string) => { const w = web.find(x => x.deviceId === id); void save({ webcam: w ? { deviceId: w.deviceId, label: w.label } : undefined }) }
  const preview = s.preview ?? 'auto'
  const folderPath = health.info?.hotFolder

  const testPhoto = async () => {
    setShot({ busy: true })
    const t0 = performance.now()
    try {
      let url: string
      if (camera.takes === 'webcam') {
        const v = video.current
        if (!v || !camera.stream || !v.videoWidth) throw new Error('there is no live picture to take a photo from yet.')
        url = grabFrame(v)
      } else url = await window.booth.camera.capture()
      setShot({ url, ms: Math.round(performance.now() - t0) })
    } catch (e) { setShot({ error: cleanError(e) }) }
  }
  const chooseFolder = async () => {
    try { const dir = await window.booth.system.pickFolder('choose the folder your camera software saves photos into'); if (dir) await save({ hotFolder: dir }) } catch (e) { toast(cleanError(e), true) }
  }
  const open = (which: SystemFolder) => void window.booth.system.openFolder(which).catch(sayError(toast))

  // ─── printer and paper ───
  const pr = printerLine(health.printer), paper = s.paper, paperSays = paperLine(paper)
  const realPrinter = !!s.printerName
  const sendTestPage = async () => {
    setSending(true); setNote(null)
    try {
      const r = await window.booth.printer.testPage()
      setNote({ ok: true, text: r.virtual ? 'no printer is chosen, so the test page was saved as a pdf. no paper was used.' : `test page sent to ${r.printer.toLowerCase()}. it should fill the paper to all four edges.` })
    } catch (e) { setNote({ ok: false, text: cleanError(e) }) } finally { setSending(false); health.refresh() }
  }
  const testPage = () => {
    if (!realPrinter) { void sendTestPage(); return }
    setAsk({
      title: 'print a real test page?', yes: 'print one page', danger: false,
      body: <><p>this prints one page on <b>{(health.printer?.label ?? s.printerName ?? 'the printer').toLowerCase()}</b> and uses one sheet of paper{paper ? ', which the paper counter counts too' : ''}.</p><p>a print cannot be taken back once it is sent.</p></>,
      run: sendTestPage
    })
  }
  const setCapacity = (v: string) => { const n = Math.round(Number(v)); if (paper && n > 0 && n <= 2000 && n !== paper.capacity) void save({ paper: { ...paper, capacity: n, left: Math.min(paper.left, n), warnAt: Math.min(paper.warnAt, n) } }) }
  const setWarnAt = (v: string) => { const n = Math.round(Number(v)); if (paper && v !== '' && n >= 0 && n <= paper.capacity && n !== paper.warnAt) void save({ paper: { ...paper, warnAt: n } }) }
  const newRoll = () => paper && setAsk({
    title: 'a new roll is in?', yes: 'yes, start a full roll', danger: false,
    body: `the count goes back to ${paper.capacity} of ${paper.capacity}. the count so far (about ${paper.left} left) is forgotten and cannot be brought back.`,
    run: () => save({ paper: { ...paper, left: paper.capacity } })
  })
  const stopCounting = () => paper && setAsk({
    title: 'stop counting paper?', yes: 'stop counting',
    body: `the booth forgets how much is left on this roll (about ${paper.left}) and no longer warns before it runs out. you can switch counting on again later, but it starts from a full roll.`,
    run: () => save({ paper: undefined })
  })

  // ─── guest screen, this computer ───
  const screen = screenLine(!!health.info?.displayOpen, health.info?.screens)
  const space = spaceLine(health.info?.freeGb, health.uploads?.pending)
  const setAutoStart = async (on: boolean) => {
    try {
      const now = await window.booth.system.autoStart(on)
      setAuto({ on: now, note: now === on ? undefined : 'this could not be switched on. it only works in the installed booth app, not in a copy that is run for testing.' })
    } catch (e) { toast(cleanError(e), true) }
  }

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>hardware</h2><p>what the booth knows right now, in the same words as the booth check on the staff screen. a choice here is saved the moment you make it.</p></div></div>

      <div className="ad-cols wide">
        <div className="ad-stack">
          <StatusRow icon="camera" title="camera" light={cam.light} text={cam.text}>
            <Pick label="takes the photos" value={camId} options={camOptions} onChange={id => void save({ cameraId: id === 'webcam' ? undefined : id })} />
            {(camera.takes === 'webcam' || preview !== 'none') && <Pick label={camera.takes === 'webcam' ? 'webcam' : 'webcam for the live picture'} value={s.webcam?.deviceId ?? ''} options={webOptions} onChange={pickWeb} />}
            {camera.takes === 'camera' && <Pick label="live picture" value={preview} options={[['auto', 'best available'], ['camera', 'from the camera'], ['webcam', 'from the webcam'], ['none', 'none']]} onChange={v => void save({ preview: v as VenueSettings['preview'] })} />}
            <Pick label="mounted" value={String(s.turn ?? 0)} options={[['0', 'level'], ['90', 'on its side, turn right'], ['270', 'on its side, turn left']]} onChange={v => void save({ turn: Number(v) as VenueSettings['turn'] })} />
            {camera.state === 'problem' && <button type="button" className="ad-btn ghost sm" onClick={camera.retry}>try again</button>}
            {camera.folder && (
              <p className="ad-keep">photos are picked up from <b>{folderPath ?? 'the booth’s photo folder'}</b></p>
            )}
            {camera.folder && <>
              <button type="button" className="ad-btn ghost sm" onClick={() => void chooseFolder()}><Icon name="folder" />choose another folder…</button>
              <button type="button" className="ad-link" onClick={() => open('hot')}>open it</button>
              {s.hotFolder && <button type="button" className="ad-link" onClick={() => void save({ hotFolder: undefined })}>use the booth’s own folder</button>}
            </>}
          </StatusRow>

          <section className="ad-card" aria-label="live picture and test photo">
            <header><h3>live picture</h3><p>{camera.takes === 'camera' && preview === 'none' ? 'the live picture is switched off, so there is nothing to show here.' : 'this is what the booth sees right now.'}</p></header>
            <div className="ad-view live">
              <LiveVideo stream={camera.stream} videoRef={video} />
              {!camera.stream && <div className="ad-empty">{camera.message ?? (camera.expectsPicture ? 'waiting for the live picture…' : 'no live picture with this setup. photos still work.')}</div>}
              {camera.stream && <span className="ad-cap">{camera.source === 'camera' ? 'from the camera' : camera.label}</span>}
            </div>
            <div className="ad-row">
              <button type="button" className="ad-btn" onClick={() => void testPhoto()} disabled={shot?.busy || camera.state !== 'ready'}><Icon name="camera" />{shot?.busy ? (camera.folder ? 'waiting for a photo…' : 'hold still…') : shot?.url ? 'take another' : 'take a test photo'}</button>
              <span className="ad-note" style={{ flex: '1 1 200px' }}>{camera.folder ? 'press the shutter on the camera after this. the test photo is only shown here: it is not saved and nothing is printed.' : 'only shown here: it is not saved and nothing is printed.'}</span>
            </div>
            {shot?.error && <p className="ad-bad" role="alert">{shot.error}</p>}
            {shot?.url && <figure style={{ margin: 0 }}>
              <div className="ad-view" style={{ maxHeight: 300 }}><img src={shot.url} alt="the test photo" style={{ maxHeight: 300 }} /></div>
              <figcaption className="ad-note" role="status" style={{ marginTop: 6 }}>{camera.takes === 'webcam' ? 'taken from the live picture.' : `the photo arrived after ${((shot.ms ?? 0) / 1000).toFixed(1)} seconds.${(shot.ms ?? 0) > 3000 && !camera.folder ? ' that is slow for a line of guests: see “the camera is slow” below.' : ''}`}</figcaption>
            </figure>}
          </section>
        </div>

        <div className="ad-stack">
          <StatusRow icon="printer" title="printer" light={pr.light} text={pr.text}>
            <Pick label="prints on" value={s.printerName ?? ''} options={[['', 'no printer, save as pdf'], ...printers.map(p => [p.name, (p.displayName || p.name).toLowerCase()] as [string, string]), ...(s.printerName && !printers.some(p => p.name === s.printerName) ? [[s.printerName, `${s.printerName.toLowerCase()} (not found)`] as [string, string]] : [])]}
              onChange={v => { setNote(null); void save({ printerName: v || undefined }) }} />
            <button type="button" className="ad-btn ghost sm" onClick={testPage} disabled={sending}><Icon name="printer" />{sending ? 'sending…' : realPrinter ? 'print a test page…' : 'save a test page as a pdf'}</button>
            <span className="ad-note">{realPrinter ? 'uses one sheet of paper. you are asked first.' : 'uses no paper.'}</span>
            {note && <p className={note.ok ? 'ad-ok' : 'ad-bad'} role="status">{note.text}</p>}
          </StatusRow>

          <StatusRow icon="frame" title="paper" light={paperSays.light} text={paper ? <>about <b>{paper.left}</b> of {paper.capacity} prints left on this roll.</> : paperSays.text}>
            {paper ? <>
              <label className="ad-pick num"><span>prints per roll</span><input type="number" min={1} max={2000} defaultValue={paper.capacity} key={`c${paper.capacity}`} onBlur={e => setCapacity(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} /></label>
              <label className="ad-pick num"><span>warn when this many are left</span><input type="number" min={0} max={paper.capacity} defaultValue={paper.warnAt} key={`w${paper.warnAt}`} onBlur={e => setWarnAt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} /></label>
              <button type="button" className="ad-btn ghost sm" onClick={newRoll}>a new roll is in…</button>
              <button type="button" className="ad-link" onClick={stopCounting}>stop counting…</button>
              <p>the booth counts down by itself with every real print, a real test page included. prints saved as a pdf are not counted.</p>
            </> : <button type="button" className="ad-btn ghost sm" onClick={() => void save({ paper: { ...DEFAULT_PAPER } })}>count prints</button>}
          </StatusRow>

          <StatusRow icon="monitor" title="guest screen" light={screen.light} text={screen.text}>
            <div className="ad-stack" style={{ flex: '1 1 100%', gap: 2 }}>
              <Toggle checked={s.autoDisplay !== false} onChange={v => void save({ autoDisplay: v })} label="open it by itself when a second screen is plugged in" hint={s.mode === 'kiosk' ? 'not used in self-serve mode: guests look at the booth’s own screen.' : 'takes effect the next time the booth starts.'} />
              <Toggle checked={s.showResult !== false} onChange={v => void save({ showResult: v })} label="show the finished photo for a few seconds" />
              <Toggle checked={!!s.mirrorDisplay} onChange={v => void save({ mirrorDisplay: v })} label="flip it like a mirror" hint="words in a scene then read backwards on the guest screen. the photo itself is never flipped." />
            </div>
            <p>the screen itself is opened from the staff screen: booth check, “open the guest screen”.</p>
          </StatusRow>

          <StatusRow icon="computer" title="this computer" light={space.light} text={space.text}>
            <div className="ad-stack" style={{ flex: '1 1 100%', gap: 2 }}>
              <Toggle checked={!!auto?.on} disabled={!auto} onChange={v => void setAutoStart(v)} label="start the booth when this computer starts" />
              {auto?.note && <p className="ad-warn" role="status">{auto.note}</p>}
            </div>
            <button type="button" className="ad-link" onClick={() => open('photos')}>open the photo folder</button>
            <button type="button" className="ad-link" onClick={() => open('prints')}>prints saved as pdf</button>
            <button type="button" className="ad-link" onClick={() => open('logs')}>the booth’s log files</button>
            {health.info && <p className="ad-keep">imagine booth {health.info.version} · {health.info.screens === 1 ? '1 screen' : `${health.info.screens} screens`} · everything is kept in {health.info.dataDir}</p>}
          </StatusRow>
        </div>
      </div>

      <section className="ad-card">
        <header><h3>if something does not work</h3></header>
        <div className="ad-cols">
          <details className="ad-details"><summary>the camera is not in the list</summary><ul className="ad-tips">
            <li>use the cable that came with the camera, plugged straight into the computer, and switch the camera on.</li>
            <li>close other programs that use the camera (the camera maker’s own software, a photos app). only one program can talk to it at a time.</li>
            <li>the list looks again every few seconds: wait a moment after plugging it in.</li>
            <li>if the camera maker’s software must stay open, let it save photos into a folder and choose “photos from a folder” above.</li>
          </ul></details>
          <details className="ad-details"><summary>the camera is slow</summary><ul className="ad-tips">
            <li>set the camera to save small or medium jpeg pictures, not raw.</li>
            <li>focus by hand once, so it does not hunt for focus on every photo.</li>
            <li>run it from a wall plug so it never goes to sleep.</li>
          </ul></details>
          <details className="ad-details"><summary>the picture is on its side</summary><ul className="ad-tips">
            <li>when the camera is mounted upright, choose “on its side” under “mounted” above. the live picture and the photos are turned for you.</li>
          </ul></details>
          <details className="ad-details"><summary>nothing prints</summary><ul className="ad-tips">
            <li>check that the printer is switched on, has paper and ribbon, and that nothing is stuck in it.</li>
            <li>print a page from another program on this computer. if that fails too, the printer needs setting up on the computer first.</li>
            <li>while no printer is chosen, prints are saved as pdf files so no photo is lost.</li>
          </ul></details>
          <details className="ad-details"><summary>the test page has white edges or is cut off</summary><ul className="ad-tips">
            <li>in the computer’s own printer settings, choose the exact paper size and switch “borderless” on and “fit to page” off.</li>
            <li>the paper in the printer must match the layout’s paper size (layouts page).</li>
          </ul></details>
        </div>
      </section>

      {ask && <Confirm title={ask.title} body={ask.body} yes={ask.yes} danger={ask.danger !== false} onNo={() => setAsk(null)} onYes={() => { const run = ask.run; setAsk(null); void run() }} />}
      {toastNode}
    </div>
  )
}
