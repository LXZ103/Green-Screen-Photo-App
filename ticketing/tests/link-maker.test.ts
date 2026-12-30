// Making a named link: the words it stands for, what it refuses, whom a promo code belongs to, and the addresses it leads to.
import { beforeEach, describe, expect, it } from 'vitest'
import type { LinkInput, LinkPlace } from '../shared/api-marketing'
import { sql } from '../server/db/index'
import { campaignFor, longAddress, makeLink, promoForLink, shortAddress, wordsFor, type LinkForAddress } from '../server/domain/link-maker'
import { HttpError } from '../server/lib/http'
import { makeWorld, type World } from './helpers'

let w: World
beforeEach(async () => { w = await makeWorld() })

const FEVER = 'https://fever.example/m/1234'
const input = (over: Partial<LinkInput> = {}): LinkInput => ({ run_id: w.runId, place: 'poster', detail: null, name: 'tram poster', opens: 'own', fever_url: null, promo: null, ...over })
const who = (orgId = w.orgId) => ({ orgId, staffId: null, actor: 'an owner' })
const makes = (over: Partial<LinkInput> = {}, o: Parameters<typeof makeLink>[3] = {}, orgId?: string) => w.db.tx(tx => makeLink(tx, who(orgId), input(over), o))
const link = async (id: string) => (await w.db.one(sql`select * from links where id = ${id}`))!
/** what a refusal says: its code, and the field it stands beside */
const refusal = async (doing: Promise<unknown>) => { const e = await doing.then(() => { throw new Error('it was not refused') }, e => e); if (!(e instanceof HttpError)) throw e; return [e.status, e.code, e.fields ?? e.message] }

describe('the words of a link', () => {
  it('follow from where people see it', () => {
    const said: [LinkPlace, string | null, string, string, string | null][] = [
      ['poster', null, 'poster', 'print', null], ['poster', 'Main Station, Hall 2', 'poster', 'print', 'main-station-hall-2'], ['newsletter', 'whatever', 'newsletter', 'email', null],
      ['social', 'Instagram', 'instagram', 'social', null], ['ad', 'google', 'google', 'cpc', null], ['ad', 'Facebook', 'facebook', 'paid_social', null],
      ['partner', 'City Museum', 'city-museum', 'referral', null], ['other', 'taxi roof', 'taxi-roof', 'other', null], ['other', '駅', 'other', 'other', null],
    ]
    for (const [place, detail, source, medium, content] of said) expect(wordsFor(place, detail), `${place} ${detail}`).toEqual({ source, medium, content })
  })

  it('name the exhibition and the link in letters that every address takes', () => {
    expect(campaignFor('titanic-chicago', 'Tram poster, März!')).toBe('titanic-chicago-tram-poster-marz')
    expect(campaignFor(null, '  december   newsletter ')).toBe('all-december-newsletter')
    expect(campaignFor('titanic-chicago', '駅のポスター')).toBe('titanic-chicago-link')
    const long = campaignFor('titanic-chicago', 'a very long name of a link '.repeat(5))
    expect(long.length).toBeLessThanOrEqual(80)
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })
})

