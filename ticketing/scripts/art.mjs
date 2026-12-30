// Makes the store's pictures from the photo booth's backdrops (../resources/exhibits/<exhibition>/…):
// for every exhibition a wide hero, a card, a tall one for phones and kiosks, one for its gift voucher, and one with our name on it for shared links.
// Which backdrop goes where is written in each exhibition's file in server/db/seed/content, and for shared links below.
//
//   node scripts/art.mjs               make them all again
//   node scripts/art.mjs --if-missing  only when some are not there yet (what `npm run build` does)
//
// The results go to public/exhibits/, which is not kept in git: they are made from files that are.
import { build } from 'esbuild'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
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

// The picture on the card a chat shows for a link. People see it small and a whole backdrop is mostly floor, so it is a part of one: where that part
// begins (x, y) and how wide it is (w), each as a part of the backdrop. left: our name stands in the left corner, because there is something in the right one.
// An exhibition that is not here gets the busiest part of its hero.
const CARD = { width: 1200, height: 630 }, MOST_BYTES = 300_000   // what WhatsApp still takes
const PARTS = {
  titanic: { of: 'grand-staircase', x: 0, y: 0, w: 1 },
  banksy: { of: 'balloon-wall', x: .16, y: 0, w: .84, left: true },
  dinosaurs: { of: 't-rex-clearing', x: .15, y: .17, w: .8 },
  'king-tut': { of: 'burial-chamber', x: 0, y: .09, w: 1 },
  'van-gogh': { of: 'starry-night', x: 0, y: .07, w: 1 },
  mars: { of: 'surface-base', x: 0, y: .13, w: 1 },
  oceans: { of: 'coral-reef', x: 0, y: .075, w: 1 },
  astronaut: { of: 'launch-pad', x: .33, y: .06, w: .64 },
  'backyard-adventures': { of: 'treehouse', x: 0, y: .04, w: .84 },
  'cats-and-dogs': { of: 'living-room', x: 0, y: .09, w: 1 },
  'da-vinci': { of: 'flying-machine', x: 0, y: .05, w: 1 },
  'de-extinction': { of: 'mammoth-steppe', x: .03, y: .25, w: .94 },
  'earth-matters': { of: 'rainforest', x: .05, y: .04, w: .85 },
  'explore-your-world': { of: 'shipwreck', x: .06, y: .18, w: .88 },
  food: { of: 'grand-kitchen', x: .04, y: .12, w: .92 },
  gardening: { of: 'glasshouse', x: 0, y: 0, w: 1 },
  'going-places': { of: 'airfield', x: 0, y: .09, w: 1 },
  'ice-dinosaurs': { of: 'northern-lights-herd', x: 0, y: .04, w: 1 },
  'real-bodies': { of: 'anatomy-theatre', x: 0, y: .02, w: 1 },
  rescue: { of: 'fire-station', x: .17, y: .17, w: .8 },
  'science-fiction': { of: 'future-city', x: 0, y: .03, w: 1 },
  steampunk: { of: 'airship-dock', x: 0, y: 0, w: 1 },
  'super-human': { of: 'bionics-lab', x: 0, y: .05, w: 1 },
  'top-secret': { of: 'operations-room', x: 0, y: .03, w: 1 },
}
// the shop's own card, for every page that is not about one exhibition: eight scenes, and our name over the middle of them
const TILES = [
  { of: 'titanic/grand-staircase', x: .2, y: .02, w: .6 }, { of: 'van-gogh/starry-night', x: 0, y: .05, w: .5 }, { of: 'banksy/graffiti-tunnel', x: .5, y: .02, w: .5 }, { of: 'oceans/coral-reef', x: .05, y: .08, w: .58 },
  { of: 'king-tut/burial-chamber', x: .59, y: .08, w: .41 }, { of: 'mars/surface-base', x: 0, y: .1, w: .55 }, { of: 'earth-matters/rainforest', x: .25, y: .15, w: .5 }, { of: 'dinosaurs/t-rex-clearing', x: .49, y: .16, w: .43 },
]
const wordmark = join(root, 'public/logo/imagine-white.png')
const svg = (inside, { width, height } = CARD) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inside}</svg>`)

/** a part of a backdrop, in the shape asked for */
async function part(from, { x, y, w }, shape) {
  const all = await sharp(from).metadata(), width = Math.round(all.width * w), height = Math.min(all.height, Math.round(width * shape.height / shape.width))
  const at = { left: Math.min(Math.round(all.width * x), all.width - width), top: Math.min(Math.round(all.height * y), all.height - height), width, height }
  return sharp(from).extract(at).resize(shape.width, shape.height)
}
/** as good as it can be without getting too big for a chat */
async function small(picture, to) {
  let quality = 80, bytes = await picture.jpeg({ quality, mozjpeg: true, progressive: true }).toBuffer()
  while (bytes.length > MOST_BYTES && quality > 40) bytes = await picture.jpeg({ quality: quality -= 8, mozjpeg: true, progressive: true }).toBuffer()
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, bytes)
}
async function cardOf(from, piece, to) {
  const name = await sharp(wordmark).resize({ width: 176 }).toBuffer({ resolveWithObject: true }), left = !!piece?.left
  // a soft shade in the corner, so that white can be read on snow and on sand
  const shade = svg(`<radialGradient id="g" cx="${left ? 0 : 1}" cy="1" r="1"><stop offset="0" stop-opacity=".62"/><stop offset=".55" stop-opacity=".34"/><stop offset="1" stop-opacity="0"/></radialGradient><rect x="${left ? 0 : 680}" y="290" width="520" height="340" fill="url(#g)"/>`)
  const scene = await (piece ? await part(from, piece, CARD) : sharp(from).rotate().resize(CARD.width, CARD.height, { fit: 'cover', position: sharp.strategy.attention })).toBuffer()
  await small(sharp(scene).composite([{ input: shade }, { input: name.data, left: left ? 44 : CARD.width - 44 - name.info.width, top: CARD.height - 36 - name.info.height }]), to)
}
/** without the backdrops it is our name alone */
async function shopCard(to) {
  const gap = 14, tile = { width: (CARD.width - 5 * gap) / 4 | 0, height: (CARD.height - 3 * gap) / 2 | 0 }
  const round = svg('<rect width="100%" height="100%" rx="40"/>', tile), name = await sharp(wordmark).resize({ width: 400 }).toBuffer({ resolveWithObject: true })
  const tiles = await Promise.all(TILES.map((t, i) => [join(packs, `${t.of}.jpg`), t, i]).filter(([from]) => existsSync(from)).map(async ([from, t, i]) => ({
    input: await (await part(from, t, tile)).composite([{ input: round, blend: 'dest-in' }]).png().toBuffer(), left: gap + (i % 4) * (tile.width + gap), top: gap + (i / 4 | 0) * (tile.height + gap),
  })))
  await small(sharp({ create: { ...CARD, channels: 3, background: '#181818' } }).composite([
    ...tiles, { input: svg('<rect x="330" y="195" width="540" height="240" rx="90" fill="#181818"/>') },
    { input: name.data, left: Math.round((CARD.width - name.info.width) / 2), top: Math.round((CARD.height - name.info.height) / 2) },
  ]), to)
}

const bundled = await build({ entryPoints: [join(root, 'server/db/seed/content/index.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' })
const { EXHIBITIONS } = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'))

let made = 0, kept = 0
const shop = join(out, 'shop.jpg')
if (onlyMissing && existsSync(shop)) kept++
else { await shopCard(shop); made++ }

if (!existsSync(packs)) {
  console.log(`no backdrops at ${packs}: the store will show colours instead of pictures`)
  process.exit(0)
}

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
  const piece = PARTS[ex.slug], scene = piece ? `${piece.of}.jpg` : ex.art.hero, from = join(packs, ex.slug, scene), to = join(out, ex.slug, 'share.jpg')
  if (!existsSync(from)) missing.push(`${ex.slug}: ${scene} (shared links)`)
  else if (onlyMissing && existsSync(to)) kept++
  else { await cardOf(from, piece, to); made++ }
}
console.log(`pictures: ${made} made${kept ? `, ${kept} already there` : ''}, for ${EXHIBITIONS.length} exhibitions`)
if (missing.length) { console.error('these backdrops are named in the content but are not in the packs:\n  ' + missing.join('\n  ')); process.exit(1) }
