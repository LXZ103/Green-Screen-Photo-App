// Writes server/db/seed/content/index.ts: one import per exhibition file in that folder, the headline exhibitions first.
import { readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../server/db/seed/content')
const first = ['titanic', 'banksy', 'dinosaurs', 'king-tut', 'van-gogh', 'mars', 'oceans']
const slugs = readdirSync(dir).filter(f => f.endsWith('.ts') && !['types.ts', 'index.ts'].includes(f)).map(f => f.slice(0, -3))
slugs.sort((a, b) => (first.indexOf(a) + 1 || 99) - (first.indexOf(b) + 1 || 99) || a.localeCompare(b))
const name = s => s.replace(/-([a-z])/g, (_m, c) => c.toUpperCase())
const out = `// made by scripts/content-index.mjs: do not edit by hand\nimport type { SeedExhibition } from './types'\n${slugs.map(s => `import ${name(s)} from './${s}'`).join('\n')}\n\nexport const EXHIBITIONS: SeedExhibition[] = [${slugs.map(name).join(', ')}]\n`
writeFileSync(join(dir, 'index.ts'), out)
console.log(`${slugs.length} exhibitions`)
