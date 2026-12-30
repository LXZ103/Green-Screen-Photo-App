// What a link to this site looks like when somebody shares it in a chat, an email or a post.

import type { Locale } from './api'

export interface Preview {
  title: string; text: string
  /** the language the text is in */
  locale: Locale
  /** a picture on this site, by its path · how big it is, null when nobody knows · what it shows, for people who cannot see it */
  picture: string; size: { width: number; height: number } | null; alt: string
}
/** the same for the back office. site: what stands under it · seen: guests can open its page. Until they can, a shared link looks like the shop itself */
export interface ShareCard extends Preview { site: string; seen: boolean }
