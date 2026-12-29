import { beforeEach, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { createDevice } from '../server/domain/auth'
import { buyer, makeWorld, type World } from './helpers'

// The photo booth's side of tickets: a booth computer with its own key looks a ticket up, uses a prepaid photo package, gives it back.

let w: World
let key = ''
type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>

/** a booth computer: its key and nothing else, no staff sign-in */
const booth = (k = key): Call => async (method, path, body) => {
  const res = await w.app.fetch(new Request('http://test' + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `Bearer ${k}` },
  }), { ip: '10.0.7.1' })
  return { status: res.status, data: await res.json() }
}

beforeEach(async () => {
  w = await makeWorld()
  key = (await createDevice(w.db, w.orgId, { kind: 'booth', name: 'by the exit' })).token
})

/** two adults for Thursday at 11:00 with two photo packages and an audio guide, paid */
async function buy(extra: Record<string, unknown> = {}): Promise<any> {
  const order = (await w.api('POST', '/api/orders', {
    run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 2 }],
    addons: [{ id: w.ids.photo, qty: 2 }, { id: w.ids.guide, qty: 1 }], buyer, locale: 'en', ...extra,
  })).data
  return (await w.api('POST', `/api/orders/${order.token}/pay`, { outcome: 'approve' })).data
}
const log = async () => (await w.db.query<{ actor: string; action: string; entity: string; detail: any }>(sql`select actor, action, entity, detail from audit_log where action like 'photos.%' order by at`))

describe('the booth says hello', () => {
  it('is told which company and which booth it is', async () => {
    const ping = await booth()('GET', '/api/booth/ping')
    expect(ping.status).toBe(200)
    expect(ping.data).toMatchObject({ ok: true, org: 'Imagine', device: { name: 'by the exit' } })
  })

  it('is refused without a key, with a made-up key and once it is switched off', async () => {
    expect((await w.api('GET', '/api/booth/ping')).status).toBe(401)
    expect((await booth('isd_notarealkeyatall000000000000')('GET', '/api/booth/ping')).data.error.code).toBe('unauthorized')
    await w.db.run(sql`update devices set active = false where org_id = ${w.orgId}`)
    expect((await booth()('POST', '/api/booth/lookup', { code: 'ABCD-EFGH' })).status).toBe(401)
  })
})

describe('looking a ticket up', () => {
  it('finds the order by a ticket code, the order number however it is typed, and a scanned ticket link', async () => {
    const paid = await buy()
    const ask = async (code: string) => (await booth()('POST', '/api/booth/lookup', { code }))
    const byTicket = await ask(paid.tickets[0].code)
    expect(byTicket.status).toBe(200)
    expect(byTicket.data.order).toMatchObject({
      number: paid.number, buyerName: 'Example Guest', buyerEmail: 'guest@example.com', locale: 'en', status: 'paid',
      visit: { date: '2027-03-11', time: '11:00' }, tickets: { total: 2, used: 0 },
    })
    // the audio guide is not a photo package: only what the booth can hand over is listed
    expect(byTicket.data.packages).toHaveLength(1)
    expect(byTicket.data.packages[0]).toMatchObject({ label: 'One photo', prints: 1, digital: true, qty: 2, used: 0, remaining: 2 })
    for (const typed of [paid.number, paid.number.toLowerCase(), paid.number.replace('-', ''), ` ${paid.tickets[1].code.toLowerCase()} `, `https://tickets.example.com/t/${paid.tickets[0].code}?from=email`]) {
      expect((await ask(typed)).data.order?.number, typed).toBe(paid.number)
    }
  })

  it('says not found for a code that is nobody’s, and for an order that was never paid', async () => {
    const none = await booth()('POST', '/api/booth/lookup', { code: 'ZZZZ2222YYYY3333' })
    expect(none.status).toBe(404)
    expect(none.data.error.code).toBe('not_found')
    const unpaid = (await w.api('POST', '/api/orders', { run: w.slug, access: 'timed', date: '2027-03-11', time: '11:00', tickets: [{ id: w.ids.adult, qty: 1 }], addons: [{ id: w.ids.photo, qty: 1 }], buyer, locale: 'en' })).data
    expect((await booth()('POST', '/api/booth/lookup', { code: unpaid.number })).status).toBe(404)
    expect((await booth()('POST', '/api/booth/lookup', {})).status).toBe(400)
  })

  it('answers in the language the order was bought in', async () => {
    const paid = await buy({ locale: 'es' })
    const found = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data
    expect(found.order.locale).toBe('es')
    expect(found.packages[0].label).toBe('One photo (es)')
  })
})

