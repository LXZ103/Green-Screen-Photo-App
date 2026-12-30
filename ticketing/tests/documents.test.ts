// The README and the list of decisions, held against what is really there: people do what they say, word for word.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const file = (path: string) => new URL('../' + path, import.meta.url)
const text = (path: string) => readFileSync(file(path), 'utf8')
const README = text('README.md'), DECISIONS = text('../docs/TICKETS-DECISIONS.md')

describe('what the documents say', () => {
  it('names no file and no command that is not there', () => {
    // the check of the trackers comes with the trackers
    const later = text('web/store/trackers.ts').startsWith('// stand-in') ? ['scripts/check-trackers.mjs'] : []
    const files = [...README.matchAll(/`(?:node )?(?:-\S+ )*((?:server|shared|web|scripts|tests|public)\/[\w./-]+)`/g)].map(m => m[1])
    expect(files).toEqual(expect.arrayContaining(['server/domain/catalog.ts', 'scripts/check-trackers.mjs', 'shared/link-words.ts', 'web/store/arrival.ts']))
    expect(files.filter(f => !existsSync(file(f)) && !later.includes(f))).toEqual([])
    const { scripts } = JSON.parse(text('package.json')), commands = [...README.matchAll(/npm run ([\w:-]+)/g)].map(m => m[1])
    expect(commands).toContain('build')
    expect(commands.filter(c => !scripts[c])).toEqual([])
  })

  it('calls the report\'s money what the report calls it, "after refunds": what stays would sound like what the company earns', () => {
    expect(DECISIONS).toContain('**The report\'s money is what was taken, after refunds.** It is not what the company earns')
    for (const said of [README, DECISIONS]) expect(said).not.toMatch(/what (stays|is kept) after refunds/)
  })

  it('has the trackers compared with their companies\' own pages on the day they are built, not only when something about them changes', () => {
    expect(README).toContain('TikTok\'s waiting line was compared with TikTok\'s own page on 29 December 2026 and completed (`setAndDefer`, `instance`, `load`). Compare again on the day of building.')
  })
})