describe('making a link', () => {
  it('writes it down, with a code to print and a line in the activity list', async () => {
    const a = await link(await makes({ detail: ' Main Station ', name: ' tram poster ', opens: 'both', fever_url: `${FEVER}?utm_source=mine&lang=es&gclid=x#top`, promo: ' tram10 ' }))
    expect(a).toMatchObject({
      org_id: w.orgId, run_id: w.runId, name: 'tram poster', place: 'poster', detail: 'Main Station', source: 'poster', medium: 'print', campaign: `${w.slug}-tram-poster`, content: 'main-station',
      own_page: true, fever_url: `${FEVER}?lang=es#top`, promo: 'TRAM10', active: true, is_example: false,
    })
    expect(a.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/)   // nothing that looks like something else on a poster
    expect(await w.db.query(sql`select action, entity_id, detail from audit_log where action = 'link.made'`)).toEqual([{ action: 'link.made', entity_id: a.id, detail: { name: 'tram poster', place: 'poster' } }])
    // the front page, only at fever, and with words the app chose itself: a link of the examples leaves no line in the list
    const b = await link(await makes({ run_id: null, place: 'other', name: 'on sale', opens: 'fever', fever_url: FEVER }, { words: { source: 'waiting-list', medium: 'email', content: null }, example: true }))
    expect(b).toMatchObject({ run_id: null, own_page: false, fever_url: FEVER, campaign: 'all-on-sale', source: 'waiting-list', medium: 'email', is_example: true })
    expect(await w.db.query(sql`select action from audit_log where action = 'link.made'`)).toHaveLength(1)
  })

  it('refuses what cannot be, and says beside which field', async () => {
    const wrong = 'that is not a web address. it starts with https://'
    for (const place of ['social', 'ad', 'partner', 'other'] as const) expect(await refusal(makes({ place, detail: '  ' })), place).toEqual([400, 'detail_needed', { detail: 'say where people will see it' }])
    for (const fever_url of [null, '', 'fever.example/m/1', 'http://fever.example/m/1', 'javascript:alert(1)', 'https://localhost/x', 'https://me:secret@fever.example/', 'https://', `https://fever.example/${'x'.repeat(1000)}`]) {
      expect(await refusal(makes({ opens: 'fever', fever_url })), String(fever_url)).toEqual([400, 'not_an_address', { fever_url: wrong }])
    }
    expect(await refusal(makes({ run_id: 'run_none' }))).toEqual([404, 'not_found', 'that exhibition does not exist'])
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    expect(await refusal(makes({}, {}, 'org_other'))).toEqual([404, 'not_found', 'that exhibition does not exist'])
    expect(await w.db.query(sql`select id from links`)).toEqual([])
    expect((await link(await makes({ opens: 'own', fever_url: 'not looked at' }))).fever_url).toBeNull()
  })

  it('takes the reader\'s own address out of one that was copied from a newsletter: every guest would get to see it', async () => {
    const a = await link(await makes({ opens: 'fever', fever_url: `${FEVER}?email=sam%40example.com&lang=es&who=sam%252540example.com&to=sam%EF%BC%A0example.com&rate=20%25&sam@example.com#sam%40example.com` }))
    expect(a.fever_url).toBe(`${FEVER}?lang=es&rate=20%25`)
  })

  it('never gives two links the same name or the same words', async () => {
    const first = await link(await makes())
    expect(await refusal(makes({ name: 'TRAM poster' }))).toEqual([400, 'name_taken', { name: 'there is a link with that name already. choose another one' }])
    const [all, examples, other] = [await link(await makes({ run_id: null })), await link(await makes({}, { example: true })), await link(await makes({ name: 'tram-poster!' }))]
    expect([first, all, examples, other].map(l => l.campaign)).toEqual([`${w.slug}-tram-poster`, 'all-tram-poster', `${w.slug}-tram-poster-2`, `${w.slug}-tram-poster-3`])
    const long = 'x'.repeat(100), a = await link(await makes({ name: long })), b = await link(await makes({ name: `${long}y` }))
    expect([a.campaign.length, b.campaign.length, b.campaign.endsWith('-2')]).toEqual([80, 80, true])
    expect(new Set((await w.db.query(sql`select code from links`)).map(l => l.code)).size).toBe(6)
  })
})