describe('using a prepaid photo package', () => {
  it('takes one off, writes down which photo, and stops when none are left', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const first = await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A001' })
    expect(first.status).toBe(200)
    expect(first.data.redemptionId).toMatch(/^rdm_/)
    expect(first.data.package).toMatchObject({ id: pack.id, qty: 2, used: 1, remaining: 1 })
    const second = await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id })
    expect(second.data.package).toMatchObject({ used: 2, remaining: 0 })
    const third = await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A003' })
    expect(third.status).toBe(409)
    expect(third.data.error.code).toBe('none_left')
    // the order the guest sees, and the next booth that asks, say the same
    expect((await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]).toMatchObject({ used: 2, remaining: 0 })
    expect((await w.api('GET', `/api/orders/${paid.token}`)).data.packages[0]).toMatchObject({ qty: 2, used: 2 })
    const kept = await w.db.query<{ reference: string | null; device_id: string | null }>(sql`select reference, device_id from redemptions order by created_at, id`)
    expect(kept.map(r => r.reference).sort()).toEqual([null, 'A001'].sort())
    expect(kept.every(r => !!r.device_id)).toBe(true)
  })

  it('gives nothing for a package bought in practice mode once that is off', async () => {
    const paid = await buy()
    const look = async () => (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data
    const use = (requestId?: string) => booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, requestId })
    const pack = (await look()).packages[0]
    expect((await use('press-one')).status).toBe(200)
    w.app.config.practice = false
    expect(await look()).toMatchObject({ order: { number: paid.number, status: 'paid' }, packages: [] })
    const no = await use('press-two')
    expect(no.status).toBe(409)
    expect(no.data.error).toMatchObject({ code: 'practice_order', message: expect.stringContaining('practice mode') })
    // one that was really paid for is listed and used as ever
    await w.db.run(sql`update orders set practice = false where number = ${paid.number}`)
    expect((await look()).packages[0]).toMatchObject({ used: 1, remaining: 1 })
    expect((await use('press-three')).data.package).toMatchObject({ used: 2, remaining: 0 })
  })

  it('gives one back, once', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const used = (await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A001' })).data
    const back = await booth()('POST', '/api/booth/unredeem', { redemptionId: used.redemptionId })
    expect(back.status).toBe(200)
    expect(back.data.package).toMatchObject({ used: 0, remaining: 2 })
    const again = await booth()('POST', '/api/booth/unredeem', { redemptionId: used.redemptionId })
    expect(again.status).toBe(404)
    expect((await booth()('POST', '/api/booth/unredeem', { redemptionId: 'rdm_nosuchredemption000' })).status).toBe(404)
    expect((await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]).toMatchObject({ used: 0, remaining: 2 })
  })

  it('never hands out more than was bought when two booths press at the same moment', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const other = (await createDevice(w.db, w.orgId, { kind: 'booth', name: 'by the stairs' })).token
    const all = await Promise.all([booth(), booth(other), booth(), booth(other), booth()].map(b => b('POST', '/api/booth/redeem', { entitlementId: pack.id })))
    expect(all.filter(r => r.status === 200)).toHaveLength(2)
    expect(all.filter(r => r.status === 409).every(r => r.data.error.code === 'none_left')).toBe(true)
    expect((await w.db.one<{ used: number }>(sql`select used from entitlements where id = ${pack.id}`))!.used).toBe(2)
    expect(await w.db.query(sql`select id from redemptions`)).toHaveLength(2)
  })

  it('writes who used what to the activity log, and who gave it back', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const used = (await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A001' })).data
    await booth()('POST', '/api/booth/unredeem', { redemptionId: used.redemptionId })
    await booth()('POST', '/api/booth/redeem', { entitlementId: 'ent_nosuchpackage00000000' })
    expect(await log()).toEqual([
      { actor: 'booth: by the exit', action: 'photos.used', entity: 'order', detail: { number: paid.number, package: 'One photo', photo: 'A001', left: 1 } },
      { actor: 'booth: by the exit', action: 'photos.given_back', entity: 'order', detail: { number: paid.number, package: 'One photo', photo: 'A001', left: 2 } },
    ])
    // the back office shows both on the order's own page
    await w.signIn()
    const order = (await w.api('GET', `/api/admin/orders?q=${paid.number}`)).data.rows[0]
    const page = (await w.api('GET', `/api/admin/orders/${order.id}`)).data
    expect(page.activity.map((a: any) => a.action)).toEqual(expect.arrayContaining(['photos.used', 'photos.given_back']))
  })
})

