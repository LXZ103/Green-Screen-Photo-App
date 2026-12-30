import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from '../server/db/index'
import { makeWorld, type World } from './helpers'

// One page per show: which cities a guest gets to see, in what order, and where tickets can be bought.

/** the same show in another city: a copy of the first one with its tickets, and what is different there */
export async function anotherCity(w: World, city: string, run: Record<string, unknown>, venue: Record<string, unknown> = {}): Promise<string> {
  const slug = `test-show-${city}`, id = `run_${city}`, ven = `ven_${city}`
  await w.db.run(sql`insert into venues select (jsonb_populate_record(null::venues, to_jsonb(v) || ${sql.json({ id: ven, city, ...venue })})).* from venues v join runs r on r.venue_id = v.id where r.id = ${w.runId}`)
  await w.db.run(sql`insert into runs select (jsonb_populate_record(null::runs, to_jsonb(r) || ${sql.json({ id, slug, venue_id: ven, ...run })})).* from runs r where r.id = ${w.runId}`)
  await w.db.run(sql`insert into ticket_types select (jsonb_populate_record(null::ticket_types, to_jsonb(t) || jsonb_build_object('id', t.id || '_' || ${city}::text, 'run_id', ${id}::text))).* from ticket_types t where t.run_id = ${w.runId}`)
  return slug
}

let w: World
beforeAll(async () => { w = await makeWorld() })
afterAll(async () => { await w.db.close() })
const show = async (slug = 'test-show') => w.visitor().api('GET', `/api/shows/${slug}`)
const cities = async (slug?: string) => (await show(slug)).data.cities.map((c: any) => [c.venue.city, c.can_buy])

describe('a show with one city', () => {
  it('is chosen by itself, under the address of the show and under its own', async () => {
    const list = (await w.api('GET', '/api/shows')).data
    expect(list.map((s: any) => [s.slug, s.cities.length])).toEqual([['test-show', 1]])
    for (const slug of ['test-show', w.slug]) expect((await show(slug)).data.chosen).toMatchObject({ slug: w.slug, can_buy: true })
  })
})

describe('a show with several cities', () => {
  it('names each city guests may know of, the soonest first, and offers tickets only where they are on sale', async () => {
    await anotherCity(w, 'later', { starts_on: '2027-04-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'coming', { status: 'draft', announced: true, starts_on: '2027-05-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'secret', { status: 'draft', announced: false, starts_on: '2027-05-01', ends_on: '2027-08-01' })
    await anotherCity(w, 'paused', { status: 'paused' })
    await anotherCity(w, 'over', { starts_on: '2026-01-01', ends_on: '2026-08-01' })
    await anotherCity(w, 'empty', {})
    await w.db.run(sql`update ticket_types set online = false where run_id = 'run_empty'`)
    const first = (await show()).data.cities[0].venue.city
    expect(await cities()).toEqual([[first, true], ['later', true], ['empty', false], ['paused', false], ['coming', false]])
    // nobody is put into a city they did not choose
    expect((await show()).data.chosen).toBe(null)
    expect((await show('test-show-later')).data.chosen).toMatchObject({ slug: 'test-show-later', can_buy: true })
    expect((await show('test-show-coming')).data.chosen).toMatchObject({ coming: true, can_buy: false, tickets: [] })
    // one that is over is only shown to somebody who asks for it, and a secret to nobody
    expect((await cities('test-show-over')).at(-1)).toEqual(['over', false])
    expect((await show('test-show-secret')).status).toBe(404)
    expect((await show('no-such-show')).status).toBe(404)
  })
  it('stands on the front page once, and not at all while nothing can be bought and nothing is coming', async () => {
    expect((await w.api('GET', '/api/shows')).data.map((s: any) => s.slug)).toEqual(['test-show'])
    await w.db.run(sql`update runs set status = 'paused' where status = 'on_sale'`)
    expect((await w.api('GET', '/api/shows')).data).toHaveLength(1)   // still coming to one city
    await w.db.run(sql`update runs set announced = false`)
    expect((await w.api('GET', '/api/shows')).data).toEqual([])
    await w.db.run(sql`update runs set status = 'ended'`)
    expect((await show()).data).toMatchObject({ chosen: { can_buy: false }, cities: [{ can_buy: false }] })   // nothing else is left: the last one, which is over
  })
})
