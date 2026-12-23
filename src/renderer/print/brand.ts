// The logo that goes on prints: the venue's own, or imagine's.
import type { VenueSettings } from '../../shared/types'
import { dataUrlToImageData } from '../kiosk/imaging'
import type { BrandLogo } from './sheet'
// @ts-ignore vite asset import (url string)
import imagineUrl from '../../../resources/logos/imagine-white.png?url'

const cache = new Map<string, Promise<BrandLogo | undefined>>()
export function brandLogo(settings: Pick<VenueSettings, 'brand'>): Promise<BrandLogo | undefined> {
  const file = settings.brand?.logoFile || ''
  let p = cache.get(file)
  if (!p) {
    p = (async () => {
      if (file) {
        try {
          const url = await window.booth.library.imageUrl(file)
          if (url) return { img: await dataUrlToImageData(url, 900), builtin: false }
        } catch { /* the file is gone: imagine's logo is better than none */ }
      }
      return { img: await dataUrlToImageData(imagineUrl, 700), builtin: true }
    })().catch(() => undefined)
    cache.set(file, p)
  }
  return p
}
