import { afterEach, describe, expect, it, vi } from 'vitest'
import { configWith, newTab, type Tab } from './browser'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); vi.useRealTimers() })
const page = async () => ({ ...(await import('../web/store/arrival')), ...(await import('../web/lib/router')) })
const told = (tab: Tab, path: string) => tab.sent.filter(s => s.path === path).map(s => s.body)
const LINK = '/e/titanic?utm_source=newsletter&utm_medium=email&utm_campaign=titanic-december&mc_eid=77&gclid=Abc_1'
const WORDS = 'utm_source=newsletter&utm_medium=email&utm_campaign=titanic-december&gclid=Abc_1'
const YES = { link: true, stats: false, ads: true }

describe('how a visit began', () => {
  it('goes along through whole page loads until it is answered, and is written down once', async () => {
    const tab = newTab()
    tab.open(LINK)
    let p = await page()
    p.configArrived(configWith({}))
    expect([p.arrived(), p.straight(), tab.sent]).toEqual([true, false, []])   // nothing leaves the page before an answer
    p.navigate('/e/titanic/book')
    expect(tab.asked).toEqual([{ how: 'assign', url: `https://shop.example/e/titanic/book?${WORDS}#in` }])   // the mail tool's own number stays behind
    expect(tab.go()).toBe(`/e/titanic/book?${WORDS}#in`)
    p = await page()
    expect(tab.address()).toBe(`/e/titanic/book?${WORDS}`)
    p.configArrived(configWith({}))
    p.navigate('/e/titanic/book?date=2027-01-03&step=you')   // steps inside a closed page stay in the loaded page
    expect([tab.asked, tab.address()]).toEqual([[], '/e/titanic/book?date=2027-01-03&step=you'])
    await p.answerPrivacy({ link: true, stats: false, ads: true }, 'gw_1')
    expect(told(tab, '/api/privacy')).toEqual([{ link: true, stats: false, ads: true, words: 'gw_1', arrival: { query: WORDS, site: null } }])
    p.configArrived(configWith({ answer: { link: true, stats: false, ads: true } }))
    p.navigate('/')
    expect(tab.go()).toBe(`/?${WORDS}#in`)   // once more, for the trackers of an open page
    p = await page()
    p.configArrived(configWith({ answer: { link: true, stats: false, ads: true } }))
    await vi.waitFor(() => expect(p.arrived()).toBe(false))   // the server has it now, so nothing needs to travel along any more
    p.navigate('/e/titanic')
    expect(tab.go()).toBe('/e/titanic#in')
    p = await page()
    p.configArrived(configWith({ answer: { link: true, stats: false, ads: true } }))
    expect([told(tab, '/api/from'), p.arrived(), p.straight()]).toEqual([[{ query: WORDS, site: null }], false, false])
  })
  it('knows the website before, across a whole load, and never calls our own a website', async () => {
    const tab = newTab()
    tab.open('/', { from: 'https://www.google.com/' })
    let p = await page()
    p.navigate('/find')   // before the settings are there it acts as if there were trackers
    expect(tab.go()).toBe('/find#from=www.google.com')
    p = await page()
    await p.answerPrivacy({ link: true, stats: false, ads: false }, 'gw_1')
    expect(told(tab, '/api/privacy')).toMatchObject([{ arrival: { query: '', site: 'www.google.com' } }])
    tab.open('/', { from: 'https://shop.example/' })
    p = await page()
    expect([p.arrived(), p.straight()]).toEqual([false, true])
  })
  it('tells a straight visit from a page that was loaded again', async () => {
    const tab = newTab()
    tab.open('/')
    let p = await page()
    expect([p.straight(), p.arrived()]).toEqual([true, false])
    p.navigate('/e/titanic/book')
    expect(tab.go()).toBe('/e/titanic/book#straight')
    p = await page()
    expect([p.straight(), tab.address()]).toEqual([true, '/e/titanic/book'])
    tab.open('/e/titanic', { how: 'reload' })
    p = await page()
    expect(p.straight()).toBe(false)
    tab.open('/thanks?gclid=Abc_1')
    p = await page()
    expect([p.straight(), p.arrived()]).toEqual([false, false])
  })
  it('is forgotten after a no and with the browser signal', async () => {
    const tab = newTab()
    for (const privacy of [{ answer: { link: false, stats: false, ads: false } }, { signal: true, ask: 'no' as const }]) {
      tab.open(LINK)
      const p = await page()
      p.configArrived(configWith(privacy))
      p.showOpened('titanic', 'US')
      expect([p.arrived(), tab.sent]).toEqual([false, []])
      p.navigate('/')
      expect(tab.go()).toBe('/#in')
    }
  })
  it('is handed over without an answer only where the owner switched that on', async () => {
    const tab = newTab()
    tab.open(LINK)
    let p = await page()
    p.showOpened('titanic', 'US')
    p.configArrived(configWith({ until_no: ['US', 'AU', 'MX'] }))
    expect(told(tab, '/api/from')).toEqual([{ query: WORDS, site: null, run: 'titanic' }])
    tab.sent.length = 0
    tab.open(LINK)
    p = await page()
    p.configArrived(configWith({ until_no: ['US', 'AU', 'MX'] }))
    p.showOpened('banksy', 'GB')
    expect(tab.sent).toEqual([])
  })
  it('kept before there is an answer has the settings asked for once more, so that the question can say that it is remembered', async () => {
    const tab = newTab(), again = vi.fn(), soon = () => new Promise(r => setTimeout(r, 5))
    tab.open(LINK)
    let p = await page()
    p.configArrived(configWith({ until_no: ['US'], ask: 'arrived' }), again)
    await soon()
    expect(again).not.toHaveBeenCalled()
    p.showOpened('titanic', 'US')
    await soon()
    expect([told(tab, '/api/from').length, again.mock.calls.length]).toEqual([1, 1])
    p.configArrived(configWith({ until_no: ['US'], ask: 'kept', kept: true }), again)
    await soon()
    expect([told(tab, '/api/from').length, again.mock.calls.length]).toEqual([1, 1])
    // the next link of somebody who still has not answered, and of somebody who said yes: the settings know already
    for (const privacy of [{ until_no: ['US'], ask: 'kept' as const, kept: true }, { answer: YES }]) {
      tab.open(LINK)
      p = await page()
      p.showOpened('titanic', 'US')
      p.configArrived(configWith(privacy), again)
      await soon()
    }
    expect([told(tab, '/api/from').length, again.mock.calls.length]).toEqual([3, 1])
  })
  it('moves inside the page when there are no trackers', async () => {
    const tab = newTab()
    tab.open(LINK)
    const p = await page()
    p.configArrived(configWith({ stats: false, ads: [] }))
    p.navigate('/e/titanic/book')
    p.navigate('/o/secret')
    p.navigate('/')
    expect([tab.asked, tab.address(), p.arrived()]).toEqual([[], '/', true])
  })
  it('is told apart from a step inside the store, after which a page can offer the way back', async () => {
    const tab = newTab()
    tab.open('/e/titanic/book')
    let p = await page()
    p.configArrived(configWith({ stats: false, ads: [] }))
    p.navigate('/e/titanic/book?step=you', { replace: true })
    expect(history.state).toBeNull()
    p.navigate('/privacy')
    expect([tab.address(), history.state]).toEqual(['/privacy', { inside: true }])
    // with trackers the page after an exhibition's is loaded as a whole. There is a way back all the same, and none for somebody who opens it on its own
    tab.open('/e/titanic')
    p = await page()
    p.configArrived(configWith({}))
    p.navigate('/privacy')
    tab.go()
    await page()
    expect([tab.address(), history.state]).toEqual(['/privacy', { inside: true }])
    tab.open('/privacy')
    await page()
    expect(history.state).toBeNull()
  })
  it('loads the page as a whole when a step back crosses the border', async () => {
    const tab = newTab()
    tab.open('/e/titanic/book')
    const p = await page()
    p.configArrived(configWith({}))
    p.navigate('/o/secret')
    expect(tab.asked).toEqual([])
    tab.pop('/e/titanic/book')
    expect(tab.asked).toEqual([])
    tab.pop('/e/titanic')
    expect(tab.asked.map(a => a.how)).toEqual(['reload'])
    tab.asked.length = 0
    p.navigate('/e/titanic?city=chicago')   // the same page with something else behind the question mark is no step
    expect([tab.asked, tab.address()]).toEqual([[], '/e/titanic?city=chicago'])
  })
  it('an email address in a link stays behind', async () => {
    const tab = newTab()
    tab.open('/e/titanic?utm_source=mail&utm_content=anna%40example.com&email=anna@example.com')
    const p = await page()
    expect(p.bareAddress()).toBe('/e/titanic?utm_source=mail')
    p.navigate('/')
    expect(tab.go()).toBe('/?utm_source=mail#in')
  })
  it('and so it does when it was coded again on its way, or is written with a wide sign', async () => {
    const tab = newTab()
    for (const anna of ['anna%2540example.com', 'anna%252540example.com', 'anna%2525252540example.com', 'anna%EF%BC%A0example.com', 'anna%25EF%25BC%25A0example.com', 'anna%25ef%25b9%25abexample.com']) {
      for (const word of ['utm_term', 'gclid']) {
        tab.open(`/e/titanic?utm_source=mail&${word}=${anna}`)
        expect((await page()).bareAddress(), `${word} ${anna}`).toBe('/e/titanic?utm_source=mail')
      }
    }
    tab.open('/e/titanic?utm_source=100%25&utm_term=20%2525+off')   // a sign for percent is no reason
    expect((await page()).bareAddress()).toBe('/e/titanic?utm_source=100%25&utm_term=20%2525+off')
  })
  it('its words are as long as the server keeps them, so that it refuses none, and a second look changes nothing more', async () => {
    const tab = newTab(), station = '駅'.repeat(250), ticket = '🎟'.repeat(120)
    const reads = async (words: Record<string, string>) => {
      tab.sent.length = 0
      tab.open(`/e/titanic?${new URLSearchParams(words)}`)
      let p = await page()
      p.configArrived(configWith({ answer: YES }))
      const { query } = told(tab, '/api/from')[0] as { query: string }, bare = p.bareAddress()
      expect([query.length <= 4000, bare]).toEqual([true, `/e/titanic?${query}`])
      tab.open(bare)
      p = await page()
      expect(p.bareAddress()).toBe(bare)
      return Object.fromEntries(new URLSearchParams(query))
    }
    // an ad's mark is of use only as a whole
    expect(await reads({ utm_source: 'poster', utm_campaign: station, utm_content: station, gclid: 'g'.repeat(500), fbclid: 'f'.repeat(501) }))
      .toEqual({ utm_source: 'poster', utm_campaign: '駅'.repeat(100), utm_content: '駅'.repeat(100), gclid: 'g'.repeat(500) })
    // more than fits altogether: what matters least goes first
    const cut = '🎟'.repeat(100)
    expect(await reads({ utm_source: ticket, utm_medium: ticket, utm_campaign: ticket, utm_content: ticket, utm_term: ticket, gclid: 'g'.repeat(300), fbclid: 'f'.repeat(300) }))
      .toEqual({ utm_source: cut, utm_medium: cut, utm_campaign: cut, gclid: 'g'.repeat(300) })
  })
  it('the name of a website may be long and have a line in it', async () => {
    const tab = newTab()
    for (const site of ['my_museum.example.org', `${'news.'.repeat(30)}example.org`]) {
      tab.open('/', { from: `https://${site}/news` })
      let p = await page()
      p.navigate('/find')
      expect(tab.go()).toBe(`/find#from=${site}`)
      p = await page()
      expect([tab.address(), p.arrived(), p.straight()]).toEqual(['/find', true, false])
    }
  })
})

