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

/** the cookies of one browser: kept by name and path, sent only to addresses below that path, forgotten when their time is over */
export interface Jar {
  keep(headers: Headers): void
  /** what a browser sends to this address; '' when it has nothing for it */
  header(path: string): string
  /** one cookie as it is kept, still encoded */
  value(name: string): string | undefined
  empty(): void
}
export function cookieJar(now: () => Date = () => new Date()): Jar {
  let kept: { name: string; value: string; path: string; until: number }[] = []
  const good = () => kept.filter(c => c.until > now().getTime())
  const below = (path: string, folder: string) => path === folder || path.startsWith(folder.endsWith('/') ? folder : folder + '/')
  return {
    keep(headers) {
      for (const line of headers.getSetCookie()) {
        const [pair, ...says] = line.split(';').map(s => s.trim())
        const about = (what: string) => says.find(s => s.toLowerCase().startsWith(what + '='))?.slice(what.length + 1)
        const name = pair.slice(0, pair.indexOf('=')), path = about('path') ?? '/', seconds = about('max-age')
        kept = kept.filter(c => c.name !== name || c.path !== path)
        kept.push({ name, value: pair.slice(name.length + 1), path, until: seconds === undefined ? Infinity : now().getTime() + Number(seconds) * 1000 })
      }
    },
    header: path => good().filter(c => below(path.split('?')[0], c.path)).map(c => `${c.name}=${c.value}`).join('; '),
    value: name => good().find(c => c.name === name)?.value,
    empty() { kept = [] },
  }
}

export interface Visitor {
  /** calls the API the way a browser would. Cookies are kept in the jar; a cookie header given here is sent instead of them */
  api(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; data: any; headers: Headers }>
  jar: Jar
}
export interface World extends Visitor {
  db: Db; app: App; orgId: string; runId: string; slug: string
  setNow(iso: string): void
  /** somebody else, with a browser of their own */
  visitor(ip?: string): Visitor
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
  const visitor = (ip = '10.0.0.1'): Visitor => {
    const jar = cookieJar(() => now)
    return {
      jar,
      api: async (method, path, body, headers = {}) => {
        const cookie = jar.header(path)
        const res = await app.fetch(new Request('http://test' + path, {
          method, body: body === undefined ? undefined : JSON.stringify(body),
          headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
        }), { ip })
        jar.keep(res.headers)
        const type = res.headers.get('content-type') || ''
        return { status: res.status, data: type.includes('json') ? await res.json() : await res.arrayBuffer(), headers: res.headers }
      },
    }
  }
  const { api, jar } = visitor()
  const detail = (await api('GET', `/api/runs/test-show-testville`)).data
  const id = (code: string) => detail.tickets.find((t: any) => t.code === code)?.id ?? detail.addons.find((a: any) => a.code === code)?.id
  return {
    db, app, orgId, runId, slug: 'test-show-testville', api, jar, visitor,
    setNow: iso => { now = new Date(iso) },
    signIn: async () => { const r = await api('POST', '/api/auth/login', OWNER); if (r.status !== 200) throw new Error('sign-in failed: ' + JSON.stringify(r.data)) },
    ids: { adult: id('adult'), child: id('child'), family: id('family'), day: id('day'), flex: id('flex'), photo: id('photo-1'), guide: id('guide') },
  }
}

export const buyer = { name: 'Example Guest', email: 'guest@example.com' }
