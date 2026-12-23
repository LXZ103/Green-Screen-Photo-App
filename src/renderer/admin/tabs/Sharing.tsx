// Sharing: sending guests their photos (a code on the print, a page on their phone, a link by email). Off unless switched on here.
import React, { useEffect, useState } from 'react'
import { Field, SaveBar, StatusRow, Toggle, useSettings, useToast, useUnsaved } from '../ui'
import { draftToShare, healthMessage, normalizeBaseUrl, sameValue, shareStatusView, shareToDraft, validateShare } from '../helpers'
import type { HealthResult, ShareDraft } from '../helpers'
import { cleanError } from '../../../shared/friendly'

type Status = { pending: number; failed: number; total: number }

export async function pingHealth(baseUrl: string, doFetch: typeof fetch = fetch): Promise<HealthResult> {
  const t0 = Date.now()
  try {
    const r = await doFetch(normalizeBaseUrl(baseUrl) + '/healthz', { cache: 'no-store' })
    return r.ok ? { ok: true, ms: Date.now() - t0 } : { ok: false, kind: 'http', status: r.status }
  } catch { return { ok: false, kind: 'network' } }
}

export default function Sharing() {
  const st = useSettings(), saved = st.saved
  const [edits, setEdits] = useState<Partial<ShareDraft>>({})
  const [reveal, setReveal] = useState(false)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Status>()
  const [test, setTest] = useState<{ busy: boolean; res?: ReturnType<typeof healthMessage> }>({ busy: false })
  const [toast, toastNode] = useToast()
  const dirty = Object.keys(edits).length > 0
  useUnsaved(dirty)
  useEffect(() => {
    let live = true
    const poll = () => window.booth.share.status().then(s => { if (live) setStatus(s) }).catch(() => {})
    poll(); const t = window.setInterval(poll, 5000)
    return () => { live = false; window.clearInterval(t) }
  }, [])
  if (!saved) return <div className="ad-page"><p className="ad-muted" role="status">{st.error ?? 'reading the settings…'}</p></div>

  const base = shareToDraft(saved.share), d: ShareDraft = { ...base, ...edits }
  const v = validateShare(d)
  const up = (p: Partial<ShareDraft>) => setEdits(cur => { const next: Record<string, unknown> = { ...cur, ...p }; for (const k of Object.keys(next)) if (sameValue(next[k], (base as unknown as Record<string, unknown>)[k])) delete next[k]; return next as Partial<ShareDraft> })
  const err = (k: keyof typeof v.errors) => (tried ? v.errors[k] : undefined)
  const save = async () => {
    setTried(true)
    if (!v.ok) { toast('not saved yet. fix what is marked first.', true); return }
    setSaving(true)
    try {
      // the person's changes on top of the sharing settings as the booth has them now
      const next = await st.save(f => ({ ...f, share: draftToShare({ ...shareToDraft(f.share), ...edits }) }))
      setEdits({}); setTried(false); toast(next.share?.enabled ? 'saved. sharing is on.' : 'saved. sharing is off.')
    } catch (e) { toast(`not saved. ${cleanError(e)}`, true) } finally { setSaving(false) }
  }
  const runTest = async () => {
    if (v.errors.baseUrl || !d.baseUrl.trim()) { setTried(true); setTest({ busy: false, res: { tone: 'bad', text: 'enter the server address first.' } }); return }
    setTest({ busy: true }); const r = await pingHealth(d.baseUrl); setTest({ busy: false, res: healthMessage(r) })
  }
  const on = !!saved.share?.enabled
  const sv = shareStatusView(status, on)

  return (
    <div className="ad-page">
      <div className="ad-head"><div><h2>sharing</h2><p>guests can get their photo on their phone. this is the only thing that sends photos away from this computer, and it is off until you switch it on.</p></div></div>

      <div className="ad-two">
        <section className="ad-card" aria-label="sharing settings">
          <Toggle checked={d.enabled} onChange={x => up({ enabled: x })} label="send guests their photos" hint={d.enabled ? 'each finished photo is sent to your photo server, so a guest can open it with the code on the print.' : 'off: nothing leaves this computer.'} />
          <hr className="ad-sep" />
          <Field label="server address" hint="where your photo server lives. starts with https://" error={err('baseUrl')}>
            <input type="text" inputMode="url" autoCapitalize="off" spellCheck={false} placeholder="https://photos.example.com" value={d.baseUrl} onChange={e => up({ baseUrl: e.target.value })} aria-invalid={!!err('baseUrl')} />
          </Field>
          <div className="ad-fields">
            <Field label="venue name on the server" hint="the short name the server knows this venue by. letters, numbers, - and _." error={err('venueId')}>
              <input type="text" autoComplete="off" spellCheck={false} value={d.venueId} onChange={e => up({ venueId: e.target.value })} aria-invalid={!!err('venueId')} />
            </Field>
            <Field label="days a photo stays online" hint="after that the server deletes it." error={err('retentionDays')}>
              <input type="number" min={1} max={3650} value={d.retentionDays} onChange={e => up({ retentionDays: e.target.value === '' ? '' : Number(e.target.value) })} aria-invalid={!!err('retentionDays')} />
            </Field>
          </div>
          <Field label="booth key" hint="a secret that lets this booth send photos. it is never put into a settings file." error={err('apiKey')}>
            <span className="ad-row" style={{ flexWrap: 'nowrap' }}>
              <input type={reveal ? 'text' : 'password'} autoComplete="off" spellCheck={false} style={{ flex: 1 }} value={d.apiKey} onChange={e => up({ apiKey: e.target.value })} aria-invalid={!!err('apiKey')} />
              <button type="button" className="ad-btn sm ghost" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>{reveal ? 'hide' : 'show'}</button>
            </span>
          </Field>
          <div className="ad-row">
            <button type="button" className="ad-btn ghost" onClick={() => void runTest()} disabled={test.busy}>{test.busy ? 'checking…' : 'check the address'}</button>
            <span className="ad-note" style={{ flex: '1 1 220px' }}>asks the server if it is there. no photo is sent.</span>
          </div>
          {test.res && <p className={test.res.tone === 'ok' ? 'ad-ok' : 'ad-bad'} role="status">{test.res.text}</p>}
        </section>

        <div className="ad-stack">
          <StatusRow icon="mail" title="photos going online" light={sv.tone === 'idle' ? 'off' : sv.tone} text={on ? `${sv.text}.` : 'sharing is off. nothing leaves this computer.'}>
            {on && <p>photos go online in the background after each one is taken, so guests never wait. if some keep waiting, check this computer’s internet and the booth key.</p>}
          </StatusRow>
          <section className="ad-card">
            <header><h3>what guests get</h3></header>
            <ul className="ad-tips">
              <li>a square code on the print that opens their photo on a phone. switch “code for the guest’s phone” on in layouts.</li>
              <li>a page on their phone to save or share the photo.</li>
              <li>a link by email, only if they type their address and agree.</li>
            </ul>
            <p className="ad-note">no faces are recognised and nothing is used to follow a guest. with sharing off the booth works without internet.</p>
          </section>
          <section className="ad-card">
            <header><h3>where the three values come from</h3></header>
            <p className="ad-note">the photo server is set up once by whoever looks after the booth’s technology. the guide that comes with the booth (<span className="ad-keep">cloud/README.md</span>) ends with the server address, the venue name and the booth key to type in here.</p>
          </section>
        </div>
      </div>

      <SaveBar show={dirty} saving={saving} onSave={() => void save()} onUndo={() => { setEdits({}); setTried(false) }} problem={tried && !v.ok ? 'fix what is marked, then save' : undefined} />
      {toastNode}
    </div>
  )
}
