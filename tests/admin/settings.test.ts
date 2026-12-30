// What the admin sends to the booth, reads from a settings file and says about the booth's state.
import { describe, it, expect } from 'vitest'
import { DEFAULT_KEY, DEFAULT_PAPER, DEFAULT_SETTINGS, type ShareSettings, type VenueSettings } from '../../src/shared/types'
import { mergeSettings } from '../../src/main/store/settings'
import { actionForKey } from '../../src/renderer/staff/staffLogic'
import {
  applyImport, builtInFolders, cameraLine, checkLayout, checkPackages, cleanLook, exportSettingsJson, footerMode, freshId, hasChanges, isCurrency, isReservedCaptureKey,
  layoutLine, matches, mergeImportedPaper, orderKey, paperLine, pinProblem, printerLine, profileNameProblem, realSessions, removeExhibitWords, removeSceneWords, sameKey,
  sceneOrigin, screenLine, settingsPatch, spaceLine, stable, validateSettingsImport, verdictLine, wholeNumber, type AdminSettings,
  applyEdits, checkDraft, deletesSooner, draftOk, draftView, editDraft, settingName, settingsToDraft, SETTING_NAMES, type SettingsEdits,
  cutoutWords, freshSteps, keyAdvice, KEY_SLIDERS, stepsToTimings, testVerdict, type TestStep,
  alongRange, applyKeyEdits, cleanStage, keyEdits, screenLook, usefulRange, mergeImportedShare, sameShareAddress
} from '../../src/renderer/admin/helpers'
import { matteThresholds } from '../../src/core/keying/chromaKey'

const base = (): AdminSettings => ({
  ...structuredClone(DEFAULT_SETTINGS), key: { ...DEFAULT_KEY, stage: { left: 0.1, right: 0, top: 0, bottom: 0 } }, brand: { accent: '#B80021', logoFile: 'logos/a.png' },
  cameraId: 'gphoto2:usb1', webcam: { deviceId: 'abc', label: 'brio' }, printerName: 'DNP', paper: { capacity: 400, left: 120, warnAt: 25 },
  share: { enabled: true, baseUrl: 'https://a.dev', venueId: 'v', apiKey: 'SECRET', retentionDays: 10 }, activeExhibitId: 'titanic'
})
/** what the booth has on disk after a save: the patch merged in, then written as json */
const afterSave = (saved: AdminSettings, patch: Partial<AdminSettings>) => JSON.parse(JSON.stringify(mergeSettings(saved, patch)))

describe('saving only what changed', () => {
  it('sends nothing when nothing changed', () => {
    const s = base()
    expect(settingsPatch(s, structuredClone(s))).toEqual({})
    expect(hasChanges(s, structuredClone(s))).toBe(false)
  })
  it('sends one changed setting and leaves the rest out', () => {
    const s = base()
    const p = settingsPatch(s, { ...s, venueName: 'museum of light' })
    expect(p).toEqual({ venueName: 'museum of light' })
    expect(Object.keys(p)).toEqual(['venueName'])
  })
  it('never writes over a change made somewhere else in the meantime', () => {
    const loaded = base()
    // the person edits the venue name in a copy that is a few minutes old…
    const patch = settingsPatch(loaded, { ...loaded, venueName: 'new name' })
    // …while the booth printed 20 photos and the staff console chose another printer
    const now = { ...loaded, paper: { ...loaded.paper!, left: 100 }, printerName: 'Other' }
    const disk = afterSave(now, patch)
    expect(disk.venueName).toBe('new name'); expect(disk.paper.left).toBe(100); expect(disk.printerName).toBe('Other')
  })
  it('sends only the changed part of key, brand and staff', () => {
    const s = base()
    expect(settingsPatch(s, { ...s, key: { ...s.key, similarity: 0.5 } })).toEqual({ key: { similarity: 0.5 } })
    expect(settingsPatch(s, { ...s, brand: { ...s.brand, accent: '#112233' } })).toEqual({ brand: { accent: '#112233' } })
    expect(settingsPatch(s, { ...s, staff: { ...s.staff!, copies: 2 } })).toEqual({ staff: { copies: 2 } })
  })
  it('takes a setting away by sending undefined, which the booth then forgets', () => {
    const s = base()
    const { stage: _st, ...noStage } = s.key
    const { logoFile: _l, ...noLogo } = s.brand
    const next: AdminSettings = { ...s, key: noStage, brand: noLogo, cameraId: undefined, webcam: undefined, paper: undefined, activeExhibitId: undefined }
    const p = settingsPatch(s, next)
    expect('stage' in p.key! && p.key!.stage === undefined).toBe(true)
    expect('logoFile' in p.brand! && p.brand!.logoFile === undefined).toBe(true)
    for (const k of ['cameraId', 'webcam', 'paper', 'activeExhibitId'] as const) expect(k in p && p[k] === undefined).toBe(true)
    const disk = afterSave(s, p)
    expect(disk.key.stage).toBeUndefined(); expect(disk.brand.logoFile).toBeUndefined(); expect(disk.cameraId).toBeUndefined(); expect(disk.paper).toBeUndefined()
    expect(disk.printerName).toBe('DNP') // untouched
  })
  it('whatever is changed, the booth ends up with exactly the edited settings', () => {
    const s = base()
    const next: AdminSettings = {
      ...s, venueName: 'x', countdownSec: 5, key: { ...DEFAULT_KEY, mode: 'chroma' }, brand: { accent: '#000000' }, staff: { ...s.staff!, autoPrint: true, defaultSceneId: 'a' },
      paper: undefined, packages: [{ id: 'p1', name: '2 prints', price: 20, prints: 2 }], currency: 'EUR', turn: 90, mirrorDisplay: true, retentionDays: 7
    }
    expect(afterSave(s, settingsPatch(s, next))).toEqual(JSON.parse(JSON.stringify(next)))
  })
  it('treats the same values in another order as unchanged', () => {
    expect(stable({ a: 1, b: { c: 2, d: undefined } })).toBe(stable({ b: { c: 2 }, a: 1 }))
    const s = base()
    expect(settingsPatch(s, { ...s, share: { retentionDays: 10, apiKey: 'SECRET', venueId: 'v', baseUrl: 'https://a.dev', enabled: true } })).toEqual({})
  })
  it('replaces whole lists and blocks that the booth does not merge', () => {
    const s = base()
    const p = settingsPatch(s, { ...s, paper: { ...s.paper!, capacity: 200 } })
    expect(p).toEqual({ paper: { capacity: 200, left: 120, warnAt: 25 } })
  })
})

