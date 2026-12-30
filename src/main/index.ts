import { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, screen, session, shell, type BrowserWindowConstructorOptions, type Display } from 'electron'
import { join } from 'node:path'
import { initLogger, log } from './logger'
import { createServices, type DesktopHost, type Services } from './services'
import { registerIpc } from './ipc'
import { ElectronPrinter, createElectronPrintHost } from './printer/electron'
import { guestInFront, guestToNewScreen } from './guest'
import { closeTicketsWindow, openTicketsWindow } from './tickets/window'

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL
const kioskFlag = process.argv.includes('--kiosk')
let win: BrowserWindow | undefined
let guestWin: BrowserWindow | undefined
/** there was only one screen when it was opened, so it lies on the staff window's own */
let guestShares = false
let services: Services | undefined
let quitAnyway = false

initLogger(join(app.getPath('userData'), 'logs'))
process.on('uncaughtException', e => log.error('uncaughtException', e))
process.on('unhandledRejection', e => log.error('unhandledRejection', e))

if (!app.requestSingleInstanceLock()) { app.quit() } else {
  app.on('second-instance', () => { if (!win) return; if (win.isMinimized()) win.restore(); win.focus() })
  app.whenReady().then(start).catch(e => { log.error('startup failed', e); app.quit() })
  app.on('window-all-closed', () => { services?.stopCleanup(); void services?.share.stop(); app.quit() })
}

const host: DesktopHost = {
  async saveDialog({ title, defaultName, ext }) {
    const r = await dialog.showSaveDialog(win!, { title, defaultPath: join(app.getPath('downloads'), defaultName), filters: [{ name: ext, extensions: [ext] }] })
    return r.canceled || !r.filePath ? null : r.filePath
  },
  async openDialog({ title, ext, folder }) {
    const r = await dialog.showOpenDialog(win!, { title, properties: folder ? ['openDirectory', 'createDirectory'] : ['openFile'], ...(ext ? { filters: [{ name: ext.join(', '), extensions: ext }] } : {}) })
    return r.canceled ? null : r.filePaths[0] ?? null
  },
  async openPath(path) { const problem = await shell.openPath(path); if (problem) throw new Error(`could not open the folder: ${problem}`) },
  autoStart(on) {
    if (on !== undefined && app.isPackaged) app.setLoginItemSettings({ openAtLogin: on })
    return app.isPackaged && app.getLoginItemSettings().openAtLogin
  },
  info: () => ({ version: app.getVersion(), screens: screen.getAllDisplays().length, displayOpen: !!guestWin && !guestWin.isDestroyed() }),
  async openTickets(to) { openTicketsWindow(to, isDev) }
}

async function start(): Promise<void> {
  // Our own pages may use the webcam and go fullscreen. Nothing else, and no other page ever loads here.
  const allowed = (p: string) => p === 'media' || p === 'fullscreen'
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed(permission)))
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed(permission))
  powerSaveBlocker.start('prevent-display-sleep') // a sleeping laptop drops the camera and the guest screen

  const resourcesDir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  const printer = new ElectronPrinter(await createElectronPrintHost(() => win))
  const sv = services = createServices({ dataDir: app.getPath('userData'), resourcesDir, realPrinter: printer, host })
  await sv.share.start().catch(e => log.error('share start failed', e))
  registerIpc(ipcMain, sv, () => win)
  sv.cameras.on('refocus', () => { if (win && !win.isMinimized()) { win.moveTop(); win.focus() } })
  createWindow()
  void sv.applyCamera().catch(e => log.error('camera start failed', e)) // keeps trying on its own if it is not switched on yet

  screen.on('display-added', () => { if (otherScreen()) guestToNewScreen(guestWin, guestShares, wasOpen => void autoGuestScreen(wasOpen)) })
  screen.on('display-removed', () => { if (guestWin && !guestWin.isDestroyed() && !otherScreen()) guestWin.close() }) // or it would land on top of the console
  app.on('activate', () => { if (!win) createWindow() })
}

/** true only for this app's own display route (dev server or packaged file), never an arbitrary page */
export function isDisplayUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.hash !== '#/display') return false
    if (process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL)) return true
    return u.protocol === 'file:' && u.pathname.endsWith('/renderer/index.html')
  } catch { return false }
}