describe('a promo code', () => {
  const promos = async () => Object.fromEntries((await w.db.query(sql`select name, promo from links`)).map(l => [l.name, l.promo]))
  it('belongs to one link', async () => {
    const id = await makes({ promo: 'TRAM10' })
    expect(await refusal(makes({ name: 'bus poster', promo: 'tram10' }))).toEqual([400, 'promo_taken', { promo: 'that code already belongs to “tram poster”' }])
    // the link that has it may keep it, and a company does not see the codes of another
    expect(await w.db.tx(tx => promoForLink(tx, w.orgId, id, ' tram10', false))).toBe('TRAM10')
    expect(await w.db.tx(tx => promoForLink(tx, w.orgId, id, '  ', false))).toBeNull()
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    expect((await link(await makes({ run_id: null, promo: 'TRAM10' }, {}, 'org_other'))).promo).toBe('TRAM10')
  })

  it('goes from an example to a real link, and an example does without one that is taken', async () => {
    await makes({ name: 'poster (example)', promo: 'TRAM10' }, { example: true })
    await makes({ promo: 'TRAM10' })
    expect(await promos()).toEqual({ 'poster (example)': null, 'tram poster': 'TRAM10' })
    await makes({ name: 'flyer (example)', promo: 'tram10' }, { example: true })
    expect(await promos()).toEqual({ 'poster (example)': null, 'tram poster': 'TRAM10', 'flyer (example)': null })
    // the same when a real link gets the code later
    await makes({ name: 'radio (example)', promo: 'RADIO' }, { example: true })
    const id = await makes({ name: 'radio' })
    expect(await w.db.tx(tx => promoForLink(tx, w.orgId, id, 'radio'))).toBe('RADIO')
    expect((await promos())['radio (example)']).toBeNull()
  })
})

describe('the addresses of a link', () => {
  const HERE = 'https://tickets.example.com'
  const of = (over: Partial<LinkForAddress> = {}): LinkForAddress => ({ slug: 'titanic-chicago', own_page: true, fever_url: `${FEVER}?lang=es`, source: 'poster', medium: 'print', campaign: 'titanic-chicago-tram', content: 'main-station', ...over })
  const WORDS = 'utm_source=poster&utm_medium=print&utm_campaign=titanic-chicago-tram&utm_content=main-station'

  it('are a short one for each page, and the long one that it stands for', () => {
    expect([shortAddress(HERE, 'K7QM2X', 'own'), shortAddress(HERE, 'K7QM2X', 'fever')]).toEqual([`${HERE}/go/K7QM2X`, `${HERE}/go/K7QM2X/fever`])
    expect(longAddress(of(), 'own', HERE)).toBe(`${HERE}/e/titanic-chicago?${WORDS}`)
    expect(longAddress(of({ slug: null, content: null }), 'own', HERE)).toBe(`${HERE}/?utm_source=poster&utm_medium=print&utm_campaign=titanic-chicago-tram`)
    expect(longAddress(of(), 'fever', HERE)).toBe(`${FEVER}?lang=es&${WORDS}`)
    expect(longAddress(of({ fever_url: null }), 'fever', HERE)).toBe(`${HERE}/e/titanic-chicago?${WORDS}`)   // there is no page at fever
  })

  it('take an ad\'s mark along and nothing else: mail tools add the reader\'s own address and number', () => {
    const came = new URLSearchParams('email=anna@example.com&mc_eid=77&gclid=Cj0K_x-1&fbclid=anna%40example.com&ttclid=a%2540b&msclkid=&page=2&utm_source=someone&utm_id=9&next=https://elsewhere.example')
    for (const page of ['own', 'fever'] as const) {
      const to = longAddress(of(), page, HERE, came)
      expect(to, page).toBe(`${longAddress(of(), page, HERE)}&gclid=Cj0K_x-1`)
      expect(to, page).not.toMatch(/@|%40|anna|mc_eid|elsewhere|someone/)
    }
    // each company's own, as long as the address stays one that every browser and every server takes
    const marks = longAddress(of(), 'own', HERE, new URLSearchParams({ gclid: 'g'.repeat(400), fbclid: 'f'.repeat(400), ttclid: 't'.repeat(400), msclkid: 'm'.repeat(400), twclid: 'w'.repeat(400), ScCid: 'snap', li_fat_id: 'l'.repeat(501) }))
    expect(marks.length).toBeLessThan(2000)
    expect([...new URL(marks).searchParams.keys()].filter(k => !k.startsWith('utm_'))).toEqual(['gclid', 'fbclid', 'ttclid', 'msclkid', 'ScCid'])
  })
})