describe('settings files', () => {
  it('an export holds no secrets and nothing that belongs to this computer', () => {
    const json = exportSettingsJson(base()), o = JSON.parse(json)
    expect(json).not.toContain('SECRET'); expect(json).not.toContain('1234')
    for (const k of ['adminPin', 'cameraId', 'webcam', 'printerName', 'hotFolder']) expect(k in o).toBe(false)
    expect(o.paper).toEqual({ capacity: 400, warnAt: 25 })
    expect(o.share).toEqual({ enabled: true, baseUrl: 'https://a.dev', venueId: 'v', retentionDays: 10 })
    expect(o.venueName).toBe('your venue')
  })
  it('an import leaves secrets and this-computer things alone and says why', () => {
    const r = validateSettingsImport({ venueName: 'a', adminPin: '9999', cameraId: 'gphoto2:1', webcam: { deviceId: 'x', label: 'y' }, printerName: 'P', hotFolder: '/tmp/x', share: { enabled: true, baseUrl: 'https://a.dev', venueId: 'v', apiKey: 'SECRET' } })
    expect(r.ok).toBe(true)
    const s = r.settings as Record<string, unknown>
    for (const k of ['adminPin', 'cameraId', 'webcam', 'printerName', 'hotFolder']) expect(k in s).toBe(false)
    expect(JSON.stringify(r.settings)).not.toContain('SECRET')
    expect(r.skipped.map(x => x.key).sort()).toEqual(['adminPin', 'cameraId', 'hotFolder', 'printerName', 'share.apiKey', 'webcam'])
    for (const x of r.skipped) expect(x.why.length).toBeGreaterThan(10)
  })
  it('a file with nothing but skipped things is refused, with the reasons', () => {
    const r = validateSettingsImport({ cameraId: 'gphoto2:1', printerName: 'P' })
    expect(r.ok).toBe(false); expect(r.skipped).toHaveLength(2); expect(r.errors[0]).toMatch(/nothing in this file/)
  })
  it('carries every newer setting, checked', () => {
    const r = validateSettingsImport({
      preview: 'webcam', turn: 270, autoSize: false, autoDisplay: false, showResult: false, mirrorDisplay: true, activeExhibitId: 'titanic', currency: 'eur', retentionDays: 99999,
      paper: { capacity: 700, left: 3, warnAt: 5000 }, packages: [{ id: 'a', name: ' 2 prints ', price: 20, prints: 2 }, { name: 'digital', price: 9.999, prints: 0, digital: true }],
      keyProfiles: [{ id: 'm', name: 'morning', key: { similarity: 9, mode: 'chroma', stage: { left: 0.2 } } }]
    })
    expect(r.errors).toEqual([])
    expect(r.settings).toMatchObject({ preview: 'webcam', turn: 270, autoSize: false, autoDisplay: false, showResult: false, mirrorDisplay: true, activeExhibitId: 'titanic', currency: 'EUR', retentionDays: 3650 })
    expect(r.settings!.paper).toEqual({ capacity: 700, left: 700, warnAt: 700 })
    expect(r.skipped.map(x => x.key)).toEqual(['paper.left'])
    expect(r.settings!.packages).toEqual([{ id: 'a', name: '2 prints', price: 20, prints: 2 }, { id: 'pack-2', name: 'digital', price: 10, prints: 0, digital: true }])
    expect(r.settings!.keyProfiles![0]).toMatchObject({ id: 'm', name: 'morning', key: { similarity: 1, mode: 'chroma', stage: { left: 0.2, right: 0, top: 0, bottom: 0 } } })
  })
  it('refuses wrong values in the newer settings', () => {
    for (const bad of [{ preview: 'phone' }, { turn: 45 }, { autoSize: 'yes' }, { mirrorDisplay: 1 }, { currency: 'dollars' }, { paper: { left: 4 } }, { packages: 'two' }, { packages: [{ name: '', price: 1, prints: 1 }] },
      { packages: [{ name: 'a', price: -1, prints: 1 }] }, { packages: [{ name: 'a', price: 1, prints: 99 }] }, { keyProfiles: [{ name: '', key: {} }] }, { keyProfiles: [{ name: 'x', key: { mode: 'magic' } }] }, { activeExhibitId: 4 }, { retentionDays: 'a week' }]) {
      const r = validateSettingsImport(bad)
      expect(r.ok, JSON.stringify(bad)).toBe(false); expect(r.settings).toBeUndefined()
    }
  })
  it('does not point a setting at something this booth does not have', () => {
    const ctx = { exhibits: ['general', 'titanic'], scenes: ['s1'], layouts: ['classic-4x6'], files: [] as string[] }
    const r = validateSettingsImport({ venueName: 'a', activeExhibitId: 'mars', defaultLayoutId: 'fancy', brand: { accent: '#112233', logoFile: 'logos/other.png' }, staff: { ...DEFAULT_SETTINGS.staff, defaultSceneId: 'gone' } }, ctx)
    expect(r.ok).toBe(true)
    expect(r.settings!.activeExhibitId).toBeUndefined(); expect(r.settings!.defaultLayoutId).toBeUndefined()
    expect(r.settings!.brand).toEqual({ accent: '#112233' }); expect(r.settings!.staff!.defaultSceneId).toBeUndefined()
    expect(r.skipped.map(x => x.key).sort()).toEqual(['activeExhibitId', 'brand.logoFile', 'defaultLayoutId', 'staff.defaultSceneId'])
    const ok = validateSettingsImport({ activeExhibitId: 'titanic', defaultLayoutId: 'classic-4x6', staff: { ...DEFAULT_SETTINGS.staff, defaultSceneId: 's1' } }, ctx)
    expect(ok.settings).toMatchObject({ activeExhibitId: 'titanic', defaultLayoutId: 'classic-4x6', staff: { defaultSceneId: 's1' } }); expect(ok.skipped).toEqual([])
  })
  it('lists what it does not know instead of dropping it in silence', () => {
    const r = validateSettingsImport({ venueName: 'a', evil: 1 })
    expect(r.ok).toBe(true); expect(r.skipped).toEqual([{ key: 'evil', why: expect.stringMatching(/not a setting/) }])
  })
  it('an export of a full setup comes back in whole, minus what must not travel', () => {
    const s: AdminSettings = { ...base(), packages: [{ id: 'p', name: 'one print', price: 12, prints: 1 }], currency: 'USD', keyProfiles: [{ id: 'k', name: 'evening', key: { ...DEFAULT_KEY } }], preview: 'none', turn: 90, autoSize: false, retentionDays: 14 }
    const r = validateSettingsImport(JSON.parse(exportSettingsJson(s)))
    expect(r.ok).toBe(true); expect(r.skipped).toEqual([])
    expect(r.settings).toMatchObject({ packages: s.packages, currency: 'USD', keyProfiles: s.keyProfiles, preview: 'none', turn: 90, autoSize: false, retentionDays: 14, activeExhibitId: 'titanic' })
    expect(r.settings!.key!.stage).toEqual(s.key.stage)
  })
  it('applying an import keeps this booth’s key, pin, machines and paper count', () => {
    const here = base()
    const file = validateSettingsImport({ venueName: 'other', brand: { accent: '#00ff00' }, staff: { ...DEFAULT_SETTINGS.staff, copies: 3 }, share: { enabled: true, baseUrl: 'https://b.dev', venueId: 'w' }, paper: { capacity: 200, warnAt: 10 } }).settings!
    const next = applyImport({ ...here, staff: { ...here.staff!, defaultSceneId: 'mine' } }, file)
    expect(next).toMatchObject({ venueName: 'other', adminPin: '1234', cameraId: 'gphoto2:usb1', printerName: 'DNP', brand: { accent: '#00ff00', logoFile: 'logos/a.png' } })
    expect(next.staff).toMatchObject({ copies: 3, defaultSceneId: 'mine' })
    // the file names another server: this booth's key stays, but nothing is sent there until a person switches sharing on
    expect(next.share).toEqual({ enabled: false, baseUrl: 'https://b.dev', venueId: 'w', apiKey: 'SECRET', retentionDays: 30 })
    expect(next.paper).toEqual({ capacity: 200, warnAt: 10, left: 120 })
    expect(mergeImportedPaper(undefined, { capacity: 300, left: 300, warnAt: 20 })).toEqual({ capacity: 300, left: 300, warnAt: 20 })
    expect(mergeImportedPaper({ capacity: 400, left: 390, warnAt: 25 }, { capacity: 300, left: 300, warnAt: 20 }).left).toBe(300)
  })
})

