// admin, settings, "imagination station": start on, the tickets address, this booth's key, and testing the connection.
// The key is a secret: it never goes onto the page again, into an export, or to an address that came out of a file.
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/shared/types'
import { mergeSettings } from '../../src/main/store/settings'
import {
  applyEdits, applyImport, checkDraft, draftOk, draftView, editDraft, exportSettingsJson, isReservedCaptureKey, mergeImportedTickets, sameTicketsAddress, savedKeyLine,
  settingName, settingsPatch, settingsToDraft, ticketsTest, validateSettingsImport, type AdminSettings, type SettingsEdits
} from '../../src/renderer/admin/helpers'

const KEY = 'bk_test_0123456789abcd', URL_ = 'https://tickets.example.com'
const base = (o: Partial<AdminSettings> = {}): AdminSettings => ({ ...structuredClone(DEFAULT_SETTINGS), ...o })
const withTickets = () => base({ tickets: { url: URL_, deviceToken: KEY } })
/** what the booth has on disk after the page saved these edits */
const save = (saved: AdminSettings, edits: SettingsEdits): AdminSettings => {
  const patch = settingsPatch(saved, applyEdits(structuredClone(saved), edits))
  return JSON.parse(JSON.stringify(mergeSettings(saved, patch)))
}
const patchOf = (saved: AdminSettings, edits: SettingsEdits) => settingsPatch(saved, applyEdits(structuredClone(saved), edits))

describe('the page: what it shows', () => {
  it('starts from the saved settings, and never has the saved key in it', () => {
    const d = settingsToDraft(withTickets())
    expect(d).toMatchObject({ startOn: 'home', ticketsUrl: URL_, ticketsKey: '', ticketsKeyOff: false })
    expect(JSON.stringify(d)).not.toContain(KEY)
    expect(JSON.stringify(draftView(withTickets(), { venueName: 'x' }))).not.toContain(KEY)
  })
  it('an older settings file shows the defaults', () => {
    const { suite: _s, tickets: _t, ...old } = base()
    expect(settingsToDraft(old as AdminSettings)).toMatchObject({ startOn: 'home', ticketsUrl: '', ticketsKey: '', ticketsKeyOff: false })
    expect(settingsToDraft(base({ suite: { startOn: 'booth' } })).startOn).toBe('booth')
    expect(settingsToDraft(base({ suite: { startOn: 'nonsense' as never } })).startOn).toBe('home')
  })
  it('says that a key is saved, by its last four characters only', () => {
    expect(savedKeyLine(withTickets())).toBe('a key is saved, ending in ····abcd. it is never shown again: type a new one here to replace it.')
    expect(savedKeyLine(withTickets())).not.toContain(KEY.slice(0, -4))
    // a key too short to show any of safely shows none of it
    expect(savedKeyLine(base({ tickets: { url: URL_, deviceToken: 'tiny' } }))).toBe('a key is saved. it is never shown again: type a new one here to replace it.')
    expect(savedKeyLine(base())).toMatch(/^no key is saved yet/)
    expect(savedKeyLine({})).toMatch(/^no key is saved yet/)
    expect(savedKeyLine(withTickets(), true)).toBe('the saved key is taken off this booth when you save.')
    expect(savedKeyLine(base(), true)).toMatch(/^no key is saved yet/)
  })
  it('putting a box back to what is saved is no longer a change', () => {
    const s = withTickets()
    let e = editDraft(s, {}, { ticketsUrl: 'https://new.example.com', startOn: 'booth', ticketsKey: 'abc' })
    expect(Object.keys(e).sort()).toEqual(['startOn', 'ticketsKey', 'ticketsUrl'])
    e = editDraft(s, e, { ticketsUrl: URL_, startOn: 'home', ticketsKey: '' })
    expect(e).toEqual({})
  })
})

