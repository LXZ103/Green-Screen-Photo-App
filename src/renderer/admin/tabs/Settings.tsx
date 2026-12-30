// Settings: how the booth runs, what it is called, imagination station (the home screen and tickets), what the counter sells, how long
// photos stay, the admin pin, and copying a setup to another booth. The page keeps only the person's own changes and sends just those,
// on top of whatever the booth has by then.
import React, { useEffect, useState } from 'react'
import { Confirm, Field, Group, NumBox, SaveBar, sayError, Seg, Toggle, useSettings, useToast, useUnsaved } from '../ui'
import {
  applyEdits, applyImport, captureKeyLabel, checkDraft, count, CURRENCIES, deletesSooner, draftOk, draftView, editDraft, EXPORT_LEFT_OUT, exportSettingsJson, MAX_PACKAGES, normalizeTicketPrefix,
  pinProblem, savedKeyLine, settingName, ticketsTest, validateSettingsImport, type AdminSettings, type ImportResult, type PackageDraft, type SettingsEdits
} from '../helpers'
import { pingSentence } from '../../../shared/tickets'
import { download } from '../imgutil'
import { money } from '../../staff/staffLogic'
import { cleanError } from '../../../shared/friendly'
import { Icon } from '../../theme/Icon'

const SWATCHES = ['#B80021', '#e0153b', '#d35400', '#0a7d5a', '#1f5fbf', '#6a3fb5']