describe('a settings file never starts sending photos somewhere new', () => {
  const mine: ShareSettings = { enabled: false, baseUrl: 'https://a.dev', venueId: 'v', apiKey: 'SECRET', retentionDays: 30 }
  const file = (baseUrl: string, enabled = true) => ({ share: { enabled, baseUrl, venueId: 'v', apiKey: 'THEIRS' } })
  it('the same address: sharing may come on, with this booth’s own key', () => {
    expect(sameShareAddress('https://A.dev/', 'https://a.dev')).toBe(true); expect(sameShareAddress('', '')).toBe(false); expect(sameShareAddress('https://a.dev', 'https://b.dev')).toBe(false)
    const r = validateSettingsImport(file('https://a.dev/'), { share: mine })
    expect(r.ok).toBe(true); expect(r.skipped.map(x => x.key)).toEqual(['share.apiKey'])
    expect(mergeImportedShare(mine, r.settings!.share!)).toMatchObject({ enabled: true, apiKey: 'SECRET', baseUrl: 'https://a.dev' })
  })
  it('another address: the address is taken, sharing is switched off, and the person is told', () => {
    const r = validateSettingsImport(file('https://elsewhere.example'), { share: { ...mine, enabled: true } })
    expect(r.ok).toBe(true); expect(r.skipped.map(x => x.key)).toEqual(['share.apiKey', 'share.enabled'])
    expect(r.skipped[1].why).toMatch(/switched off/)
    const m = mergeImportedShare({ ...mine, enabled: true }, r.settings!.share!)
    expect(m).toMatchObject({ enabled: false, baseUrl: 'https://elsewhere.example', apiKey: 'SECRET' }); expect(JSON.stringify(m)).not.toContain('THEIRS')
  })
  it('no key on this booth: sharing stays off, and the person is told why', () => {
    for (const share of [null, { ...mine, apiKey: '' }]) {
      const r = validateSettingsImport(file('https://a.dev'), { share })
      expect(r.skipped.map(x => x.key)).toEqual(['share.apiKey', 'share.enabled']); expect(r.skipped[1].why).toMatch(/key/)
      expect(mergeImportedShare(share ?? undefined, r.settings!.share!).enabled).toBe(false)
    }
    // a file that has sharing off says nothing about switching, and switches a running booth off
    const off = validateSettingsImport(file('https://a.dev', false), { share: { ...mine, enabled: true } })
    expect(off.skipped.map(x => x.key)).toEqual(['share.apiKey']); expect(mergeImportedShare({ ...mine, enabled: true }, off.settings!.share!).enabled).toBe(false)
    expect(settingName('share.enabled')).toBe('sharing switched on')
  })
})