describe('the page: what stops a save', () => {
  it('an address that is not https (or this computer), and a key with a gap in it', () => {
    const s = base()
    const bad = (edits: SettingsEdits) => checkDraft(draftView(s, edits), edits)
    expect(bad({ ticketsUrl: 'http://tickets.example.com' }).ticketsUrl).toMatch(/has to start with https:\/\//)
    expect(bad({ ticketsUrl: 'ftp://x' }).ticketsUrl).toBeTruthy()
    expect(bad({ ticketsUrl: 'http://localhost.evil.test' }).ticketsUrl).toBeTruthy()
    expect(bad({ ticketsKey: 'two words' }).ticketsKey).toMatch(/does not look like a key/)
    expect(bad({ ticketsKey: 'line\nbreak' }).ticketsKey).toBeTruthy()
    expect(draftOk(bad({ ticketsUrl: 'http://tickets.example.com' }))).toBe(false)
    for (const ok of [{ ticketsUrl: URL_ }, { ticketsUrl: 'tickets.example.com' }, { ticketsUrl: 'http://localhost:3000' }, { ticketsUrl: '' }, { ticketsUrl: '   ' }, { ticketsKey: KEY }, { ticketsKey: `  ${KEY}\n` }, { ticketsKey: '' }, { startOn: 'booth' as const }, { ticketsKeyOff: true }])
      expect(draftOk(bad(ok)), JSON.stringify(ok)).toBe(true)
  })
  it('only a box the person changed can stop a save', () => {
    // something odd already saved (a file edited by hand) does not block saving the venue name
    const s = base({ tickets: { url: 'http://old-and-wrong', deviceToken: KEY } })
    expect(draftOk(checkDraft(draftView(s, { venueName: 'museum of light' }), { venueName: 'museum of light' }))).toBe(true)
  })
})

describe('the page: what is saved', () => {
  it('only what changed is sent, so the key is not sent along with a new address', () => {
    const s = withTickets()
    // the same site at another path: only the address. another site: the address, and the old site's key comes off
    expect(patchOf(s, { ticketsUrl: `${URL_}/box/` })).toEqual({ tickets: { url: `${URL_}/box` } })
    expect(patchOf(s, { ticketsUrl: 'https://new.example.com/' })).toEqual({ tickets: { url: 'https://new.example.com', deviceToken: '' } })
    expect(patchOf(s, { startOn: 'booth' })).toEqual({ suite: { startOn: 'booth' } })
    expect(patchOf(s, { ticketsKey: ' bk_new_0123456789 ' })).toEqual({ tickets: { deviceToken: 'bk_new_0123456789' } })
    expect(patchOf(s, { venueName: 'x' })).toEqual({ venueName: 'x' })
    expect(JSON.stringify(patchOf(s, { ticketsUrl: 'https://new.example.com', startOn: 'booth', venueName: 'x' }))).not.toContain(KEY)
  })
  it('the address is saved the way the booth uses it', () => {
    expect(save(base(), { ticketsUrl: ' Tickets.Example.com/ ' }).tickets).toEqual({ url: 'https://tickets.example.com', deviceToken: '' })
    expect(save(base(), { ticketsUrl: 'localhost:3000' }).tickets!.url).toBe('http://localhost:3000')
    expect(save(withTickets(), { ticketsUrl: '' }).tickets).toEqual({ url: '', deviceToken: KEY })
  })
  it('a key stays with its own tickets site: another site drops it, the same site at another path keeps it; a new key keeps the address; both can change at once', () => {
    expect(save(withTickets(), { ticketsUrl: 'https://new.example.com' }).tickets).toEqual({ url: 'https://new.example.com', deviceToken: '' })
    expect(save(withTickets(), { ticketsUrl: 'https://new.example.com', ticketsKey: 'bk_new_0123456789' }).tickets).toEqual({ url: 'https://new.example.com', deviceToken: 'bk_new_0123456789' })
    expect(save(withTickets(), { ticketsUrl: `${URL_}/box/` }).tickets).toEqual({ url: `${URL_}/box`, deviceToken: KEY })
    expect(save(withTickets(), { ticketsKey: 'bk_new_0123456789' }).tickets).toEqual({ url: URL_, deviceToken: 'bk_new_0123456789' })
    expect(save(base(), { ticketsUrl: URL_, ticketsKey: KEY }).tickets).toEqual({ url: URL_, deviceToken: KEY })
  })
  it('the saved key comes off only when asked, and a newly typed key wins over that', () => {
    expect(save(withTickets(), { ticketsKeyOff: true }).tickets).toEqual({ url: URL_, deviceToken: '' })
    expect(save(withTickets(), { ticketsKeyOff: true, ticketsKey: 'bk_new_0123456789' }).tickets!.deviceToken).toBe('bk_new_0123456789')
    expect(save(withTickets(), { venueName: 'x', countdownSec: 5 }).tickets).toEqual({ url: URL_, deviceToken: KEY })
  })
  it('never writes over a change made somewhere else in the meantime', () => {
    // the page was opened, then another screen saved a new key; saving "start on" from the older copy must not put the old key back
    const loaded = withTickets()
    const patch = settingsPatch(loaded, applyEdits(structuredClone(loaded), { startOn: 'booth' }))
    const now = mergeSettings({ ...loaded, tickets: { url: URL_, deviceToken: 'bk_newer_0123456789' } }, patch)
    expect(now.tickets).toEqual({ url: URL_, deviceToken: 'bk_newer_0123456789' }); expect(now.suite).toEqual({ startOn: 'booth' })
  })
  it('works on a booth whose settings file is from before this existed', () => {
    const { suite: _s, tickets: _t, ...old } = base()
    const s = old as AdminSettings
    expect(save(s, { startOn: 'booth' }).suite).toEqual({ startOn: 'booth' })
    expect(save(s, { ticketsUrl: URL_, ticketsKey: KEY }).tickets).toEqual({ url: URL_, deviceToken: KEY })
    expect(patchOf(s, { venueName: 'x' })).toEqual({ venueName: 'x' })
  })
})

describe('test the connection', () => {
  it('says what is missing before anything is asked', () => {
    expect(ticketsTest(base(), { ticketsUrl: '', ticketsKey: '', ticketsKeyOff: false }).problem).toBe('no tickets address yet. type it in the box above, then test again.')
    expect(ticketsTest(base(), { ticketsUrl: 'http://tickets.example.com', ticketsKey: KEY, ticketsKeyOff: false }).problem).toMatch(/can’t be used/)
    expect(ticketsTest(base(), { ticketsUrl: URL_, ticketsKey: '', ticketsKeyOff: false }).problem).toBe('no key yet. paste this booth’s key in the box above, then test again.')
    // the saved key is about to be removed: that is "no key" too
    expect(ticketsTest(withTickets(), { ticketsUrl: URL_, ticketsKey: '', ticketsKeyOff: true }).problem).toMatch(/no key yet/)
  })
  it('a key that was copied badly is named as that, and tickets is not asked', () => {
    for (const bad of ['two words', 'bk_test_0123\n456789', 'bk_tést_0123456789']) {
      expect(ticketsTest(base(), { ticketsUrl: URL_, ticketsKey: bad, ticketsKeyOff: false }).problem).toMatch(/does not look like a key/)
      // the same words the box itself shows when the page is saved
      expect(checkDraft(draftView(base(), { ticketsKey: bad }), { ticketsKey: bad }).ticketsKey).toBe(ticketsTest(base(), { ticketsUrl: URL_, ticketsKey: bad, ticketsKeyOff: false }).problem)
    }
    // spaces around a good key are only trimmed
    expect(ticketsTest(base(), { ticketsUrl: URL_, ticketsKey: `  ${KEY}\n`, ticketsKeyOff: false })).toEqual({ draft: { url: URL_, deviceToken: KEY } })
  })
  it('tries the page as it shows: a typed key, or else the saved one, which the page never holds', () => {
    const saved = ticketsTest(withTickets(), { ticketsUrl: `${URL_}/ `, ticketsKey: '', ticketsKeyOff: false })
    expect(saved).toEqual({ draft: { url: `${URL_}/` } })           // no key in it: the booth uses the one it has
    expect(JSON.stringify(saved)).not.toContain(KEY)
    expect(ticketsTest(withTickets(), { ticketsUrl: 'https://new.example.com', ticketsKey: ' bk_new_0123456789 ', ticketsKeyOff: false })).toEqual({ draft: { url: 'https://new.example.com', deviceToken: 'bk_new_0123456789' } })
    // the saved key is not tried on another site: the page asks for that site's own key instead
    expect(ticketsTest(withTickets(), { ticketsUrl: 'https://new.example.com', ticketsKey: '', ticketsKeyOff: false }).problem).toBe('the saved key belongs to the address that was here before. paste the key for this address in the box above, then test again.')
    expect(savedKeyLine(withTickets(), false, 'https://new.example.com')).toMatch(/^the saved key belongs to the address that was here before/)
    expect(savedKeyLine(withTickets(), false, `${URL_}/`)).toMatch(/^a key is saved, ending in/)
    expect(savedKeyLine(withTickets(), false, 'not an address')).toMatch(/^a key is saved, ending in/)
    expect(ticketsTest(base(), { ticketsUrl: URL_, ticketsKey: KEY, ticketsKeyOff: false }).problem).toBeUndefined()
    expect(ticketsTest(withTickets(), { ticketsUrl: URL_, ticketsKey: 'bk_new_0123456789', ticketsKeyOff: true }).problem).toBeUndefined()
  })
})

describe('copying a setup to another booth', () => {
  it('the export carries the address and "start on", never the key', () => {
    const json = exportSettingsJson(base({ suite: { startOn: 'booth' }, tickets: { url: URL_, deviceToken: KEY } }))
    expect(json).not.toContain(KEY); expect(json).not.toContain('deviceToken')
    expect(JSON.parse(json)).toMatchObject({ suite: { startOn: 'booth' }, tickets: { url: URL_ } })
  })
  it('an export comes back in whole, with nothing skipped', () => {
    for (const s of [base(), withTickets(), base({ suite: { startOn: 'booth' } })]) {
      const r = validateSettingsImport(JSON.parse(exportSettingsJson(s)))
      expect(r.ok).toBe(true); expect(r.skipped).toEqual([])
      expect(r.settings!.suite).toEqual(s.suite)
    }
    expect(validateSettingsImport(JSON.parse(exportSettingsJson(withTickets()))).settings!.tickets).toEqual({ url: URL_ })
    // a booth without tickets says nothing about tickets: importing its file does not switch them off anywhere
    expect(validateSettingsImport(JSON.parse(exportSettingsJson(base()))).settings).not.toHaveProperty('tickets')
  })
  it('a key in a file is never read, and the file says so', () => {
    const r = validateSettingsImport({ venueName: 'x', tickets: { url: URL_, deviceToken: 'bk_from_a_file_0123' } })
    expect(r.ok).toBe(true); expect(r.settings!.tickets).toEqual({ url: URL_ })
    expect(r.skipped).toEqual([{ key: 'tickets.deviceToken', why: expect.stringMatching(/never read from a file/) }])
    expect(JSON.stringify(r.settings)).not.toContain('bk_from_a_file')
    const here = withTickets()
    expect(applyImport(here, r.settings!).tickets).toEqual({ url: URL_, deviceToken: KEY })
  })
  it('this booth’s key is never pointed at an address that came out of a file', () => {
    const file = { venueName: 'x', tickets: { url: 'https://somewhere-else.example.net' } }
    // a booth with a key keeps its own address, and is told
    const r = validateSettingsImport(file, { tickets: { url: URL_, deviceToken: KEY } })
    expect(r.ok).toBe(true); expect(r.settings).not.toHaveProperty('tickets'); expect(r.settings!.venueName).toBe('x')
    expect(r.skipped.map(s => s.key)).toEqual(['tickets.url']); expect(r.skipped[0].why).toMatch(/keeps its own/)
    // even if the check is skipped, the merge refuses as well
    expect(mergeImportedTickets({ url: URL_, deviceToken: KEY }, { url: 'https://somewhere-else.example.net' })).toEqual({ url: URL_, deviceToken: KEY })
    expect(applyImport(withTickets(), { tickets: { url: 'https://somewhere-else.example.net' } as never }).tickets).toEqual({ url: URL_, deviceToken: KEY })
    // the same place written another way is not "another address"
    expect(validateSettingsImport({ tickets: { url: 'https://Tickets.Example.com/' } }, { tickets: { url: URL_, deviceToken: KEY } }).skipped).toEqual([])
    expect(sameTicketsAddress('https://Tickets.Example.com/', URL_)).toBe(true)
    expect(sameTicketsAddress(URL_, 'https://tickets.example.com.evil.test')).toBe(false)
    expect(sameTicketsAddress('', '')).toBe(false)
  })
  it('a booth with no key yet takes the address from the file, ready for its own key', () => {
    for (const ctx of [{}, { tickets: null }, { tickets: { url: '', deviceToken: '' } }, { tickets: { url: 'https://old.example.com', deviceToken: '' } }]) {
      const r = validateSettingsImport({ tickets: { url: 'tickets.example.com/' } }, ctx)
      expect(r.ok, JSON.stringify(ctx)).toBe(true); expect(r.settings!.tickets).toEqual({ url: URL_ }); expect(r.skipped).toEqual([])
    }
    expect(mergeImportedTickets(undefined, { url: URL_ })).toEqual({ url: URL_, deviceToken: '' })
    expect(mergeImportedTickets({ url: 'https://old.example.com', deviceToken: '' }, { url: URL_ })).toEqual({ url: URL_, deviceToken: '' })
    expect(mergeImportedTickets({ url: URL_, deviceToken: KEY }, {})).toEqual({ url: URL_, deviceToken: KEY })
  })
  it('a file that makes no sense is refused in plain words', () => {
    expect(validateSettingsImport({ venueName: 'x', suite: { startOn: 'tickets' } }).errors).toEqual(['what this computer starts on must be the home screen or the photo booth (home or booth)'])
    expect(validateSettingsImport({ venueName: 'x', suite: 'home' }).ok).toBe(false)
    expect(validateSettingsImport({ venueName: 'x', tickets: 'https://x' }).errors).toEqual(['the tickets settings could not be read'])
    expect(validateSettingsImport({ venueName: 'x', tickets: { url: 5 } }).ok).toBe(false)
    expect(validateSettingsImport({ venueName: 'x', tickets: { url: 'http://tickets.example.com' } }).errors).toEqual(['the tickets address has to start with https://'])
    expect(validateSettingsImport({ venueName: 'x', tickets: { url: 'javascript:alert(1)' } }).ok).toBe(false)
    // nothing about tickets in it at all is fine
    expect(validateSettingsImport({ venueName: 'x', tickets: null }).ok).toBe(true)
    expect(validateSettingsImport({ venueName: 'x', tickets: {} }).settings).toEqual({ venueName: 'x' })
  })
  it('applying an import keeps what the file did not bring', () => {
    const next = applyImport(base({ suite: { startOn: 'home' }, tickets: { url: '', deviceToken: '' } }), validateSettingsImport({ suite: { startOn: 'booth' }, tickets: { url: URL_ } }).settings!)
    expect(next.suite).toEqual({ startOn: 'booth' }); expect(next.tickets).toEqual({ url: URL_, deviceToken: '' })
    expect(applyImport(withTickets(), { venueName: 'x' }).tickets).toEqual({ url: URL_, deviceToken: KEY })
  })
  it('has a plain name for each of these settings', () => {
    expect(settingName('suite')).toBe('what this computer starts on')
    expect(settingName('tickets.url')).toBe('tickets address')
    expect(settingName('tickets.deviceToken')).toBe('key for tickets')
    expect(settingName('tickets')).toMatch(/tickets address/)
  })
})

describe('the key that takes the photo', () => {
  it('cannot be k any more: that key opens the guest’s ticket', () => {
    expect(isReservedCaptureKey('k')).toBe(true); expect(isReservedCaptureKey('K')).toBe(true)
    for (const k of ['g', 'x', 'j', 'l', 'Enter', ' ']) expect(isReservedCaptureKey(k), k).toBe(false)
  })
})