describe('a press that reaches us twice, because its answer got lost', () => {
  const redemptions = () => w.db.query<{ id: string; reference: string | null; undone: boolean }>(sql`select id, reference, undone_at is not null as undone from redemptions order by created_at, id`)

  it('takes one photo off, however often it is sent, and answers with the use that is already there', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const use = (requestId: string, reference = 'A014') => booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference, requestId })
    const first = await use('press-1')
    expect(first.data.package).toMatchObject({ used: 1, remaining: 1 })
    expect((await use('press-1')).data).toEqual(first.data)
    // also when all of them are on their way at once
    const crowd = await Promise.all([1, 2, 3].map(() => use('press-2', 'A015')))
    expect(crowd.map(r => r.status)).toEqual([200, 200, 200])
    expect(new Set(crowd.map(r => r.data.redemptionId)).size).toBe(1)
    // the package is empty now: a new press is refused, the one that emptied it is still answered
    expect((await use('press-3', 'A016')).data.error.code).toBe('none_left')
    const again = await use('press-2', 'A015')
    expect(again.data).toMatchObject({ redemptionId: crowd[0].data.redemptionId, package: { used: 2, remaining: 0 } })
    expect((await redemptions()).map(r => r.reference)).toEqual(['A014', 'A015'])
    expect((await log()).map(l => [l.action, l.detail.photo])).toEqual([['photos.used', 'A014'], ['photos.used', 'A015']])
  })

  it('gives one photo back, however often it is sent', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const used = (await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A014', requestId: 'press-1' })).data
    await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A015', requestId: 'press-2' })
    const undo = (requestId?: string) => booth()('POST', '/api/booth/unredeem', { redemptionId: used.redemptionId, requestId })
    const first = await undo('undo-1')
    expect(first.data).toMatchObject({ package: { used: 1, remaining: 1 } })
    const again = await undo('undo-1')
    expect(again.status).toBe(200)
    expect(again.data).toEqual(first.data)
    expect((await redemptions()).filter(r => r.undone).map(r => r.reference)).toEqual(['A014'])
    expect((await log()).filter(l => l.action === 'photos.given_back')).toHaveLength(1)
    // another press, and a booth that sends no id, are told what they were always told
    for (const other of ['undo-2', undefined]) expect((await undo(other)).status).toBe(404)
    // a use that was given back is not made good again by sending it once more
    const late = await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A014', requestId: 'press-1' })
    expect(late.status).toBe(409)
    expect(late.data.error).toMatchObject({ code: 'given_back', message: 'that photo has been given back since: press use again' })
    expect((await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]).toMatchObject({ used: 1, remaining: 1 })
  })

  it('counts on its own for every package, and never crosses into another company', async () => {
    const [a, b] = [await buy(), await buy()]
    const packs = []
    for (const o of [a, b]) packs.push((await booth()('POST', '/api/booth/lookup', { code: o.number })).data.packages[0])
    const [first, second] = await Promise.all(packs.map(p => booth()('POST', '/api/booth/redeem', { entitlementId: p.id, requestId: 'press-1' })))
    expect([first.data.package.used, second.data.package.used]).toEqual([1, 1])
    expect(first.data.redemptionId).not.toBe(second.data.redemptionId)
    await booth()('POST', '/api/booth/unredeem', { redemptionId: first.data.redemptionId, requestId: 'undo-1' })
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    const theirs = booth((await createDevice(w.db, 'org_other', { kind: 'booth', name: 'their booth' })).token)
    expect((await theirs('POST', '/api/booth/redeem', { entitlementId: packs[1].id, requestId: 'press-1' })).status).toBe(404)
    expect((await theirs('POST', '/api/booth/unredeem', { redemptionId: first.data.redemptionId, requestId: 'undo-1' })).status).toBe(404)
  })
})

describe('an order that was refunded', () => {
  it('is shown as refunded with nothing to use, and its package is refused', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    await w.signIn()
    const order = (await w.api('GET', `/api/admin/orders?q=${paid.number}`)).data.rows[0]
    const preview = (await w.api('POST', `/api/admin/orders/${order.id}/refund/preview`, { mode: 'full', reason: 'the guest was ill' })).data
    expect((await w.api('POST', `/api/admin/orders/${order.id}/refund`, { mode: 'full', reason: 'the guest was ill', expect: preview.amount })).status).toBe(200)
    const found = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data
    expect(found.order.status).toBe('refunded')
    expect(found.packages).toEqual([])
    const refused = await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id, reference: 'A001' })
    expect(refused.status).toBe(409)
    expect(refused.data.error.code).toBe('order_refunded')
    expect(await log()).toEqual([])
  })
})

describe('another company’s booth', () => {
  it('cannot see, use or give back anything of ours', async () => {
    const paid = await buy()
    const pack = (await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]
    const used = (await booth()('POST', '/api/booth/redeem', { entitlementId: pack.id })).data
    await w.db.run(sql`insert into orgs (id, slug, name) values ('org_other', 'other-company', 'Other Company')`)
    const theirs = booth((await createDevice(w.db, 'org_other', { kind: 'booth', name: 'their booth' })).token)
    expect((await theirs('GET', '/api/booth/ping')).data.org).toBe('Other Company')
    for (const code of [paid.number, paid.tickets[0].code, paid.token]) expect((await theirs('POST', '/api/booth/lookup', { code })).status, code).toBe(404)
    expect((await theirs('POST', '/api/booth/redeem', { entitlementId: pack.id })).status).toBe(404)
    expect((await theirs('POST', '/api/booth/unredeem', { redemptionId: used.redemptionId })).status).toBe(404)
    expect((await booth()('POST', '/api/booth/lookup', { code: paid.number })).data.packages[0]).toMatchObject({ used: 1, remaining: 1 })
  })
})