describe('the key that takes the photo', () => {
  it('cannot be a key the staff screen already uses', () => {
    // every key the staff screen acts on (with space as the photo key) must be refused here
    const all = ['Escape', ...'123456789', 'ArrowLeft', 'ArrowRight', 'p', 'P', 'r', 'R', '[', ']', 'f', 'F', 'b', 'B', 't', 'T', '?']
    for (const k of all) { expect(actionForKey(k, ' ', false), k).not.toBeNull(); expect(isReservedCaptureKey(k), k).toBe(true) }
    for (const k of ['F5', 'F11', 'F12', 'Tab']) expect(isReservedCaptureKey(k), k).toBe(true)
  })
  it('can be any key that does nothing else', () => {
    for (const k of [' ', 'Enter', 'PageDown', 'PageUp', 'g', 'x', '0', 'ArrowUp']) { expect(isReservedCaptureKey(k), k).toBe(false); if (k !== ' ') expect(actionForKey(k, ' ', false), k).toBeNull() }
  })
})

describe('what the booth says about itself (same words as the booth check)', () => {
  it('camera', () => {
    expect(cameraLine({ state: 'ready', label: 'logitech brio' })).toEqual({ light: 'ok', text: 'logitech brio is ready.' })
    expect(cameraLine({ state: 'starting', label: 'webcam' })).toEqual({ light: 'off', text: 'looking for webcam…' })
    expect(cameraLine({ state: 'problem', label: 'webcam', message: 'no webcam found. plug one in and it starts by itself.' })).toEqual({ light: 'bad', text: 'no webcam found. plug one in and it starts by itself.' })
    expect(cameraLine({ state: 'ready', label: 'canon', hint: 'photos work, but there is no live picture.' }).light).toBe('warn')
  })
  it('printer: never says ready when it does not know', () => {
    expect(printerLine(undefined)).toEqual({ light: 'off', text: 'looking for the printer…' })
    expect(printerLine({ state: 'pdf', message: 'no printer is chosen, so prints are saved as pdf files.', waiting: 0 })).toEqual({ light: 'warn', text: 'no printer is chosen, so prints are saved as pdf files.' })
    expect(printerLine({ state: 'ready', name: 'DNP', label: 'DNP DS620', waiting: 0 })).toEqual({ light: 'ok', text: 'dnp ds620 is ready.' })
    expect(printerLine({ state: 'busy', label: 'DNP', waiting: 2 }).text).toBe('dnp is printing, 2 waiting.')
    expect(printerLine({ state: 'missing', label: 'DNP', message: '“dnp” isn’t connected.', waiting: 0 }).light).toBe('bad')
    expect(printerLine({ state: 'offline', label: 'DNP', waiting: 0 }).light).toBe('bad')
    const unknown = printerLine({ state: 'unknown', label: 'DNP', waiting: 0 })
    expect(unknown.light).toBe('off'); expect(unknown.text).not.toMatch(/is ready/)
  })
  it('paper, space, guest screen, verdict', () => {
    expect(paperLine(undefined).light).toBe('off')
    expect(paperLine(DEFAULT_PAPER)).toEqual({ light: 'ok', text: 'about 400 of 400 prints left on this roll.' })
    expect(paperLine({ capacity: 400, left: 20, warnAt: 25 }).light).toBe('warn'); expect(paperLine({ capacity: 400, left: 0, warnAt: 25 }).light).toBe('bad')
    expect(spaceLine(undefined).text).toBe('free space is unknown.')
    expect(spaceLine(1.26)).toEqual({ light: 'bad', text: '1.3 gb free. delete old photos or files before you start.' })
    expect(spaceLine(7.5).light).toBe('warn'); expect(spaceLine(212.4, 2)).toEqual({ light: 'ok', text: '212 gb free. 2 photos are waiting to go online.' })
    expect(screenLine(true).light).toBe('ok'); expect(screenLine(false, 2).text).toMatch(/second screen is connected/); expect(screenLine(false, 1).text).toMatch(/^optional/)
    expect(screenLine(true, 2).text).toMatch(/guests see themselves/); expect(screenLine(true, 1)).toEqual({ light: 'ok', text: 'open in its own window on this screen. plug in a second screen and guests can see themselves.' })
    expect(verdictLine(['ok', 'off'])).toBe('everything looks good'); expect(verdictLine(['bad', 'warn'])).toBe('1 thing needs a hand first'); expect(verdictLine(['warn', 'warn'])).toMatch(/2 things to look at/)
  })
})

