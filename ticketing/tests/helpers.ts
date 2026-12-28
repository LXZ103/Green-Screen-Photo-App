import { createApp, type App } from '../server/app'
import { loadConfig } from '../server/config'
import { openDb, type Db } from '../server/db/index'
import { seedOne } from '../server/db/seed/index'
import type { SeedExhibition } from '../server/db/seed/content/types'

const L = (en: string) => ({ en, es: en + ' (es)' })
const hours: [string, string][] = [['10:00', '18:00']]

/** a small invented exhibition with every way of visiting, in a venue on UTC so clock sums are easy */
export const FIXTURE: SeedExhibition = {
  slug: 'test-show', name: 'Test Show', short: 'Test', tagline: L('A show for tests'), description: L('One.\n\nTwo.'), highlights: [L('A')], duration_minutes: 60, ages: L('All ages'),
  good_to_know: [L('Note')], faq: [{ q: L('Q'), a: L('A') }], art: { hero: 'a.jpg', card: 'a.jpg', tall: 'a.jpg', voucher: 'a.jpg' }, tint: '#102030',
  venue: { name: 'Test Hall', city: 'Testville', country: 'US', address: 'Old Town, Testville', timezone: 'UTC', currency: 'USD', locale: 'en', tax: { mode: 'added', rate_bps: 1000, label: L('sales tax') } },
  run: {
    starts_in_days: -10, length_days: 100, weekly: { mon: hours, tue: hours, wed: hours, thu: hours, fri: hours, sat: hours, sun: [] },
    slot_minutes: 30, slot_capacity: 5, last_entry_minutes: 60, day_capacity: 8, open_capacity: 50, fee: { per_ticket: 200, display: 'added' }, reschedule_cutoff_hours: 24, peak_days: [],
  },
  tickets: [
    { code: 'adult', name: L('Adult'), access: 'timed', price: 2000, weekend: 2500, admits: 1 },
    { code: 'child', name: L('Child'), access: 'timed', price: 1000, admits: 1 },
    { code: 'family', name: L('Family'), access: 'timed', price: 6000, admits: 4 },
    { code: 'day', name: L('Day ticket'), access: 'day', price: 3000, admits: 1 },
    { code: 'flex', name: L('Flex ticket'), access: 'open', price: 3500, admits: 1 },
  ],
  addons: [
    { code: 'photo-1', kind: 'photo_package', name: L('One photo'), description: L('One print'), price: 1200, photo: { prints: 1, digital: true } },
    { code: 'guide', kind: 'audio_guide', name: L('Audio guide'), description: L('Listen'), price: 500 },
  ],
  promos: [{ code: 'TEST10', label: L('Ten off'), kind: 'percent', value: 10 }, { code: 'FIVER', label: L('Five off'), kind: 'amount', value: 500 }],
  programmes: [{ code: 'school', kind: 'school', name: L('School visit'), description: L('Learn'), price_per_head: 900, min_size: 10 }],
  voucher: { title: L('Gift of a test'), blurb: L('Give it'), amounts: [2500, 5000] },
}

export const OWNER = { email: 'owner@example.test', password: 'a-long-test-password' }

export interface World {
  db: Db; app: App; orgId: string; runId: string; slug: string
  setNow(iso: string): void
  /** calls the API the way a browser would; cookies from signing in are kept */
  api(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; data: any; headers: Headers }>
  signIn(): Promise<void>
  ids: { adult: string; child: string; family: string; day: string; flex: string; photo: string; guide: string }
}

/** a fresh platform in memory with one exhibition, on Wednesday 10 March 2027 at 09:00 */
export async function makeWorld(fixture: SeedExhibition = FIXTURE): Promise<World> {
  const db = await openDb({})
  let now = new Date('2027-03-10T09:00:00Z')
  const config = { ...loadConfig({}), seedExamples: false, ownerEmail: OWNER.email, ownerPassword: OWNER.password }
  const app = createApp(db, config, { now: () => now })
  const orgId = await app.ready()
  const runId = await seedOne(db, orgId, fixture, 0, now)
  let cookie = ''
  const api: World['api'] = async (method, path, body, headers = {}) => {
    const res = await app.fetch(new Request('http://test' + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
    }), { ip: '10.0.0.1' })
    const set = res.headers.getSetCookie?.()[0]
    if (set) cookie = set.split(';')[0]
    const type = res.headers.get('content-type') || ''
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.arrayBuffer(), headers: res.headers }
  }
  const detail = (await api('GET', `/api/runs/test-show-testville`)).data
  const id = (code: string) => detail.tickets.find((t: any) => t.code === code)?.id ?? detail.addons.find((a: any) => a.code === code)?.id
  return {
    db, app, orgId, runId, slug: 'test-show-testville', api,
    setNow: iso => { now = new Date(iso) },
    signIn: async () => { const r = await api('POST', '/api/auth/login', OWNER); if (r.status !== 200) throw new Error('sign-in failed: ' + JSON.stringify(r.data)) },
    ids: { adult: id('adult'), child: id('child'), family: id('family'), day: id('day'), flex: id('flex'), photo: id('photo-1'), guide: id('guide') },
  }
}

export const buyer = { name: 'Example Guest', email: 'guest@example.com' }
