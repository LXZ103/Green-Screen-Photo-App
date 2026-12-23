import sharp from 'sharp'
import type { PrintSize } from '@shared/types'
import { PRINT_DPI, printPixels } from './sizes'

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** A page that shows at a glance whether paper size, borderless printing, ribbon and colours are right. */
export async function testPage(o: { size: PrintSize; printer: string; venue: string; when: Date }): Promise<Buffer> {
  const { w, h } = printPixels(o.size)
  const mm = PRINT_DPI / 25.4, u = w / 1200
  const line = (inset: number, col: string, dash = '') => `<rect x="${inset}" y="${inset}" width="${w - inset * 2}" height="${h - inset * 2}" fill="none" stroke="${col}" stroke-width="${Math.max(2, 4 * u)}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
  const t = (x: number, y: number, s: string, size: number, weight = 400, col = '#181818', anchor = 'middle') =>
    `<text x="${x}" y="${y}" font-family="Poppins, Arial, Helvetica, sans-serif" font-size="${size * u}" font-weight="${weight}" fill="${col}" text-anchor="${anchor}">${esc(s)}</text>`
  const cols = ['#B80021', '#1f9d4d', '#1f4fd0', '#00a5d8', '#d0117f', '#f5c400', '#f1c9ab', '#c68a63', '#7a4a30', '#3b2219']
  const bw = (w * 0.76) / cols.length, gx = w * 0.12
  const bars = cols.map((c, i) => `<rect x="${gx + i * bw}" y="${h * 0.36}" width="${bw + 1}" height="${h * 0.09}" fill="${c}"/>`).join('')
  const greys = Array.from({ length: 11 }, (_, i) => { const v = Math.round(255 * i / 10); return `<rect x="${gx + i * (w * 0.76 / 11)}" y="${h * 0.46}" width="${w * 0.76 / 11 + 1}" height="${h * 0.06}" fill="rgb(${v},${v},${v})"/>` }).join('')
  const checks = ['every side shows the red line: paper size is right', 'the greys look grey, not pink or green', 'no stripes, spots or faded patches', 'this text is sharp']
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#181818"/><stop offset=".5" stop-color="#B80021"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="#fff"/>
${line(1.5 * mm, '#B80021')}${line(4 * mm, '#8a8a8a', `${10 * u} ${10 * u}`)}
${t(w / 2, h * 0.15, 'test print', 96, 700)}
${t(w / 2, h * 0.2, o.venue, 40)}
${t(w / 2, h * 0.245, `${o.printer} · ${o.size.replace('-strip', ' strip')}`, 32, 400, '#5a5a5a')}
${t(w / 2, h * 0.28, o.when.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }), 32, 400, '#5a5a5a')}
${bars}${greys}<rect x="${gx}" y="${h * 0.53}" width="${w * 0.76}" height="${h * 0.05}" fill="url(#g)"/>
${checks.map((c, i) => `<circle cx="${gx + 16 * u}" cy="${h * (0.655 + i * 0.045) - 11 * u}" r="${14 * u}" fill="none" stroke="#181818" stroke-width="${4 * u}"/>${t(gx + 52 * u, h * (0.655 + i * 0.045), c, 34, 400, '#181818', 'start')}`).join('')}
${t(w / 2, h * 0.88, 'if a red side is cut off, set the printer’s own paper size', 28, 400, '#5a5a5a')}
${t(w / 2, h * 0.905, `to ${o.size === '2x6-strip' ? '4x6' : o.size} borderless in its printing preferences`, 28, 400, '#5a5a5a')}
</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}