describe('scenes', () => {
  const exhibits = [{ id: 'general', name: 'General' }, { id: 'titanic', name: 'Titanic', folder: 'titanic', builtIn: true }, { id: 'cats-dogs', name: 'Cats & Dogs', folder: 'cats-and-dogs', builtIn: true }, { id: 'ours', name: 'Ours', folder: 'our-show' }]
  const scenes = [
    { file: 'exhibits/general/savanna.jpg', thumb: 'exhibits/general/thumbs/savanna.jpg' },
    { file: 'exhibits/general/museum-hall.jpg', thumb: 'backgrounds/general-museum-hall.thumb.jpg' }, // trimmed here: the small copy was made again
    { file: 'exhibits/titanic/the-wreck.jpg', thumb: 'exhibits/titanic/thumbs/the-wreck.jpg' },
    { file: 'exhibits/cats-and-dogs/a.jpg', thumb: 'backgrounds/x.thumb.jpg' },
    { file: 'exhibits/our-show/01.jpg', thumb: 'backgrounds/ours-01.thumb.jpg' },
    { file: 'backgrounds/scene-abc.jpg', thumb: 'backgrounds/scene-abc.thumb.jpg' }
  ]
  it('knows which scenes came with the app', () => {
    const b = builtInFolders(scenes, exhibits, [{ folder: 'mars' }])
    expect([...b].sort()).toEqual(['cats-and-dogs', 'general', 'mars', 'titanic'])
    expect(scenes.map(s => sceneOrigin(s, b))).toEqual(['built-in', 'built-in', 'built-in', 'built-in', 'folder', 'own'])
  })
  it("a venue's own folder with a removed scene is still the venue's own", () => {
    // the removed list also offers the venue's own folders back; that must not make their other scenes look built-in
    const b = builtInFolders(scenes, exhibits, [{ folder: 'mars' }, { folder: 'our-show', own: true }])
    expect(b.has('our-show')).toBe(false); expect(b.has('mars')).toBe(true)
    expect(sceneOrigin({ file: 'exhibits/our-show/01.jpg' }, b)).toBe('folder')
  })
  it('says what removing really does, for each kind', () => {
    expect(removeSceneWords('the wreck', 'built-in').body).toMatch(/can be undone/)
    // a scene from the venue's own folder: the file stays, and the booth offers it back
    const fromFolder = removeSceneWords('01', 'folder')
    expect(fromFolder.body).toMatch(/can be undone/); expect(fromFolder.body).toMatch(/removed scenes/); expect(fromFolder.yes).toBe('remove')
    expect(removeExhibitWords('pack', ['folder', 'folder'], false).body).toMatch(/2 scenes from your own exhibit folder: the files stay on this computer and can be brought back/)
    const own = removeSceneWords('mine', 'own')
    expect(own.title).toMatch(/for good/); expect(own.body).toMatch(/cannot be brought back/)
    const ex = removeExhibitWords('mixed', ['built-in', 'built-in', 'own'], true)
    expect(ex.body).toMatch(/2 scenes came with the app and can be brought back/); expect(ex.body).toMatch(/1 scene kept only on this booth \(added here\): its picture is deleted for good/); expect(ex.body).toMatch(/goes back to the general scenes/)
    expect(ex.yes).toBe('remove, and delete those pictures'); expect(removeExhibitWords('b', ['built-in'], false).yes).toBe('remove')
  })
  it('finds by any part of a name', () => {
    expect(matches('tut', 'King Tut')).toBe(true); expect(matches('van go', 'Van Gogh', 'amsterdam')).toBe(true); expect(matches('', 'x')).toBe(true); expect(matches('mars', 'Oceans', undefined)).toBe(false)
  })
  it('keeps only the parts of a look that differ from the usual one', () => {
    const usual = { shadow: 0.5, wall: 0, wrap: 0.35, match: 0.35 }
    expect(cleanLook({ shadow: 0.5, wall: 0, wrap: 0.35, match: 0.35 }, usual)).toBeUndefined()
    expect(cleanLook({ shadow: 0.5, wall: 0.4, wrap: 0.35 }, usual)).toEqual({ wall: 0.4 })
    expect(cleanLook({ shadow: 7 }, usual)).toEqual({ shadow: 1 })
    expect(cleanLook(undefined, usual)).toBeUndefined()
  })
  it('hides test photos and ones taken off the list', () => {
    expect(realSessions([{ id: 'a', test: true, printed: 1 }, { id: 'b', printed: 1 }, { id: 'c', removed: true, printed: 1 }] as never).map(s => s.id)).toEqual(['b'])
  })
})

describe('print layouts', () => {
  const l = { id: 'x', name: ' Summer ', size: '4x6' as const, photosPerSheet: 1 as const, showLogo: true, qrCode: false }
  it('tidies a layout and keeps only what is set', () => {
    const c = checkLayout({ ...l, style: 'card', paper: '#FFFFFF', ink: undefined, footerText: '  hello ', showTicket: true, template: 'templates/x.png', windows: [] })
    expect(c.ok).toBe(true)
    expect(c.layout).toEqual({ id: 'x', name: 'Summer', size: '4x6', photosPerSheet: 1, showLogo: true, qrCode: false, footerText: 'hello' })
    const full = checkLayout({ ...l, style: 'full', paper: '#101010', ink: '#FFEEDD', showTicket: false, footerText: '', template: 'templates/x.png', windows: [{ x: 0, y: 0, w: 0.5, h: 0.5 }], wide: true }).layout
    expect(full).toMatchObject({ style: 'full', paper: '#101010', ink: '#ffeedd', showTicket: false, footerText: '', template: 'templates/x.png', wide: true })
  })
  it('refuses a layout without a name or with a colour that is not one', () => {
    expect(checkLayout({ ...l, name: ' ' }).errors.name).toBeTruthy()
    expect(checkLayout({ ...l, paper: 'white' }).errors.paper).toBeTruthy(); expect(checkLayout({ ...l, ink: '#12' }).ok).toBe(false)
    expect(checkLayout({ ...l, photosPerSheet: 9 as never }).layout.photosPerSheet).toBe(4)
  })
  it('knows where the words under the photo come from', () => {
    expect(footerMode({})).toBe('venue'); expect(footerMode({ footerText: '' })).toBe('none'); expect(footerMode({ footerText: 'hi' })).toBe('own')
    expect(layoutLine(l)).toBe('4 x 6 in · 1 photo'); expect(layoutLine({ ...l, size: '2x6-strip', photosPerSheet: 3 })).toBe('two 2 x 6 in strips · 3 photos')
    expect(layoutLine({ ...l, template: 't.png', windows: [{ x: 0, y: 0, w: 1, h: 1 }] })).toMatch(/your artwork/)
  })
  it('makes ids nobody else has', () => {
    expect(freshId('Summer Card!', [])).toBe('summer-card'); expect(freshId('Summer card', ['summer-card', 'summer-card-2'])).toBe('summer-card-3'); expect(freshId('!!!', [], 'layout')).toBe('layout')
    expect(freshId('é', ['e'])).toBe('e-2')
  })
})

describe('what the counter sells', () => {
  it('accepts tidy rows and gives each an id', () => {
    const c = checkPackages([{ id: '', name: ' 2 prints ', price: 20, prints: 2 }, { id: 'p', name: 'big', price: 17.5, prints: 0 }])
    expect(c.ok).toBe(true); expect(c.packages).toEqual([{ id: '2-prints', name: '2 prints', price: 20, prints: 2 }, { id: 'p', name: 'big', price: 17.5, prints: 0 }])
  })
  it('says what is wrong with a row', () => {
    const c = checkPackages([{ id: 'a', name: '', price: 1, prints: 1 }, { id: 'b', name: 'x', price: '', prints: 1 }, { id: 'c', name: 'x', price: 1, prints: 1.5 }, { id: 'd', name: 'ok', price: 0, prints: 10 }])
    expect(c.ok).toBe(false); expect(Object.keys(c.errors)).toEqual(['0', '1', '2']); expect(c.packages).toHaveLength(1)
    expect(checkPackages(Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, name: 'x', price: 1, prints: 1 }))).ok).toBe(false)
  })
  it('knows a currency code from a word', () => {
    expect(isCurrency('usd')).toBe(true); expect(isCurrency('EUR')).toBe(true); expect(isCurrency('dollars')).toBe(false); expect(isCurrency(5)).toBe(false)
  })
})

