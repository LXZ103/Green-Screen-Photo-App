// Makes the store's pictures from the photo booth's backdrops (../resources/exhibits/<exhibition>/…):
// for every exhibition a wide hero, a card, a tall one for phones and kiosks, and one for its gift voucher.
// Which backdrop goes where is written in each exhibition's file in server/db/seed/content.
//
//   node scripts/art.mjs               make them all again
//   node scripts/art.mjs --if-missing  only when some are not there yet (what `npm run build` does)
//
// The results go to public/exhibits/, which is not kept in git: they are made from files that are.
import { build } from 'esbuild'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const packs = resolve(root, '..', 'resources', 'exhibits')
const out = join(root, 'public', 'exhibits')
const onlyMissing = process.argv.includes('--if-missing')

// what each picture is for, and its shape
const SIZES = {
  hero: { width: 1920, height: 1080, quality: 74 },
  card: { width: 880, height: 660, quality: 72 },
  tall: { width: 1080, height: 1920, quality: 72 },
  voucher: { width: 1200, height: 720, quality: 74 },
}

const bundled = await build({ entryPoints: [join(root, 'server/db/seed/content/index.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' })
const { EXHIBITIONS } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'))

if (!existsSync(packs)) {
  console.log(`no backdrops at ${packs}: the store will show colours instead of pictures`)
  process.exit(0)
}

let made = 0, kept = 0
const missing = []
for (const ex of EXHIBITIONS) {
  for (const [use, size] of Object.entries(SIZES)) {
    const from = join(packs, ex.slug, ex.art[use])
    const to = join(out, ex.slug, `${use}.jpg`)
    if (!existsSync(from)) { missing.push(`${ex.slug}: ${ex.art[use]} (${use})`); continue }
    if (onlyMissing && existsSync(to)) { kept++; continue }
    mkdirSync(dirname(to), { recursive: true })
    // "attention" keeps the busiest part of the picture when the shape changes, e.g. a wide scene cut down to a tall one
    await sharp(from).rotate().resize(size.width, size.height, { fit: 'cover', position: sharp.strategy.attention }).jpeg({ quality: size.quality, mozjpeg: true, progressive: true }).toFile(to)
    made++
  }
}
console.log(`pictures: ${made} made${kept ? `, ${kept} already there` : ''}, for ${EXHIBITIONS.length} exhibitions`)
if (missing.length) { console.error('these backdrops are named in the content but are not in the packs:\n  ' + missing.join('\n  ')); process.exit(1) }
