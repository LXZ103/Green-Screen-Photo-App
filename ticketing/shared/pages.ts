// Which pages of the store may let an ad tracker in. Used by the server for the headers and by the store before it moves on.

/** the front page, an exhibition's own page, and the page after paying. The hosted rules use these two patterns as they are, and no address matches both */
export const OPEN_PAGES = '^/(?:e/[^/]+/?|thanks/?)?$'
export const CLOSED_PAGES = '^/(?!(?:e/[^/]+/?|thanks/?)?$).*$'
export const isOpenPage = (path: string): boolean => new RegExp(OPEN_PAGES).test(path)