describe('lighting setups and small checks', () => {
  it('compares green-screen values whatever order they are in', () => {
    const a = { ...DEFAULT_KEY, stage: { left: 0.1, right: 0, top: 0, bottom: 0 } }
    const b = { stage: { bottom: 0, top: 0, right: 0, left: 0.1 }, mode: 'auto' as const, edgeShrink: 0, spill: 0.5, smoothness: 0.1, similarity: 0.4, keyColor: [0, 177, 64] as [number, number, number] }
    expect(sameKey(a, b)).toBe(true); expect(JSON.stringify(orderKey(b))).toBe(JSON.stringify(orderKey(a)))
    expect(sameKey(a, DEFAULT_KEY)).toBe(false); expect(sameKey(undefined, DEFAULT_KEY)).toBe(false)
    // an empty stage is the same as none, and is not kept
    expect('stage' in orderKey({ ...DEFAULT_KEY, stage: { left: 0, right: 0, top: 0, bottom: 0 } })).toBe(false)
  })
  it('names for lighting setups', () => {
    expect(profileNameProblem(' ', [])).toBeTruthy(); expect(profileNameProblem('Morning', ['morning '])).toMatch(/already/); expect(profileNameProblem('evening', ['morning'])).toBeUndefined()
    expect(profileNameProblem('x'.repeat(41), [])).toBeTruthy()
  })
  it('numbers and pins', () => {
    expect(wholeNumber(5, 1, 10, 'copies')).toEqual({ value: 5 }); expect(wholeNumber('', 1, 10, 'copies').error).toMatch(/copies must be/); expect(wholeNumber(1.5, 1, 10, 'x').error).toBeTruthy(); expect(wholeNumber(11, 1, 10, 'x').error).toBeTruthy()
    expect(pinProblem('1234', '0000', '5555', '5555')).toMatch(/current pin/); expect(pinProblem('1234', '1234', '12', '12')).toMatch(/4 to 8 digits/)
    expect(pinProblem('1234', '1234', '5555', '5556')).toMatch(/not the same/); expect(pinProblem('1234', '1234', '1234', '1234')).toMatch(/same as the old/); expect(pinProblem('1234', '1234', '5555', '5555')).toBeUndefined()
  })
  it('settings typed for VenueSettings still fit', () => {
    const s: VenueSettings = structuredClone(DEFAULT_SETTINGS)
    expect(settingsPatch(s, { ...s, mode: 'kiosk' })).toEqual({ mode: 'kiosk' })
  })
})