export default function Settings() {
  const st = useSettings(), saved = st.saved
  const [edits, setEdits] = useState<SettingsEdits>({})
  const [saving, setSaving] = useState(false)
  const [tried, setTried] = useState(false)
  const [toast, toastNode] = useToast()
  const [picking, setPicking] = useState(false)
  const [pin, setPin] = useState({ cur: '', next: '', again: '' })
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; t: string }>()
  const [imp, setImp] = useState<{ name: string; result: ImportResult } | null>(null)
  const [ask, setAsk] = useState<{ title: string; body: React.ReactNode; yes: string; run(): void } | null>(null)
  /** "test the connection": what tickets answered */
  const [conn, setConn] = useState<{ ok: boolean; t: string } | 'asking'>()
  const dirty = Object.keys(edits).length > 0
  useUnsaved(dirty)

  // 'press a key': the next key becomes the one that takes the photo
  useEffect(() => {
    if (!picking || !saved) return
    const on = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation()
      if (e.key === 'Escape') { setPicking(false); return }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
      setEdits(cur => editDraft(saved, cur, { captureKey: e.key })); setPicking(false)
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [picking, saved])

  if (!saved) return <div className="ad-page"><p className="ad-muted" role="status">{st.error ?? 'reading the settings…'}</p></div>
  const d = draftView(saved, edits), errors = checkDraft(d, edits), ok = draftOk(errors)
  const up = (change: SettingsEdits) => setEdits(cur => editDraft(saved, cur, change))
  /** a change to the address or the key: what the last test said is no longer about what is on the page */
  const upTickets = (change: SettingsEdits) => { setConn(undefined); up(change) }
  const hasKey = !!saved.tickets?.deviceToken?.trim()
  const testTickets = async () => {
    const t = ticketsTest(saved, d)
    if (t.problem) { setConn({ ok: false, t: t.problem }); return }
    setConn('asking')
    try {
      const said = await window.booth.tickets.ping(t.draft)
      setConn({ ok: true, t: pingSentence(said) + ('ticketsUrl' in edits || 'ticketsKey' in edits ? ' press “save changes” to keep it.' : '') })
    } catch (e) { setConn({ ok: false, t: cleanError(e) }) }
  }
  const err = (k: keyof typeof errors) => (tried || k === 'captureKey' ? (errors[k] as string | undefined) : undefined)

  const doSave = async () => {
    setSaving(true)
    try { await st.save(fresh => applyEdits(fresh, edits)); setEdits({}); setTried(false); setConn(undefined); toast('saved') }
    catch (e) { toast(`not saved. ${cleanError(e)}`, true) } finally { setSaving(false) }
  }
  const save = () => {
    setTried(true)
    if (!ok) { toast('not saved yet. fix what is marked on this page first.', true); return }
    const next = applyEdits(saved, edits)
    if (('keepForever' in edits || 'keepDays' in edits) && deletesSooner(saved.retentionDays, next.retentionDays)) {
      setAsk({
        title: `delete photos after ${count(next.retentionDays!, 'day')}?`, yes: 'save and delete older photos',
        body: <><p>the pictures of every photo older than {count(next.retentionDays!, 'day')} are deleted from this computer the next time the booth tidies up (when it starts, and once a day).</p><p>deleted pictures cannot be brought back. the counts on the dashboard stay.</p></>,
        run: () => void doSave()
      })
      return
    }
    void doSave()
  }

  const changePin = async () => {
    const problem = pinProblem(saved.adminPin, pin.cur, pin.next, pin.again)
    if (problem) { setPinMsg({ ok: false, t: problem }); return }
    try { await st.save(f => ({ ...f, adminPin: pin.next })); setPin({ cur: '', next: '', again: '' }); setPinMsg({ ok: true, t: 'the pin is changed. use the new one the next time you open admin.' }) }
    catch (e) { setPinMsg({ ok: false, t: `the pin is not changed. ${cleanError(e)}` }) }
  }

  const onFile = async (f: File) => {
    try {
      const raw = JSON.parse(await f.text()) as { brand?: { logoFile?: unknown } }
      const [exhibits, scenes, layouts] = await Promise.all([window.booth.library.exhibits(), window.booth.library.scenes(), window.booth.library.layouts()])
      const logo = typeof raw?.brand?.logoFile === 'string' ? raw.brand.logoFile : ''
      const hasLogo = logo ? await window.booth.library.imageUrl(logo).then(u => !!u, () => false) : false
      setImp({ name: f.name, result: validateSettingsImport(raw, { exhibits: exhibits.map(e => e.id), scenes: scenes.map(s => s.id), layouts: layouts.map(l => l.id), files: hasLogo ? [logo] : [], share: saved.share ?? null, tickets: saved.tickets ?? null }) })
    } catch { setImp({ name: f.name, result: { ok: false, errors: ['this file could not be read as booth settings. choose a file that was saved with “save a copy of the settings”.'], skipped: [] } }) }
  }
  const useImport = async () => {
    const got = imp?.result.settings
    if (!got) return
    try { await st.save(fresh => applyImport(fresh, got)); setImp(null); toast('the settings from the file are in use now') }
    catch (e) { toast(`nothing was changed. ${cleanError(e)}`, true) }
  }

  const rows = d.packages
  const setRow = (i: number, p: Partial<PackageDraft>) => up({ packages: rows.map((r, n) => (n === i ? { ...r, ...p } : r)) })
  const currencies = [...new Set([...CURRENCIES, d.currency])]

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>settings</h2><p>nothing here changes the booth until you press “save changes”. only what you changed is saved.</p></div></div>

      <div className="ad-cols wide">
        <section className="ad-card" aria-label="the venue">
          <header><h3>the venue</h3></header>
          <Field label="venue name" hint="printed under the photo, unless a layout has its own words." error={err('venueName')}>
            <input type="text" value={d.venueName} maxLength={120} aria-invalid={!!err('venueName')} onChange={e => up({ venueName: e.target.value })} />
          </Field>
          <Group label="brand colour" hint="the colour of the main button on the staff screen, the self-serve booth and the guest screen." error={err('accent')}>
            <div className="ad-row">
              {SWATCHES.map(c => { const on = d.accent.toLowerCase() === c.toLowerCase(); return <button key={c} type="button" aria-label={`colour ${c}`} aria-pressed={on} onClick={() => up({ accent: c })} className="ad-swatch" style={{ background: c, width: 40, height: 40, border: 0, cursor: 'pointer', boxShadow: on ? '0 0 0 3px #181818, 0 0 0 5px #fff' : 'inset 0 0 0 1px rgba(255,255,255,.25)' }} /> })}
              <input aria-label="another colour" type="color" value={/^#[0-9a-fA-F]{6}$/.test(d.accent) ? d.accent : '#B80021'} onChange={e => up({ accent: e.target.value })} />
              <span className="ad-muted ad-small">{d.accent.toLowerCase()}</span>
            </div>
          </Group>
        </section>

        <section className="ad-card" aria-label="how the booth runs">
          <header><h3>how the booth runs</h3><p>a change takes effect when you go back to the booth.</p></header>
          <Seg label="how the booth runs" value={d.mode} options={['staff', 'kiosk'] as const} names={{ staff: 'with staff', kiosk: 'self-serve' }} onChange={mode => up({ mode })} />
          <p className="ad-note">{d.mode === 'staff' ? 'an attendant takes the photo of each group, picks the scene and prints.' : 'guests walk up and do it themselves on a touch screen.'}</p>
          <Toggle checked={d.autoSize} onChange={v => up({ autoSize: v })} label="keep guests a similar size on every photo" hint="wherever a group stood, they fill the scene the way it was set up. switch off to print people exactly as the camera saw them." />
        </section>

        <section className="ad-card" id="ad-suite" aria-label="imagination station">
          <header><h3>imagination station</h3><p>the photo booth and tickets on one computer. if this booth has nothing to do with tickets, leave the two tickets boxes empty and start on the photo booth: it then works as it always has.</p></header>
          <Group label="start on">
            <Seg label="start on" value={d.startOn} options={['home', 'booth'] as const} names={{ home: 'home screen', booth: 'photo booth' }} onChange={startOn => up({ startOn })} />
          </Group>
          <p className="ad-note">
            {d.startOn === 'home' ? 'the app opens on a home screen with two choices: photo booth and tickets.' : 'the app opens straight on the photo booth, as it always has. the tickets window cannot be opened on this computer then.'}
            {d.startOn === 'home' && d.mode === 'kiosk' ? ' this booth is self-serve, so it still opens straight on the photo booth: guests never see the home screen. staff reach it from admin.' : ''}
          </p>
          <Field label="tickets address" hint="the web address of your tickets site, for example https://tickets.example.com." error={err('ticketsUrl')}>
            <input type="text" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} value={d.ticketsUrl} maxLength={300} placeholder="https://" aria-invalid={!!err('ticketsUrl')} onChange={e => upTickets({ ticketsUrl: e.target.value })} />
          </Field>
          <Field label="this booth’s key" hint={savedKeyLine(saved, d.ticketsKeyOff, d.ticketsUrl)} error={err('ticketsKey')}>
            <input type="password" autoComplete="off" spellCheck={false} value={d.ticketsKey} maxLength={400} placeholder={hasKey ? 'type a new key to replace the saved one' : 'paste the key here'} aria-invalid={!!err('ticketsKey')}
              onChange={e => upTickets({ ticketsKey: e.target.value, ...(e.target.value ? { ticketsKeyOff: false } : {}) })} />
          </Field>
          <div className="ad-row">
            <button type="button" className="ad-btn ghost" disabled={conn === 'asking'} onClick={() => void testTickets()}>{conn === 'asking' ? 'asking tickets…' : 'test the connection'}</button>
            {hasKey && !d.ticketsKey && <button type="button" className="ad-link" onClick={() => upTickets({ ticketsKeyOff: !d.ticketsKeyOff })}>{d.ticketsKeyOff ? 'keep the saved key' : 'remove the saved key'}</button>}
          </div>
          {conn && conn !== 'asking' && <p className={conn.ok ? 'ad-ok' : 'ad-bad'} role="status">{conn.t}</p>}
          <p className="ad-note">with an address and a key saved, the staff screen gets a “ticket” button: look an order up, use a prepaid photo package, and send the photo to the email on the order.</p>
        </section>

        <section className="ad-card" aria-label="with staff">
          <header><h3>with staff</h3><p>used on the staff screen.</p></header>
          <Toggle checked={d.autoPrint} onChange={v => up({ autoPrint: v })} label="print as soon as a photo is taken" hint="for a fast line. off: the attendant looks first, then presses print." />
          <div className="ad-fields">
            <Field label="copies per photo" hint="1 to 10. the attendant can change it for each group." error={err('copies')}><NumBox value={d.copies} min={1} max={10} invalid={!!err('copies')} onChange={v => up({ copies: v })} /></Field>
            <Field label="countdown before the photo" hint="seconds. 0 takes it at once." error={err('staffCountdown')}><NumBox value={d.staffCountdown} min={0} max={10} invalid={!!err('staffCountdown')} onChange={v => up({ staffCountdown: v })} /></Field>
            <Field label="ticket numbers start with" hint={`1 to 3 letters or numbers. the first photo of the day is ${d.ticketPrefix || 'a'}001.`} error={err('ticketPrefix')}><input type="text" value={d.ticketPrefix} maxLength={3} aria-invalid={!!err('ticketPrefix')} onChange={e => up({ ticketPrefix: normalizeTicketPrefix(e.target.value) })} /></Field>
          </div>
          <Group label="the key that takes the photo" hint="also works with a presenter clicker. keys the staff screen already uses cannot be chosen." error={err('captureKey')}>
            <div className="ad-row">
              <button type="button" className={`ad-btn ${picking ? 'white' : 'ghost'}`} onClick={() => setPicking(p => !p)} aria-live="polite">{picking ? 'press the key now (esc to cancel)' : <><Icon name="keyboard" />{captureKeyLabel(d.captureKey)} · change…</>}</button>
              {d.captureKey !== ' ' && !picking && <button type="button" className="ad-link" onClick={() => up({ captureKey: ' ' })}>back to space</button>}
            </div>
          </Group>
        </section>

        <section className="ad-card" aria-label="self-serve">
          <header><h3>self-serve</h3><p>used when guests run the booth themselves.{d.mode === 'staff' ? ' the booth runs with staff right now, so these wait until you switch.' : ''}</p></header>
          <Field label="words on the start screen"><input type="text" value={d.welcomeText} maxLength={120} onChange={e => up({ welcomeText: e.target.value })} /></Field>
          <div className="ad-fields">
            <Field label="countdown before the photo" hint="1 to 10 seconds." error={err('countdownSec')}><NumBox value={d.countdownSec} min={1} max={10} invalid={!!err('countdownSec')} onChange={v => up({ countdownSec: v })} /></Field>
            <Field label="go back to the start after" hint="10 to 600 seconds with nobody touching the screen." error={err('idleTimeoutSec')}><NumBox value={d.idleTimeoutSec} min={10} max={600} invalid={!!err('idleTimeoutSec')} onChange={v => up({ idleTimeoutSec: v })} /></Field>
            <Field label="prints a guest can make" hint="1 to 20 for each photo. staff are not limited." error={err('maxPrints')}><NumBox value={d.maxPrints} min={1} max={20} invalid={!!err('maxPrints')} onChange={v => up({ maxPrints: v })} /></Field>
          </div>
        </section>

        <section className="ad-card" aria-label="what the counter sells">
          <header><h3>what the counter sells</h3><p>shown as buttons on the staff screen, and added up in the day’s report. leave it empty when photos are free or paid for somewhere else: then no prices are shown.</p></header>
          {rows.length > 0 && (
            <div className="ad-pkgs" role="table" aria-label="what the counter sells">
              <div role="row"><span role="columnheader">name</span><span role="columnheader">price</span><span role="columnheader">prints</span><span /></div>
              {rows.map((r, i) => (
                <React.Fragment key={i}>
                  <div role="row">
                    <input role="cell" type="text" aria-label={`name of thing ${i + 1}`} value={r.name} maxLength={40} placeholder="2 prints" onChange={e => setRow(i, { name: e.target.value })} />
                    <NumBox label={`price of thing ${i + 1}`} value={r.price} min={0} step={0.01} onChange={v => setRow(i, { price: v })} />
                    <NumBox label={`prints in thing ${i + 1}`} value={r.prints} min={0} max={10} onChange={v => setRow(i, { prints: v })} />
                    <button type="button" className="ad-iconbtn" aria-label={`take ${r.name || `thing ${i + 1}`} off the list`} title="take off the list" onClick={() => up({ packages: rows.filter((_, n) => n !== i) })}><Icon name="close" /></button>
                  </div>
                  {tried && errors.rows?.[i] && <small className="ad-bad" role="alert">{errors.rows[i]}</small>}
                </React.Fragment>
              ))}
            </div>
          )}
          <div className="ad-row">
            <button type="button" className="ad-btn ghost sm" disabled={rows.length >= MAX_PACKAGES} onClick={() => up({ packages: [...rows, { id: '', name: '', price: '', prints: 1 }] })}><Icon name="plus" />add something to sell</button>
            {rows.length > 0 && <label className="ad-pick" style={{ flex: '0 1 220px' }}><span>prices in</span><select value={d.currency} onChange={e => up({ currency: e.target.value })}>{currencies.map(c => <option key={c} value={c}>{c.toLowerCase()}</option>)}</select></label>}
          </div>
          {rows.length > 0 && <p className="ad-note">on the staff screen: {rows.filter(r => r.name.trim() && r.price !== '').map(r => `${r.name.trim().toLowerCase()} ${money(Number(r.price), d.currency)}`).join(' · ') || 'nothing yet'}. choosing one sets the number of copies to its prints.</p>}
        </section>

        <section className="ad-card" aria-label="photos kept on this computer">
          <header><h3>photos kept on this computer</h3><p>guests’ pictures stay on this computer only (unless sharing is switched on). after the time below the pictures are deleted for good; the counts for the dashboard stay.</p></header>
          <Toggle checked={d.keepForever} onChange={v => up({ keepForever: v })} label="keep every photo until someone deletes it" hint="the computer fills up over time: watch the free space on the dashboard." />
          {!d.keepForever && <Field label="delete the pictures after this many days" hint="1 to 3650." error={err('keepDays')}><NumBox value={d.keepDays} min={1} max={3650} width={140} invalid={!!err('keepDays')} onChange={v => up({ keepDays: v })} /></Field>}
        </section>

        <section className="ad-card" aria-label="admin pin">
          <header><h3>admin pin</h3><p>the pin that opens these pages. it is changed right away, apart from “save changes”.</p></header>
          <div className="ad-fields">
            <Field label="the pin now"><input type="password" inputMode="numeric" autoComplete="off" value={pin.cur} onChange={e => { setPin({ ...pin, cur: e.target.value }); setPinMsg(undefined) }} /></Field>
            <Field label="new pin (4 to 8 digits)"><input type="password" inputMode="numeric" autoComplete="new-password" value={pin.next} maxLength={8} onChange={e => { setPin({ ...pin, next: e.target.value.replace(/\D/g, '') }); setPinMsg(undefined) }} /></Field>
            <Field label="new pin again"><input type="password" inputMode="numeric" autoComplete="new-password" value={pin.again} maxLength={8} onChange={e => { setPin({ ...pin, again: e.target.value.replace(/\D/g, '') }); setPinMsg(undefined) }} /></Field>
          </div>
          <div className="ad-row"><button type="button" className="ad-btn" onClick={() => void changePin()} disabled={!pin.cur || !pin.next || !pin.again}><Icon name="lock" />change the pin</button>{pinMsg && <span className={pinMsg.ok ? 'ad-ok' : 'ad-bad'} role="status">{pinMsg.t}</span>}</div>
          <p className="ad-note">write the new pin down. if it is lost, the booth’s settings file has to be reset by whoever looks after this computer.</p>
        </section>

        <section className="ad-card" aria-label="copy this setup to another booth">
          <header><h3>copy this setup to another booth</h3><p>save the settings as a file here, then use that file on the other booth.</p></header>
          <div className="ad-row">
            <button type="button" className="ad-btn ghost" disabled={dirty} onClick={() => { try { download(`imagine-booth-settings-${new Date().toISOString().slice(0, 10)}.json`, exportSettingsJson(saved)) } catch (e) { sayError(toast)(e) } }}><Icon name="save" />save a copy of the settings…</button>
            <label className={`ad-btn ghost ad-file${dirty ? ' off' : ''}`} aria-disabled={dirty}><Icon name="folder" />use a settings file…
              <input type="file" accept="application/json,.json" disabled={dirty} aria-label="use a settings file" onChange={e => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = '' }} />
            </label>
          </div>
          {dirty && <p className="ad-note">save or undo your changes on this page first.</p>}
          <details className="ad-details"><summary>what the file leaves out, and why</summary>
            <ul className="ad-tips">{EXPORT_LEFT_OUT.map(x => <li key={x.key}>{x.why}</li>)}</ul>
          </details>
          {imp && <ImportPanel name={imp.name} result={imp.result} onUse={() => void useImport()} onCancel={() => setImp(null)} />}
        </section>
      </div>

      <SaveBar show={dirty} saving={saving} onSave={save} onUndo={() => { setEdits({}); setTried(false); setPicking(false); setConn(undefined) }} problem={tried && !ok ? 'fix what is marked, then save' : undefined} />
      {ask && <Confirm title={ask.title} body={ask.body} yes={ask.yes} onNo={() => setAsk(null)} onYes={() => { const run = ask.run; setAsk(null); run() }} />}
      {toastNode}
    </div>
  )
}