// ─── guest screen ───
const otherScreen = (): Display | undefined => {
  if (!win) return undefined
  const mine = screen.getDisplayMatching(win.getBounds()).id
  return screen.getAllDisplays().find(d => d.id !== mine)
}
function guestOptions(): BrowserWindowConstructorOptions {
  const ext = otherScreen(), b = (ext ?? screen.getPrimaryDisplay()).bounds
  return {
    x: b.x, y: b.y, width: ext ? b.width : 960, height: ext ? b.height : 540, ...(ext ? { fullscreen: true } : {}), // a plain `false` would forbid it on a mac for good
    autoHideMenuBar: true, backgroundColor: '#000000', title: ext ? 'imagine booth — guest screen' : 'guest screen · press esc to go back to the booth',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: isDev, backgroundThrottling: false }
  }
}
function trackGuest(w: BrowserWindow): void {
  guestWin = w; guestShares = !otherScreen()
  w.on('closed', () => { if (guestWin === w) guestWin = undefined })
  if (guestShares) w.on('page-title-updated', e => e.preventDefault()) // its title says how to come back
  if (!isDev) { w.webContents.on('will-navigate', e => e.preventDefault()); w.webContents.on('context-menu', e => e.preventDefault()) }
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  guestInFront(w, () => win, guestShares)
}
/** Opens the guest screen, or brings the open one to the front. The window is made here and not by the page: a page may not steer another window to a local file. */
function openGuestScreen(): void {
  if (guestWin && !guestWin.isDestroyed()) { if (guestWin.isMinimized()) guestWin.restore(); guestWin.show(); return }
  const w = new BrowserWindow(guestOptions())
  trackGuest(w)
  const loaded = isDev ? w.loadURL(`${process.env.ELECTRON_RENDERER_URL!.replace(/\/$/, '')}/#/display`) : w.loadFile(join(__dirname, '../renderer/index.html'), { hash: '/display' })
  loaded.catch(e => log.error('guest screen did not load', e))
}
/** a second screen is there: show guests themselves on it, unless the venue switched that off. a guest screen that was open goes there in any case */
async function autoGuestScreen(wasOpen = false): Promise<void> {
  if (!win || (guestWin && !guestWin.isDestroyed()) || !otherScreen()) return
  const s = await services?.settings.get()
  if (!s || (s.autoDisplay === false && !wasOpen) || s.mode === 'kiosk') return
  openGuestScreen()
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600, show: false, backgroundColor: '#000000', title: 'imagine booth',
    kiosk: kioskFlag, fullscreen: kioskFlag, autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      devTools: isDev, spellcheck: false, backgroundThrottling: false
    }
  })
  const wc = win.webContents
  // no pinch zoom (electron's default, said out loud). asked once a page is there: on a window that has loaded nothing yet the call is rejected
  wc.on('did-finish-load', () => { wc.setVisualZoomLevelLimits(1, 1).catch(() => undefined) })
  win.once('ready-to-show', () => { if (!kioskFlag) win?.maximize(); win?.show(); void autoGuestScreen() })
  win.on('close', e => {
    const n = services?.printQueue.waiting ?? 0
    if (quitAnyway || !n) return
    const choice = dialog.showMessageBoxSync(win!, {
      type: 'question', buttons: ['keep the booth open', 'quit anyway'], defaultId: 0, cancelId: 0, title: 'imagine booth',
      message: n === 1 ? '1 print is still on its way to the printer.' : `${n} prints are still on their way to the printer.`, detail: 'quitting now would lose them.'
    })
    if (choice === 0) e.preventDefault(); else quitAnyway = true
  })
  win.on('closed', () => { win = undefined; if (guestWin && !guestWin.isDestroyed()) guestWin.close(); closeTicketsWindow() })

  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') { e.preventDefault(); if (win && !kioskFlag) win.setFullScreen(!win.isFullScreen()) ; return }
    if (isDev) return
    const k = input.key.toLowerCase()
    const devtools = input.key === 'F12' || ((input.control || input.meta) && input.shift && (k === 'i' || k === 'j' || k === 'c'))
    const reload = (input.control || input.meta) && (k === 'r' || k === 'w') || input.key === 'F5'
    const zoom = (input.control || input.meta) && ['+', '-', '=', '0'].includes(input.key)
    if (devtools || reload || zoom) e.preventDefault()
  })
  if (!isDev) {
    wc.on('devtools-opened', () => wc.closeDevTools())
    wc.on('will-navigate', e => e.preventDefault())
    wc.on('context-menu', e => e.preventDefault())
  }
  wc.setWindowOpenHandler(({ url }) => {
    // Staff console -> guest screen: only our own '#/display' route.
    if (isDisplayUrl(url)) openGuestScreen()
    else if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // a fresh page (first load, reload after a crash) asks for the live picture itself. moving about inside the page must not stop it
  wc.on('did-start-navigation', d => { if (d.isMainFrame && !d.isSameDocument) void services?.cameras.stopLive() })
  wc.on('render-process-gone', (_e, d) => { log.error('renderer gone', d); if (d.reason !== 'clean-exit') wc.reload() })

  if (isDev) void win.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}
