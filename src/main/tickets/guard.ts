// What the ticketing window may do. It shows pages from the internet (the ticketing server's staff pages), so it gets nothing
// of the booth: no preload, no node, its own cookie jar. These are the decisions, kept free of electron so they can be tested.

/** the session the ticketing window lives in: sign-in is remembered here, apart from the booth's own pages */
export const TICKETS_PARTITION = 'persist:tickets'
export const TICKETS_TITLE = 'imagination station · tickets'

const originOf = (url: unknown): string | null => {
  try { const o = new URL(String(url)).origin; return o === 'null' ? null : o } catch { return null }
}

/** May the window go to this page? Only pages of the ticketing server itself. */
export const staysOnTickets = (url: unknown, origin: string): boolean => !!origin && originOf(url) === origin

/**
 * A page asked for a new window. It never gets one.
 * 'here' = a page of the ticketing server: shown in the ticketing window, where staff are signed in.
 * 'browser' = a plain https link to somewhere else: handed to the computer's own browser.
 * 'drop' = anything else (file:, javascript:, plain http, custom app links).
 */
export function newWindowAction(url: unknown, origin: string): 'here' | 'browser' | 'drop' {
  if (staysOnTickets(url, origin)) return 'here'
  try { return new URL(String(url)).protocol === 'https:' ? 'browser' : 'drop' } catch { return 'drop' }
}

/**
 * May a page in the ticketing window use this? Only the camera (door staff scan tickets with it), and only for the ticketing
 * server's own pages. The microphone, location, notifications, the clipboard and everything else are refused.
 * `kinds`: what the page wants of 'media' ('video', 'audio'), when electron says.
 */
export function ticketsPermission(permission: string, requestingUrl: unknown, origin: string, kinds?: readonly string[]): boolean {
  if (permission !== 'media' || !staysOnTickets(requestingUrl, origin)) return false
  return !(kinds ?? []).some(k => k !== 'video' && k !== 'unknown')
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
/** A page of the window's own, for when it has nothing of tickets to show: plain words and one link that tries again. Runs no script. */
function ownPage(heading: string, words: string, staffUrl: string): string {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(TICKETS_TITLE)}</title>
<style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;box-sizing:border-box;background:#181818;color:#fff;font:400 18px/1.5 Poppins,system-ui,-apple-system,"Segoe UI",sans-serif;text-transform:lowercase;text-align:center}h1{margin:0;font-size:34px;font-weight:700;letter-spacing:-.02em}p{margin:0;max-width:34em;color:rgba(255,255,255,.72);text-wrap:balance}a{margin-top:10px;display:inline-flex;align-items:center;min-height:52px;padding:0 28px;border-radius:999px;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.4);color:#fff;font-weight:700;text-decoration:none}a:hover,a:focus-visible{background:#fff;color:#181818;outline:none}</style></head>
<body><h1>${esc(heading)}</h1><p>${esc(words)}</p><a href="${esc(staffUrl)}">try again</a></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}
/** What the window shows when the ticketing server cannot be reached. */
export const offlinePage = (staffUrl: string): string =>
  ownPage('can’t reach tickets', 'check this computer’s internet connection. if that is fine, check the tickets address in admin, settings.', staffUrl)
/**
 * What the window shows when the tickets address sends it to another website before any page of tickets is up (the address
 * moved, or the site signs people in somewhere else). The window does not follow, and without this it would stay empty.
 * `to`: where it was sent. Only the site's name is shown, and only when it is a web address.
 */
export function elsewherePage(staffUrl: string, to: unknown): string {
  let site = ''
  try { const u = new URL(String(to)); if (u.protocol === 'https:' || u.protocol === 'http:') site = u.origin.slice(0, 120) } catch { /* not an address: not shown */ }
  return ownPage('tickets is somewhere else',
    `the tickets address sends this window on to ${site || 'another website'}, and the window only shows the address from admin, settings. if that is where your tickets site lives, use it as the tickets address. if not, tell whoever set tickets up.`, staffUrl)
}
