// The ticketing window (imagination station): the ticketing server's staff pages, in a window of their own.
// It shows pages from the internet, so it is shut off from the booth: no preload (the pages never see window.booth), no node,
// a sandbox, and its own cookie jar. What it may and may not do is decided in ./guard; this file only wires that to electron.
import { BrowserWindow, session, shell } from 'electron'
import { log } from '../logger'
import { elsewherePage, newWindowAction, offlinePage, staysOnTickets, ticketsPermission, TICKETS_PARTITION, TICKETS_TITLE } from './guard'

let ticketsWin: BrowserWindow | undefined
/** the ticketing server the window is for right now: every rule below is measured against it */
let origin = ''
let staffPage = ''
let guarded = false

/** Permissions for that cookie jar, set once: the camera for the ticketing server's own pages (staff scan tickets with it), nothing else. */
function guardSession(): void {
  if (guarded) return
  guarded = true
  const ses = session.fromPartition(TICKETS_PARTITION)
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const kinds = 'mediaTypes' in details ? details.mediaTypes : undefined
    cb(ticketsPermission(permission, details.requestingUrl || wc?.getURL(), origin, kinds))
  })
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) =>
    ticketsPermission(permission, requestingOrigin || details.requestingUrl, origin, details.mediaType ? [details.mediaType] : undefined))
}

/** Opens the ticketing window on the staff page, or brings the open one to the front. */
export function openTicketsWindow(to: { url: string; origin: string }, isDev: boolean): void {
  const moved = to.url !== staffPage
  origin = to.origin; staffPage = to.url
  guardSession()
  if (ticketsWin && !ticketsWin.isDestroyed()) {
    const w = ticketsWin
    // the address was changed in admin since, or the window is on its "can't reach tickets" page: go to the right place.
    // otherwise it is left as it is: someone may be in the middle of a sale
    if (moved || !staysOnTickets(w.webContents.getURL(), origin)) void w.loadURL(staffPage).catch(() => undefined)
    if (w.isMinimized()) w.restore()
    w.show(); w.focus()
    return
  }
  const w = ticketsWin = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600, show: false, backgroundColor: '#181818', title: TICKETS_TITLE, autoHideMenuBar: true,
    // no preload on purpose
    webPreferences: { partition: TICKETS_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: isDev, spellcheck: false }
  })
  const wc = w.webContents
  w.on('page-title-updated', e => e.preventDefault()) // the window keeps its own name, whatever the page calls itself
  w.on('closed', () => { if (ticketsWin === w) ticketsWin = undefined })

  // stays on the ticketing server: a link or a redirect to anywhere else goes nowhere
  // a window with no page of tickets in it yet (the address itself sent it away) would stay empty after that: it says so instead
  const refused = (to: string) => {
    if (staysOnTickets(wc.getURL(), origin)) return
    const page = elsewherePage(staffPage, to)
    setImmediate(() => { if (!wc.isDestroyed()) void wc.loadURL(page).catch(() => undefined) })
  }
  wc.on('will-navigate', d => {
    if (d.isMainFrame === false || staysOnTickets(d.url, origin)) return
    d.preventDefault(); log.warn('tickets window: a link to another site was not followed'); refused(d.url)
  })
  wc.on('will-redirect', d => {
    if (d.isMainFrame === false || staysOnTickets(d.url, origin)) return
    d.preventDefault(); log.warn('tickets window: a redirect to another site was not followed'); refused(d.url)
  })
  wc.on('will-attach-webview', e => e.preventDefault())
  // never a second window: the ticketing server's own pages open here (where staff are signed in), plain https links in the computer's browser
  wc.setWindowOpenHandler(({ url }) => {
    const what = newWindowAction(url, origin)
    if (what === 'here') void wc.loadURL(url).catch(() => undefined)
    else if (what === 'browser') void shell.openExternal(url)
    return { action: 'deny' }
  })
  // no internet, or a wrong address: say so in the window instead of leaving it empty (-3 = a load stopped on purpose, by the rules above)
  wc.on('did-fail-load', (_e, code, _text, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith('data:')) return
    log.warn(`tickets window: the page did not load (${code})`)
    void wc.loadURL(offlinePage(staffPage)).catch(() => undefined)
  })
  wc.on('render-process-gone', (_e, d) => { log.error('tickets window: renderer gone', d.reason) })

  w.maximize(); w.show()
  void w.loadURL(staffPage).catch(() => undefined) // a failed load is handled above
}

export function closeTicketsWindow(): void {
  if (ticketsWin && !ticketsWin.isDestroyed()) ticketsWin.close()
}