describe('the settings page: one draft, only what was changed', () => {
  const saved = (): AdminSettings => ({ ...structuredClone(DEFAULT_SETTINGS), retentionDays: 30 })
  it('shows what is saved, with the person’s changes on top', () => {
    const d = settingsToDraft(saved())
    expect(d).toMatchObject({ venueName: 'your venue', accent: '#B80021', mode: 'staff', autoPrint: false, copies: 1, ticketPrefix: 'A', captureKey: ' ', staffCountdown: 3, autoSize: true, idleTimeoutSec: 60, countdownSec: 3, maxPrints: 2, packages: [], currency: 'USD', keepForever: false, keepDays: 30 })
    expect(settingsToDraft({ ...saved(), retentionDays: 0 })).toMatchObject({ keepForever: true, keepDays: 30 })
    expect(draftView(saved(), { venueName: 'x' }).venueName).toBe('x')
  })
  it('a value put back to what is saved is no longer a change', () => {
    let e: SettingsEdits = editDraft(saved(), {}, { venueName: 'new' })
    expect(e).toEqual({ venueName: 'new' })
    e = editDraft(saved(), e, { copies: 2 }); expect(Object.keys(e).sort()).toEqual(['copies', 'venueName'])
    e = editDraft(saved(), e, { venueName: 'your venue' }); expect(e).toEqual({ copies: 2 })
    e = editDraft(saved(), e, { copies: 1 }); expect(e).toEqual({})
    expect(editDraft(saved(), {}, { packages: [] })).toEqual({})
  })
  it('sends only the changed setting, even when the page was opened long ago', () => {
    const opened = saved()
    const edits = editDraft(opened, {}, { venueName: 'museum of light' })
    // meanwhile: paper counted down, a printer chosen, the staff screen remembered a scene
    const now: AdminSettings = { ...opened, paper: { capacity: 400, left: 371, warnAt: 25 }, printerName: 'DNP', staff: { ...opened.staff!, defaultSceneId: 'titanic-bow' } }
    const patch = settingsPatch(now, applyEdits(now, edits))
    expect(patch).toEqual({ venueName: 'museum of light' })
    const disk = afterSave(now, patch)
    expect(disk.paper.left).toBe(371); expect(disk.printerName).toBe('DNP'); expect(disk.staff.defaultSceneId).toBe('titanic-bow')
  })
  it('a staff option is sent alone and keeps what the staff screen saved', () => {
    const now: AdminSettings = { ...saved(), staff: { ...DEFAULT_SETTINGS.staff!, defaultSceneId: 's1', copies: 1 } }
    const patch = settingsPatch(now, applyEdits(now, { copies: 3, ticketPrefix: 'b' }))
    expect(patch).toEqual({ staff: { copies: 3, ticketPrefix: 'B' } })
    expect(afterSave(now, patch).staff).toEqual({ autoPrint: false, copies: 3, ticketPrefix: 'B', captureKey: ' ', countdownSec: 3, defaultSceneId: 's1' })
  })
  it('every kind of change ends up as the right setting', () => {
    const now = saved()
    const next = applyEdits(now, { accent: '#112233', mode: 'kiosk', autoPrint: true, captureKey: 'Enter', staffCountdown: 0, autoSize: false, welcomeText: ' hi ', idleTimeoutSec: 90, countdownSec: 5, maxPrints: 4,
      packages: [{ id: '', name: '1 print', price: 12, prints: 1 }], currency: 'eur', keepForever: true })
    expect(next).toMatchObject({ brand: { accent: '#112233' }, mode: 'kiosk', staff: { autoPrint: true, captureKey: 'Enter', countdownSec: 0, copies: 1 }, autoSize: false, welcomeText: 'hi', idleTimeoutSec: 90, countdownSec: 5, maxPrintsPerSession: 4,
      packages: [{ id: '1-print', name: '1 print', price: 12, prints: 1 }], currency: 'EUR', retentionDays: 0 })
    expect(applyEdits({ ...now, retentionDays: 0 }, { keepForever: false }).retentionDays).toBe(30)
    expect(applyEdits(now, { keepDays: 7 }).retentionDays).toBe(7)
    expect(applyEdits({ ...now, packages: [{ id: 'a', name: 'a', price: 1, prints: 1 }] }, { packages: [] }).packages).toBeUndefined()
    expect(settingsPatch(now, applyEdits(now, {}))).toEqual({})
  })
  it('only what the person changed can stop a save', () => {
    const broken: AdminSettings = { ...saved(), venueName: '', idleTimeoutSec: 5 } // already like this on the booth
    expect(draftOk(checkDraft(draftView(broken, {}), {}))).toBe(true)
    const e = checkDraft(draftView(saved(), { venueName: ' ', accent: 'red', copies: 99, ticketPrefix: '', captureKey: 'b', staffCountdown: 11, idleTimeoutSec: 5, countdownSec: '', maxPrints: 0, keepDays: 0, packages: [{ id: 'a', name: '', price: 1, prints: 1 }], currency: 'xx' }),
      { venueName: ' ', accent: 'red', copies: 99, ticketPrefix: '', captureKey: 'b', staffCountdown: 11, idleTimeoutSec: 5, countdownSec: '', maxPrints: 0, keepDays: 0, packages: [], currency: 'xx' })
    expect(Object.keys(e).sort()).toEqual(['accent', 'captureKey', 'copies', 'countdownSec', 'currency', 'idleTimeoutSec', 'keepDays', 'maxPrints', 'rows', 'staffCountdown', 'ticketPrefix', 'venueName'])
    expect(e.captureKey).toMatch(/already used/)
  })
  it('knows when a change deletes photos sooner', () => {
    expect(deletesSooner(30, 7)).toBe(true); expect(deletesSooner(0, 30)).toBe(true); expect(deletesSooner(undefined, 10)).toBe(true)
    expect(deletesSooner(30, 60)).toBe(false); expect(deletesSooner(30, 0)).toBe(false); expect(deletesSooner(30, 30)).toBe(false)
  })
  it('has a plain name for every setting a file can carry or skip', () => {
    const full = validateSettingsImport({ ...JSON.parse(exportSettingsJson({ ...base(), packages: [{ id: 'p', name: 'p', price: 1, prints: 1 }], currency: 'USD', keyProfiles: [], preview: 'auto', turn: 0, autoSize: true, autoDisplay: true, showResult: true, mirrorDisplay: false, retentionDays: 3 })),
      adminPin: '1', cameraId: 'c', webcam: {}, printerName: 'p', hotFolder: 'h' })
    expect(full.ok).toBe(true)
    for (const k of [...Object.keys(full.settings!), ...full.skipped.map(x => x.key)]) expect(SETTING_NAMES[k], k).toBeTruthy()
    expect(settingName('evil')).toBe('“evil”')
  })
})


describe('green screen and booth test, in plain words', () => {
  it('says how the people were cut out, and when that was not the way it was set up', () => {
    expect(cutoutWords('auto', 'chroma', 0.62)).toEqual({ fine: true, text: 'the green screen was removed. 62% of the picture was green screen.' })
    expect(cutoutWords('auto', 'ai').fine).toBe(false); expect(cutoutWords('ai', 'ai').fine).toBe(true)
    expect(cutoutWords('ai', 'chroma').fine).toBe(false); expect(cutoutWords('auto', 'hybrid').fine).toBe(true)
    // the booth wanted to step in and could not: that is not reported as a clean result
    expect(cutoutWords('auto', 'chroma', 0.01, 'ai').fine).toBe(false); expect(cutoutWords('auto', 'chroma', 0.5, 'chroma').fine).toBe(true)
    for (const t of [cutoutWords('auto', 'ai').text, cutoutWords('ai', 'chroma').text]) expect(t).not.toMatch(/\bai\b|chroma|key\b/)
  })
  it('gives advice that names the sliders as the page names them', () => {
    expect(keyAdvice({ coverage: 0.5, edgeNoise: 0.1 })).toEqual([])
    expect(keyAdvice({ coverage: 0.02, edgeNoise: 0.1 })[0]).toContain(KEY_SLIDERS[0].label)
    expect(keyAdvice({ coverage: 0.95, edgeNoise: 0.5 })).toHaveLength(2)
    expect(keyAdvice({ coverage: 0.5, edgeNoise: 0 })[0]).toContain(KEY_SLIDERS[1].label)
  })
  it('sums up a booth test', () => {
    const run = (states: TestStep['state'][]) => freshSteps().map((s, i) => ({ ...s, state: states[i] ?? 'ok', ms: 10 }))
    expect(testVerdict(freshSteps()).light).toBe('off')
    expect(testVerdict(run([]))).toEqual({ light: 'ok', text: 'every step worked.' })
    expect(testVerdict(run(['ok', 'warn'])).light).toBe('warn')
    const bad = testVerdict(run(['bad', 'warn'])); expect(bad.light).toBe('bad'); expect(bad.text).toMatch(/1 step did not work: take a photo/)
    expect(stepsToTimings(run(['bad', 'ok', 'skip'])).map(t => t.ok)).toEqual([false, true, true, true, true])
    // the practice print step says in its name that no paper is used
    expect(freshSteps().find(s => s.id === 'queue')!.title).toMatch(/no paper/)
  })
})

