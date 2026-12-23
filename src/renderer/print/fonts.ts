// Poppins for the words on a print. A worker cannot see the page's fonts, so the two weights used on paper travel inside the script.
// @ts-ignore vite asset import (data url)
import p500 from '../theme/fonts/poppins-500-latin.woff2?inline'
// @ts-ignore vite asset import (data url)
import p600 from '../theme/fonts/poppins-600-latin.woff2?inline'

let ready: Promise<void> | undefined
export function loadPrintFonts(): Promise<void> {
  return ready ??= (async () => {
    try {
      const set = (typeof document !== 'undefined' ? document.fonts : (self as unknown as { fonts?: FontFaceSet }).fonts)
      if (!set || typeof FontFace === 'undefined') return
      for (const [w, url] of [['500', p500], ['600', p600]] as [string, string][]) set.add(await new FontFace('Poppins', `url(${url})`, { weight: w }).load())
    } catch { /* prints fall back to the computer's own font */ }
  })()
}
