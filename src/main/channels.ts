// IPC channel names, shared by main (ipcMain.handle) and preload (ipcRenderer.invoke). Pattern: booth:<area>:<fn>
export const CH = {
  cameraList: 'booth:camera:list',
  cameraConnect: 'booth:camera:connect',
  cameraCapture: 'booth:camera:capture',
  cameraStatus: 'booth:camera:status',
  cameraRetry: 'booth:camera:retry',
  cameraStartLive: 'booth:camera:startLive',
  cameraStopLive: 'booth:camera:stopLive',
  cameraChanged: 'booth:camera:changed', // main -> renderer event
  cameraFrame: 'booth:camera:frame', // main -> renderer event (live picture, jpeg bytes)
  cameraPhoto: 'booth:camera:photo', // main -> renderer event (taken with the camera's own button)
  printerList: 'booth:printer:list',
  printerPrint: 'booth:printer:print',
  printerCancel: 'booth:printer:cancel',
  printerHealth: 'booth:printer:health',
  printerTestPage: 'booth:printer:testPage',
  printerStatus: 'booth:printer:status', // main -> renderer event (print job status)
  sessionStart: 'booth:session:start',
  sessionSaveShot: 'booth:session:saveShot',
  sessionSaveComposite: 'booth:session:saveComposite',
  sessionGet: 'booth:session:get',
  sessionList: 'booth:session:list',
  sessionUpdate: 'booth:session:update',
  sessionDuplicate: 'booth:session:duplicate',
  sessionRemove: 'booth:session:remove',
  sessionSaveKeyed: 'booth:session:saveKeyed', // extra: store keyed PNG for shot index
  libraryScenes: 'booth:library:scenes',
  librarySaveScene: 'booth:library:saveScene',
  libraryDeleteScene: 'booth:library:deleteScene',
  libraryExhibits: 'booth:library:exhibits',
  librarySaveExhibit: 'booth:library:saveExhibit',
  libraryDeleteExhibit: 'booth:library:deleteExhibit',
  libraryFrames: 'booth:library:frames',
  libraryLayouts: 'booth:library:layouts',
  libraryImageUrl: 'booth:library:imageUrl',
  librarySaveAsset: 'booth:library:saveAsset',
  libraryDeleteFrame: 'booth:library:deleteFrame',
  libraryDeleteLayout: 'booth:library:deleteLayout',
  libraryExportExhibit: 'booth:library:exportExhibit',
  libraryImportExhibit: 'booth:library:importExhibit',
  libraryRemovedBuiltIn: 'booth:library:removedBuiltIn',
  libraryRestoreBuiltIn: 'booth:library:restoreBuiltIn',
  settingsGet: 'booth:settings:get',
  settingsSet: 'booth:settings:set',
  statsSummary: 'booth:stats:summary',
  statsDay: 'booth:stats:day',
  statsSaveDay: 'booth:stats:saveDay',
  aiCutout: 'booth:ai:cutout',
  librarySaveFrame: 'booth:library:saveFrame',
  librarySaveLayout: 'booth:library:saveLayout',
  shareEnabled: 'booth:share:enabled',
  shareReserve: 'booth:share:reserve',
  shareEmail: 'booth:share:email',
  shareStatus: 'booth:share:status',
  systemInfo: 'booth:system:info',
  systemOpenFolder: 'booth:system:openFolder',
  systemPickFolder: 'booth:system:pickFolder',
  systemSavePicture: 'booth:system:savePicture',
  systemAutoStart: 'booth:system:autoStart'
} as const

/** sent by the main process, never asked for */
export const EVENT_CHANNELS: readonly string[] = [CH.printerStatus, CH.cameraChanged, CH.cameraFrame, CH.cameraPhoto]
