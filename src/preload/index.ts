import { contextBridge, ipcRenderer } from 'electron'
import type { BoothAPI, ImageData64, Session } from '../shared/types'
import { cleanError } from '../shared/friendly'
import { CH } from '../main/channels'

/** BoothAPI plus an optional extra used by admin tools. */
export interface BoothAPIExt extends BoothAPI {
  session: BoothAPI['session'] & { saveKeyed(id: string, index: number, dataUrl: ImageData64): Promise<Session> }
}

/** Errors arrive wrapped in Electron's own wording; staff should only ever read the reason. */
const inv = async <T>(ch: string, ...a: unknown[]): Promise<T> => {
  try { return await ipcRenderer.invoke(ch, ...a) as T } catch (e) { throw new Error(cleanError(e)) }
}
const on = <T>(ch: string, cb: (v: T) => void): (() => void) => {
  const fn = (_e: unknown, v: T) => cb(v)
  ipcRenderer.on(ch, fn)
  return () => { ipcRenderer.removeListener(ch, fn) }
}

const booth: BoothAPIExt = {
  camera: {
    list: () => inv(CH.cameraList),
    connect: id => inv(CH.cameraConnect, id),
    capture: () => inv(CH.cameraCapture),
    status: () => inv(CH.cameraStatus),
    retry: () => inv(CH.cameraRetry),
    onStatus: cb => on(CH.cameraChanged, cb),
    startLive: () => inv(CH.cameraStartLive),
    stopLive: () => inv(CH.cameraStopLive),
    onFrame: cb => on(CH.cameraFrame, cb),
    onPhoto: cb => on(CH.cameraPhoto, cb)
  },
  printer: {
    list: () => inv(CH.printerList),
    print: (sessionId, copies, opts) => inv(CH.printerPrint, sessionId, copies, opts),
    cancel: jobId => inv(CH.printerCancel, jobId),
    onStatus: cb => on(CH.printerStatus, cb),
    health: () => inv(CH.printerHealth),
    testPage: printer => inv(CH.printerTestPage, printer)
  },
  session: {
    start: () => inv(CH.sessionStart),
    saveShot: (id, d) => inv(CH.sessionSaveShot, id, d),
    saveComposite: (id, d, photo) => inv(CH.sessionSaveComposite, id, d, photo),
    get: id => inv(CH.sessionGet, id),
    list: limit => inv(CH.sessionList, limit),
    update: (id, patch) => inv(CH.sessionUpdate, id, patch),
    duplicate: id => inv(CH.sessionDuplicate, id),
    remove: id => inv(CH.sessionRemove, id),
    saveKeyed: (id, i, d) => inv(CH.sessionSaveKeyed, id, i, d)
  },
  library: {
    scenes: () => inv(CH.libraryScenes),
    saveScene: (s, img) => inv(CH.librarySaveScene, s, img),
    deleteScene: id => inv(CH.libraryDeleteScene, id),
    exhibits: () => inv(CH.libraryExhibits),
    saveExhibit: e => inv(CH.librarySaveExhibit, e),
    deleteExhibit: id => inv(CH.libraryDeleteExhibit, id),
    exportExhibit: id => inv(CH.libraryExportExhibit, id),
    importExhibit: () => inv(CH.libraryImportExhibit),
    removedBuiltIn: () => inv(CH.libraryRemovedBuiltIn),
    restoreBuiltIn: folder => inv(CH.libraryRestoreBuiltIn, folder),
    frames: () => inv(CH.libraryFrames),
    saveFrame: (f, img) => inv(CH.librarySaveFrame, f, img),
    deleteFrame: id => inv(CH.libraryDeleteFrame, id),
    layouts: () => inv(CH.libraryLayouts),
    saveLayout: l => inv(CH.librarySaveLayout, l),
    deleteLayout: id => inv(CH.libraryDeleteLayout, id),
    saveAsset: (kind, id, d) => inv(CH.librarySaveAsset, kind, id, d),
    imageUrl: file => inv(CH.libraryImageUrl, file)
  },
  settings: {
    get: () => inv(CH.settingsGet),
    set: s => inv(CH.settingsSet, s)
  },
  stats: { summary: () => inv(CH.statsSummary), day: d => inv(CH.statsDay, d), saveDay: d => inv(CH.statsSaveDay, d) },
  ai: { cutout: d => inv(CH.aiCutout, d) },
  share: {
    enabled: () => inv(CH.shareEnabled),
    reserve: id => inv(CH.shareReserve, id),
    email: (shareId, email, consent, marketing) => inv(CH.shareEmail, shareId, email, consent, marketing),
    status: () => inv(CH.shareStatus)
  },
  system: {
    info: () => inv(CH.systemInfo),
    openFolder: which => inv(CH.systemOpenFolder, which),
    pickFolder: title => inv(CH.systemPickFolder, title),
    savePicture: (name, d) => inv(CH.systemSavePicture, name, d),
    autoStart: on => inv(CH.systemAutoStart, on)
  },
  tickets: {
    open: () => inv(CH.ticketsOpen),
    ping: draft => inv(CH.ticketsPing, draft),
    lookup: code => inv(CH.ticketsLookup, code),
    redeem: (entitlementId, reference) => inv(CH.ticketsRedeem, entitlementId, reference),
    unredeem: redemptionId => inv(CH.ticketsUnredeem, redemptionId)
  }
}

contextBridge.exposeInMainWorld('booth', booth)