describe('green screen page: what is sent, and sliders with no dead travel', () => {
  const saved = { ...DEFAULT_KEY, stage: { left: 0.1, right: 0, top: 0, bottom: 0 } }
  it('sends nothing when nothing was changed, whatever the order of the values', () => {
    expect(keyEdits(saved, { mode: 'auto', stage: { bottom: 0, top: 0, right: 0, left: 0.1 }, edgeShrink: 0, spill: 0.5, smoothness: 0.1, similarity: 0.4, keyColor: [0, 177, 64] })).toEqual({})
  })
  it('sends only the changed values, and a part of the picture that was taken away as an explicit undefined', () => {
    expect(keyEdits(saved, { ...saved, similarity: 0.5 })).toEqual({ similarity: 0.5 })
    const cleared = keyEdits(saved, { ...DEFAULT_KEY })
    expect(Object.keys(cleared)).toEqual(['stage']); expect(cleared.stage).toBeUndefined()
    // an all-zero part is the same as none
    expect(keyEdits({ ...DEFAULT_KEY }, { ...DEFAULT_KEY, stage: { left: 0, right: 0, top: 0, bottom: 0 } })).toEqual({})
  })
  it('puts the changes onto what the booth has now, so a value changed elsewhere meanwhile survives', () => {
    const edits = keyEdits(saved, { ...saved, spill: 0.2 })
    const fresh = { ...saved, mode: 'chroma' as const }   // someone picked another way of cutting out in the meantime
    expect(applyKeyEdits(fresh, edits)).toEqual({ ...saved, mode: 'chroma', spill: 0.2 })
    const next = applyKeyEdits(saved, keyEdits(saved, { ...DEFAULT_KEY }))
    expect('stage' in next).toBe(false)
    // and the same through the real settings store: the stage is gone on disk, the staff console recognises the setup
    const base0 = { ...structuredClone(DEFAULT_SETTINGS), key: saved }
    const stored = JSON.parse(JSON.stringify(mergeSettings(base0, settingsPatch(base0, { ...base0, key: next }))))
    expect(stored.key).toEqual(DEFAULT_KEY); expect(JSON.stringify(stored.key)).toBe(JSON.stringify(orderKey(DEFAULT_KEY)))
  })
  it('tidies the part of the picture to use', () => {
    expect(cleanStage({ left: 0.6, top: -1 })).toEqual({ left: 0.45, right: 0, top: 0, bottom: 0 })
    expect(cleanStage({ left: 0, right: 0, top: 0, bottom: 0 })).toBeUndefined(); expect(cleanStage(undefined)).toBeUndefined()
    expect(cleanStage({ right: 0.12345 })!.right).toBe(0.123)
  })
  it('gives each slider only the travel that changes what the booth does', () => {
    const range = (id: 'similarity' | 'smoothness' | 'spill') => usefulRange(0, 1, 0.01, v => matteThresholds({ ...DEFAULT_KEY, [id]: v }))
    expect(range('spill')).toEqual([0, 0.5])            // twice the strength is already full strength
    const [slo, shi] = range('similarity'); expect(slo).toBe(0); expect(shi).toBeGreaterThan(0.8); expect(shi).toBeLessThan(0.9)
    expect(range('smoothness')).toEqual([0, 0.95])
    for (const id of ['similarity', 'smoothness', 'spill'] as const) {
      const [lo, hi] = range(id)
      expect(DEFAULT_KEY[id]).toBeGreaterThanOrEqual(lo); expect(DEFAULT_KEY[id]).toBeLessThanOrEqual(hi)
      expect(stable(matteThresholds({ ...DEFAULT_KEY, [id]: hi }))).toBe(stable(matteThresholds({ ...DEFAULT_KEY, [id]: 1 })))
    }
    expect(usefulRange(0, 4, 0.5, v => v)).toEqual([0, 4]); expect(usefulRange(0, 1, 0.1, () => 1)).toEqual([0, 1])
    expect(alongRange(0.25, [0, 0.5])).toBe('50%'); expect(alongRange(0.9, [0, 0.5])).toBe('100%')
  })
  it('says how the screen looks, for each way of cutting out', () => {
    const good = { score: 96, label: 'good' as const, tips: ['looks good. even light and clean edges.'] }
    expect(screenLook({ mode: 'auto', found: true, gaps: [], fixedPart: false, quality: good })).toEqual({ light: 'ok', title: 'the green screen looks good', tips: ['even light and clean edges. nothing to do.'] })
    const gap = screenLook({ mode: 'auto', found: true, gaps: ['top', 'left'], fixedPart: false, quality: good })
    expect(gap.light).toBe('warn'); expect(gap.tips[0]).toMatch(/past the screen at the top and left\. the booth leaves that part out by itself/)
    expect(screenLook({ mode: 'chroma', found: true, gaps: ['right'], fixedPart: false, quality: good }).tips[0]).toMatch(/find it in this picture/)
    expect(screenLook({ mode: 'auto', found: true, gaps: ['top'], fixedPart: true, quality: good }).light).toBe('ok')
    expect(screenLook({ mode: 'auto', found: false, gaps: [], fixedPart: false }).light).toBe('warn')
    expect(screenLook({ mode: 'chroma', found: false, gaps: [], fixedPart: false }).light).toBe('bad')
    expect(screenLook({ mode: 'ai', found: false, gaps: [], fixedPart: false }).light).toBe('off')
    const poor = screenLook({ mode: 'auto', found: true, gaps: [], fixedPart: false, quality: { score: 30, label: 'poor', tips: ['the screen is dark. turn up the lights that shine on it.'] }, advice: ['edges look fuzzy.'] })
    expect(poor.light).toBe('bad'); expect(poor.tips).toHaveLength(2)
    for (const t of [...gap.tips, ...poor.tips]) expect(t).not.toMatch(/chroma|key\b|stage|matte|similarity|spill/)
  })
})