describe('a visit the server has not got yet', () => {
  const tries = (tab: Tab) => told(tab, '/api/from').length
  /** a page on which only the clock is ours, so that a wait takes no time */
  const opens = async (tab: Tab, url: string, o?: Parameters<Tab['open']>[1]) => {
    tab.open(url, o)
    const p = await page()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    return p
  }

  it.each([503, 429, 0])('is handed over again a little later when that failed with %i, and forgotten once it is there', async status => {
    const tab = newTab()
    tab.status['POST /api/from'] = status
    const p = await opens(tab, LINK)
    p.configArrived(configWith({ answer: YES }))
    await vi.advanceTimersByTimeAsync(4900)
    expect([tries(tab), p.arrived()]).toEqual([1, true])
    tab.status = {}
    await vi.advanceTimersByTimeAsync(200)
    expect([told(tab, '/api/from'), p.arrived()]).toEqual([[{ query: WORDS, site: null }, { query: WORDS, site: null }], false])
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(tries(tab)).toBe(2)
  })
  it('is given up by this page after a few tries, and begun anew by the next one', async () => {
    const tab = newTab()
    tab.status['POST /api/from'] = 503
    let p = await opens(tab, LINK)
    p.configArrived(configWith({ answer: YES }))
    const seen: number[] = []
    for (const wait of [0, 5, 15, 45, 120, 3600]) { await vi.advanceTimersByTimeAsync(wait * 1000 + 10); seen.push(tries(tab)) }
    expect(seen).toEqual([1, 2, 3, 4, 5, 5])
    p.navigate('/e/titanic/book')
    vi.useRealTimers()
    expect(tab.go()).toBe(`/e/titanic/book?${WORDS}#in`)
    tab.status = {}
    p = await page()
    p.configArrived(configWith({ answer: YES }))
    await vi.waitFor(() => expect(p.arrived()).toBe(false))
    expect(tries(tab)).toBe(6)
  })
  it('goes along when the page is left before', async () => {
    const tab = newTab()
    tab.open(LINK)
    let p = await page()
    p.configArrived(configWith({ answer: YES }))
    p.navigate('/e/titanic/book')   // while it is on its way: a page that is gone never hears the answer, and keeps no cookie from it
    expect(tab.go()).toBe(`/e/titanic/book?${WORDS}#in`)
    // from another website, and loaded once more for the trackers, because there is something else in the address
    tab.open('/e/titanic?ref=77', { from: 'https://www.example.org/' })
    p = await page()
    p.configArrived(configWith({ answer: YES }))
    p.loadAgain()
    expect(tab.go()).toBe('/e/titanic#from=www.example.org')
    p = await page()
    p.configArrived(configWith({ answer: YES }))
    expect(told(tab, '/api/from').at(-1)).toEqual({ query: '', site: 'www.example.org' })
  })
  it('is handed over again without an answer too, where the owner switched that on', async () => {
    const tab = newTab()
    tab.status['POST /api/from'] = 503
    const p = await opens(tab, LINK)
    p.showOpened('titanic', 'US')
    p.configArrived(configWith({ until_no: ['US', 'AU', 'MX'] }))
    await vi.advanceTimersByTimeAsync(10)
    tab.status = {}
    await vi.advanceTimersByTimeAsync(3_600_000)
    // once it is there it is not sent again, but it stays until somebody has answered: a yes to ads may keep more of it
    expect([told(tab, '/api/from'), p.arrived()]).toEqual([Array(2).fill({ query: WORDS, site: null, run: 'titanic' }), true])
  })
  it('goes along with an order, a gift order and a group request that are made before the server has it', async () => {
    const tab = newTab(), all = { straight: false, arrival: { query: WORDS, site: null } }, none = { straight: false }
    tab.status['POST /api/from'] = 503
    let p = await opens(tab, LINK)
    expect(p.visit()).toEqual(all)   // without the settings this page does not know what was answered. The server does
    p.configArrived(configWith({}))
    expect(p.visit()).toEqual(all)
    p.configArrived(configWith({ answer: YES }))
    p.showOpened('titanic', 'US')
    p.configArrived(configWith({ answer: YES }))
    expect([tries(tab), p.visit()]).toEqual([1, all])   // on its way, once
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect([tries(tab), p.visit()]).toEqual([5, all])   // given up
    vi.useRealTimers()
    // the next page gets it there
    p.navigate('/e/titanic/book')
    tab.go()
    tab.status = {}
    p = await page()
    p.configArrived(configWith({ answer: YES }))
    await vi.waitFor(() => expect(p.visit()).toEqual(none))
    // told before an answer, it stays with the page for a later yes to ads, but no order needs it
    tab.open(LINK)
    p = await page()
    p.showOpened('titanic', 'US')
    p.configArrived(configWith({ until_no: ['US'] }))
    await vi.waitFor(() => expect(p.visit()).toEqual(none))
    expect(p.arrived()).toBe(true)
    // nobody may hear of it
    for (const privacy of [{ answer: { link: false, stats: true, ads: true } }, { signal: true }]) {
      tab.open(LINK)
      p = await page()
      p.configArrived(configWith(privacy))
      expect(p.visit(), JSON.stringify(privacy)).toEqual(none)
    }
    // there is nothing to say but that it is a new one
    tab.open('/')
    p = await page()
    p.configArrived(configWith({ answer: YES }))
    expect(p.visit()).toEqual({ straight: true })
  })
  it('is not handed over any more after a no', async () => {
    const tab = newTab()
    tab.status['POST /api/from'] = 503
    const p = await opens(tab, LINK)
    p.configArrived(configWith({ answer: YES }))
    await vi.advanceTimersByTimeAsync(10)
    await p.answerPrivacy({ link: false, stats: false, ads: false }, 'gw_1')
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect([tries(tab), p.arrived(), p.visit()]).toEqual([1, false, { straight: false }])
  })
})