function ImportPanel({ name, result, onUse, onCancel }: { name: string; result: ImportResult; onUse(): void; onCancel(): void }) {
  const keys = Object.keys(result.settings ?? {}) as (keyof AdminSettings)[]
  return (
    <div className={`ad-banner ${result.ok ? 'plain' : 'bad'}`} role="status" style={{ display: 'grid', gap: 10 }}>
      {result.ok ? <>
        <p><b className="ad-keep">{name}</b> changes {count(keys.length, 'setting')} on this booth:</p>
        <p>{keys.map(k => settingName(k)).join(', ')}.</p>
      </> : <>
        <p><b className="ad-keep">{name}</b> cannot be used, so nothing was changed:</p>
        <ul className="ad-tips">{result.errors.map(e => <li key={e}>{e}</li>)}</ul>
      </>}
      {result.skipped.length > 0 && <>
        <p><b>left alone on this booth:</b></p>
        <ul className="ad-tips">{result.skipped.map(x => <li key={x.key}><b>{settingName(x.key)}</b>: {x.why}</li>)}</ul>
      </>}
      {result.ok ? <>
        <p>the values these settings have now are replaced and cannot be brought back, unless you saved a copy of this booth’s settings first.</p>
        <div className="ad-row"><button type="button" className="ad-btn white sm" onClick={onUse}>replace these settings</button><button type="button" className="ad-btn ghost sm" onClick={onCancel}>cancel</button></div>
      </> : <div className="ad-row"><button type="button" className="ad-btn ghost sm" onClick={onCancel}>close</button></div>}
    </div>
  )
}
