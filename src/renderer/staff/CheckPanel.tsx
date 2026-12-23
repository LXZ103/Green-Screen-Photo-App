// The booth check: everything staff look at before the first guest, on one screen. Each line says how it is and offers the one thing that fixes it.
import { useEffect, useState, type ReactNode } from 'react'
import { DEFAULT_PAPER, type CameraDevice, type PrinterDevice, type VenueSettings } from '../../shared/types'
import { GENERAL_EXHIBIT } from '../../shared/exhibits'
import { cleanError, printerSentence } from '../../shared/friendly'
import { lightingInUse, lightingPatch } from '../../shared/lighting'
import { webcamName, type BoothCamera } from '../kiosk/useCamera'
import { isWebDemo } from '../keying/aiBridge'
import { Icon, type IconName } from '../theme/Icon'
import { Modal } from './Panels'
import type { Config, Item } from './pipeline'
import type { BoothHealth } from './useBoothHealth'
import type { Health } from './staffLogic'

type Light = 'ok' | 'warn' | 'bad' | 'off'
function Row({ icon, light, title, text, children }: { icon: IconName; light: Light; title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <section className={`st-ck lvl-${light}`} aria-label={title}>
      <span className="st-ck-icon"><Icon name={icon} size={22} /><i aria-hidden="true" /></span>
      <div className="st-ck-main"><h3>{title}</h3><p>{text}</p>{children && <div className="st-ck-do">{children}</div>}</div>
    </section>
  )
}
function Pick({ label, value, onChange, options }: { label: string; value: string; onChange(v: string): void; options: [string, string][] }) {
  return (
    <label className="st-pick"><span>{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
    </label>
  )
}

export interface CheckProps {
  cfg: Config; camera: BoothCamera; health: BoothHealth; green: Health | null; displayOpen: boolean
  test?: Item; onTest(): void; testing: boolean
  save(p: Partial<VenueSettings>): Promise<void>
  onExhibit(id: string): void; onDisplay(): void; onClose(): void
}

export function CheckPanel({ cfg, camera, health, green, displayOpen, test, onTest, testing, save, onExhibit, onDisplay, onClose }: CheckProps) {
  const [cams, setCams] = useState<CameraDevice[]>([])
  const [printers, setPrinters] = useState<PrinterDevice[]>([])
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const s = cfg.settings, demo = isWebDemo()
  useEffect(() => {
    let dead = false
    const look = () => {
      window.booth.camera.list().then(l => { if (!dead) setCams(l) }).catch(() => {})
      window.booth.printer.list().then(l => { if (!dead) setPrinters(l) }).catch(() => {})
    }
    look(); const t = window.setInterval(look, 6000)
    return () => { dead = true; window.clearInterval(t) }
  }, [])

  const tethered = cams.filter(c => c.kind !== 'webcam')
  const camId = s.cameraId && !s.cameraId.startsWith('webcam') ? s.cameraId : 'webcam'
  const camOptions: [string, string][] = [['webcam', 'the webcam'], ...tethered.map(c => [c.id, c.label.toLowerCase()] as [string, string])]
  if (!camOptions.some(([id]) => id === camId)) camOptions.push([camId, `${camera.label} (not found)`])
  const web = camera.webcams.filter(w => w.deviceId || w.label)
  const webOptions: [string, string][] = [['', 'choose for me'], ...web.map(w => [w.deviceId, webcamName(w.label)] as [string, string])]
  if (s.webcam?.deviceId && !webOptions.some(([id]) => id === s.webcam!.deviceId)) webOptions.push([s.webcam.deviceId, `${webcamName(s.webcam.label)} (not plugged in)`])
  const pickWeb = (id: string) => { const w = web.find(x => x.deviceId === id); void save({ webcam: w ? { deviceId: w.deviceId, label: w.label } : undefined }) }

  const pr = health.printer, printerLight: Light = !pr ? 'off' : pr.state === 'ready' || pr.state === 'busy' || pr.state === 'unknown' ? 'ok' : pr.state === 'pdf' ? 'warn' : 'bad'
  const printerText = !pr ? 'looking for the printer…' : printerSentence(pr)
  const paper = health.paper
  const testPage = async () => {
    setSending(true); setNote(null)
    try { const r = await window.booth.printer.testPage(); setNote({ ok: true, text: r.virtual ? 'no printer is chosen, so the test page was saved as a pdf.' : `test page sent to ${r.printer.toLowerCase()}. it should fill the paper to all four edges.` }) }
    catch (e) { setNote({ ok: false, text: cleanError(e) }) } finally { setSending(false); health.refresh() }
  }
  const newRoll = (capacity: number) => void save({ paper: { ...(paper ?? DEFAULT_PAPER), capacity, left: capacity } }).then(health.refresh)
  const free = health.info?.freeGb, exhibits = cfg.exhibits ?? []

  const cameraLight: Light = camera.state === 'ready' ? (camera.hint ? 'warn' : 'ok') : camera.state === 'problem' ? 'bad' : 'off'
  const greenLight: Light = !green ? 'off' : green.level === 'good' ? 'ok' : green.level
  const paperLight: Light = !paper ? 'off' : paper.left <= 0 ? 'bad' : paper.left <= paper.warnAt ? 'warn' : 'ok'
  const spaceLight: Light = free === undefined ? 'off' : free < 2 ? 'bad' : free < 10 ? 'warn' : 'ok'
  const lights = [cameraLight, printerLight, greenLight, paperLight, spaceLight]
  const bad = lights.filter(l => l === 'bad').length, soon = lights.filter(l => l === 'warn').length
  const verdict = bad ? `${bad} ${bad === 1 ? 'thing needs' : 'things need'} a hand first` : soon ? `you can start. ${soon} ${soon === 1 ? 'thing' : 'things'} to look at when there is a quiet moment` : 'everything looks good'
  return (
    <Modal wide title="booth check" onClose={onClose}
      foot={<><span className="st-dim">{verdict}</span><button className="st-btn" onClick={onClose}><Icon name="check" size={18} /> {bad ? 'close' : 'start'}</button></>}>
      <div className="st-cks">
        <Row icon="camera" title="camera" light={cameraLight}
          text={camera.message ?? camera.hint ?? (camera.state === 'ready' ? `${camera.label} is ready.` : `looking for ${camera.label}…`)}>
          <Pick label="takes the photos" value={camId} options={camOptions} onChange={id => void save({ cameraId: id === 'webcam' ? undefined : id })} />
          {(camera.takes === 'webcam' || (s.preview ?? 'auto') !== 'none') && !demo && <Pick label={camera.takes === 'webcam' ? 'webcam' : 'webcam for the live picture'} value={s.webcam?.deviceId ?? ''} options={webOptions} onChange={pickWeb} />}
          {camera.takes === 'camera' && <Pick label="live picture" value={s.preview ?? 'auto'} options={[['auto', 'best available'], ['camera', 'from the camera'], ['webcam', 'from the webcam'], ['none', 'none']]} onChange={v => void save({ preview: v as VenueSettings['preview'] })} />}
          <Pick label="mounted" value={String(s.turn ?? 0)} options={[['0', 'level'], ['90', 'on its side, turn right'], ['270', 'on its side, turn left']]} onChange={v => void save({ turn: Number(v) as VenueSettings['turn'] })} />
          {camera.state === 'problem' && <button className="st-btn ghost sm" onClick={camera.retry}>try again</button>}
        </Row>

        <Row icon="sun" title="green screen" light={greenLight} text={green?.text ?? (camera.stream ? 'measuring the light…' : 'needs a live picture first.')}>
          {!!s.keyProfiles?.length && <Pick label="lighting" value={lightingInUse(s.key, s.keyProfiles)} options={[['', 'as it is now'], ...s.keyProfiles.map(k => [k.id, k.name] as [string, string])]}
            onChange={id => { const k = s.keyProfiles!.find(x => x.id === id); if (k) void save(lightingPatch(k)) }} />}
        </Row>

        <Row icon="image" title="test photo" light={test ? (test.failed ? 'bad' : test.thumb ? 'ok' : 'off') : 'off'}
          text={test?.failed ? test.failed.msg : test?.thumb ? 'look at the hair and the shoes, and that no green is left at the edges.' : 'have a colleague stand on the green. it is thrown away afterwards.'}>
          <button className="st-btn ghost sm" onClick={onTest} disabled={testing || camera.state !== 'ready' || (!!test && !test.thumb && !test.failed)}><Icon name="camera" size={18} /> {testing ? 'hold still…' : test ? 'take another' : 'take a test photo'}</button>
          {test && !test.failed && <span className="st-ck-photo">{test.thumb ? <img src={test.thumb} alt="the test photo" /> : <i className="st-spin big" />}</span>}
        </Row>

        <Row icon="printer" title="printer" light={printerLight} text={printerText}>
          <Pick label="prints on" value={s.printerName ?? ''} options={[['', demo ? 'demo printer' : 'no printer, save as pdf'], ...printers.map(p => [p.name, (p.displayName || p.name).toLowerCase()] as [string, string]), ...(s.printerName && !printers.some(p => p.name === s.printerName) ? [[s.printerName, `${s.printerName.toLowerCase()} (not found)`] as [string, string]] : [])]}
            onChange={v => void save({ printerName: v || undefined }).then(health.refresh)} />
          <button className="st-btn ghost sm" onClick={() => void testPage()} disabled={sending}><Icon name="printer" size={18} /> {sending ? 'sending…' : 'print a test page'}</button>
          {note && <p className={note.ok ? 'st-ok' : 'st-err'} role="status">{note.text}</p>}
        </Row>

        <Row icon="frame" title="paper" light={paperLight}
          text={paper ? <>about <b>{paper.left}</b> of {paper.capacity} prints left on this roll.</> : 'not counted. switch it on and the booth warns you before a roll runs out.'}>
          {paper ? <>
            <label className="st-pick num"><span>prints per roll</span><input type="number" min={1} max={2000} defaultValue={paper.capacity} key={paper.capacity} onBlur={e => { const n = Math.round(Number(e.target.value)); if (n > 0 && n <= 2000 && n !== paper.capacity) void save({ paper: { ...paper, capacity: n, left: Math.min(paper.left, n) } }).then(health.refresh) }} /></label>
            <button className="st-btn ghost sm" onClick={() => newRoll(paper.capacity)}>a new roll is in</button>
            <button className="st-link" onClick={() => void save({ paper: undefined }).then(health.refresh)}>stop counting</button>
          </> : <button className="st-btn ghost sm" onClick={() => newRoll(DEFAULT_PAPER.capacity)}>count prints</button>}
        </Row>

        <Row icon="monitor" title="guest screen" light={displayOpen ? 'ok' : 'off'} text={displayOpen ? 'open. guests see themselves, the countdown and their finished photo.' : (health.info?.screens ?? 1) > 1 ? 'a second screen is connected but not in use.' : 'optional. plug in a second screen and guests can see themselves.'}>
          {!displayOpen && <button className="st-btn ghost sm" onClick={onDisplay}>open the guest screen</button>}
        </Row>

        {exhibits.length > 1 && <Row icon="folder" title="exhibit" light="ok" text={`${cfg.scenes.length} ${cfg.scenes.length === 1 ? 'scene' : 'scenes'} to choose from.`}>
          <Pick label="showing" value={s.activeExhibitId || GENERAL_EXHIBIT.id} options={exhibits.map(x => [x.id, x.name])} onChange={onExhibit} />
        </Row>}

        {!demo && <Row icon="computer" title="this computer" light={spaceLight}
          text={<>{free === undefined ? 'free space is unknown.' : `${free < 10 ? free.toFixed(1) : Math.round(free)} gb free. ${free < 2 ? 'delete old photos or files before you start.' : ''}`}
            {health.uploads && health.uploads.pending > 0 ? ` ${health.uploads.pending} ${health.uploads.pending === 1 ? 'photo is' : 'photos are'} waiting to go online.` : ''}</>}>
          <button className="st-link" onClick={() => void window.booth.system.openFolder('photos').catch(e => setNote({ ok: false, text: cleanError(e) }))}>open the photo folder</button>
        </Row>}
      </div>
    </Modal>
  )
}
