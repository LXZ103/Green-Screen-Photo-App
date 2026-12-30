// ─── Shared contracts. Every module codes against THIS file. Change only with the integrator. ───
import type { TicketLookup, TicketRedemption, TicketsPing, TicketUnredeemed } from './tickets'

export type ImageData64 = string // data URL (image/jpeg|png) – used across IPC for simplicity

/** Green-screen keying parameters. All 0..1 unless noted. */
export interface KeyParams {
  keyColor: [number, number, number] // sampled RGB 0..255, default [0,177,64]
  similarity: number   // how far from keyColor counts as background (default 0.40)
  smoothness: number   // edge feather (default 0.10)
  spill: number        // spill suppression strength (default 0.50)
  edgeShrink: number   // px choke of the matte, 0..4 (default 0: edges are unmixed instead of cut off)
  mode: 'chroma' | 'ai' | 'auto'
  /** 'Stage' / garbage matte: fraction (0..0.45) of each frame edge to discard outright. Use when the camera sees past the
   *  edges of the green screen (walls, ceiling, equipment). Undefined = whole frame is used. */
  stage?: { left: number; right: number; top: number; bottom: number }
}
export const DEFAULT_KEY: KeyParams = {
  keyColor: [0, 177, 64], similarity: 0.4, smoothness: 0.1, spill: 0.5, edgeShrink: 0, mode: 'auto'
}

export interface BackgroundScene {
  id: string
  name: string
  category: string          // e.g. "dinosaurs", "space", "art", "ancient egypt"
  file: string              // path relative to data dir backgrounds/
  thumb?: string
  /** where the subject is anchored: 0..1 of canvas */
  anchor: { x: number; y: number; scale: number }
  enabled: boolean
  /** Which exhibit pack this backdrop belongs to. Undefined = the built-in 'general' set. */
  exhibitId?: string
  /** Fraction (0..0.45) trimmed off each edge of the image before use: removes print borders and crop marks. */
  crop?: SceneCrop
  /** Which point of the (trimmed) image stays in shot when it is cropped to the photo's shape. 0..1, default centre. */
  focus?: { x: number; y: number }
  /** Shape of the guest's photo on this backdrop. Default portrait (2:3); landscape = 3:2 for wide artwork. */
  orientation?: 'portrait' | 'landscape'
  /** original file name of the image (exhibit.json entries are matched by it) */
  source?: string
  /** transparent PNG drawn in FRONT of the guests (a railing, plants, a frame edge) so they stand inside the picture, not on it */
  foreground?: string
  /** how strongly guests are blended into this backdrop, each 0..1 (undefined = a sensible default) */
  look?: SceneLook
}
export interface SceneLook {
  /** soft shadow where feet touch the ground */
  shadow?: number
  /** shadow cast on a wall right behind the guests (murals, brick walls); default 0 */
  wall?: number
  /** backdrop light spilling over the guests' edges */
  wrap?: number
  /** pull the guests' brightness and tint toward the backdrop */
  match?: number
}
export interface SceneCrop { left: number; right: number; top: number; bottom: number }

/** A set of backdrops for one exhibit (e.g. 'Banksy'). The booth shows one exhibit at a time (VenueSettings.activeExhibitId). */
export interface Exhibit {
  id: string
  name: string
  /** optional note shown to staff, e.g. city or run dates */
  location?: string
  /** folder under <data>/exhibits/ this pack was installed from (drop-in packs); undefined for packs built in the admin */
  folder?: string
  /** has backdrops that came with the app: removing them can be undone (library.restoreBuiltIn) */
  builtIn?: boolean
}
/** backdrops a booth has removed that can be brought back: a whole pack, or some of its pictures. `own` = from the venue's own exhibit folder, not from the app */
export interface RemovedPack { folder: string; name: string; scenes: number; own?: boolean }

export interface FrameOverlay { id: string; name: string; file: string; enabled: boolean } // transparent PNG overlay

export type PrintSize = '4x6' | '2x6-strip' | '5x7' | '6x8'
export interface PrintLayout {
  id: string
  name: string
  size: PrintSize
  photosPerSheet: 1 | 2 | 3 | 4
  showLogo: boolean
  footerText?: string       // e.g. "Franklin Institute · 2026"
  qrCode: boolean           // link to digital download
  /** 'card' = picture inside a paper border (default). 'full' = picture runs to the paper's edge, logo and text sit on top. */
  style?: 'card' | 'full'
  /** paper colour behind the pictures and the colour of the text on it (css hex) */
  paper?: string
  ink?: string
  /** staff mode prints the ticket number; false leaves it off (default true) */
  showTicket?: boolean
  /** designer-made artwork: a sheet-sized PNG with transparent windows. The photos show through the windows. */
  template?: string
  /** the photo windows of `template`, as fractions of the sheet (found automatically when it is added) */
  windows?: LayoutWindow[]
  /** the artwork is wider than tall, so the sheet lies on its side */
  wide?: boolean
}
export interface LayoutWindow { x: number; y: number; w: number; h: number }

export interface CameraDevice { id: string; label: string; kind: 'webcam' | 'dslr' | 'simulated' | 'folder' }
export type CameraErrorCode = 'no-device' | 'busy' | 'timeout' | 'not-installed' | 'failed' | 'not-connected' | 'no-photo' | 'raw-only'
/** The camera that takes the pictures, as the main process sees it. Webcams live in the window, so they are always 'ready' here. */
export interface CameraStatus {
  id?: string
  label?: string
  kind?: CameraDevice['kind']
  state: 'ready' | 'connecting' | 'missing' | 'off'
  code?: CameraErrorCode
  /** plain words for staff when it is not ready: what is wrong and what to do */
  message?: string
  /** it works, but something could be better (no live picture, say) */
  hint?: string
  /** this camera can send a live picture by itself (no webcam needed) */
  live: boolean
}

export interface PrinterDevice { name: string; displayName: string; isDefault: boolean; status: 'ready' | 'busy' | 'attention' | 'offline' | 'unknown'
  /** why it needs a hand, in plain words ('out of paper') */
  detail?: string }
export interface PrinterHealth {
  name?: string
  label?: string
  /** 'pdf' = no printer chosen: prints are saved as files */
  state: 'ready' | 'busy' | 'attention' | 'offline' | 'missing' | 'pdf' | 'unknown'
  message?: string
  /** copies still on their way out of the booth */
  waiting: number
}
export type PrintErrorCode = 'printer-missing' | 'printer-offline' | 'failed'
/** One print job's progress. 'done' = handed to the printer (virtual: saved as a pdf instead). */
export interface PrintJobEvent {
  jobId: string; sessionId: string; copies: number
  status: 'queued' | 'printing' | 'retrying' | 'done' | 'failed' | 'cancelled'
  attempt: number
  error?: string
  code?: PrintErrorCode
  printer?: string
  virtual?: boolean
}
export interface PrintRequest {
  /** pressed by an attendant: not limited by the self-serve print cap */
  staff?: boolean
  /** practice mode: goes through the motions, uses no paper and saves nothing */
  practice?: boolean
  /** send it even if the printer says it is offline (some drivers report that wrongly) */
  force?: boolean
}

export interface Session {
  id: string
  createdAt: number
  shots: { raw: string; keyed?: string }[]   // file paths in data dir
  sceneId?: string
  frameId?: string
  composite?: string
  /** copies printed, pdf copies included */
  printed: number
  /** of those, how many were only saved as a pdf because no printer was chosen */
  pdfs?: number
  emailed?: string
  /** staff hardware tests; excluded from stats */
  test?: boolean
  /** staff mode: running capture number for the day, e.g. 12 -> 'A012' */
  ticket?: number
  label?: string  // optional staff note, e.g. 'smith family' or group name
  /** the finished picture on its own, without the print sheet around it (what guests download) */
  photo?: string
  /** same capture on another backdrop: the session it was made from, and its number (2, 3, …) for the ticket 'A012-2' */
  variantOf?: string
  variant?: number
  /** taken off today's list (retaken); files stay until the retention period ends */
  removed?: boolean
  /** its pictures were deleted because the venue keeps them no longer; it goes on counting */
  purgedAt?: number
  /** what the guest bought, when the venue sells packages */
  sale?: Sale
  /** paid for with a ticket order (imagination station): the prepaid package that was used for this photo */
  prepaid?: TicketLink
  /** guest link, kept so a reprint or a restart uses the same one */
  shareId?: string
  guestUrl?: string
}
export interface Sale { packageId?: string; name: string; price: number; at: number }
/** The prepaid photo package a photo was paid with. Order number and ids only: the buyer's name and email stay on the ticketing server. */
export interface TicketLink { order: string; entitlementId: string; redemptionId: string; label: string; prints: number; digital: boolean; at: number }
/** Something the counter sells, e.g. '2 prints + digital' for 20. */
export interface PhotoPackage { id: string; name: string; price: number; prints: number; digital?: boolean }

export interface VenueSettings {
  venueName: string
  welcomeText: string
  idleTimeoutSec: number
  countdownSec: number
  maxPrintsPerSession: number
  adminPin: string
  cameraId?: string
  printerName?: string
  defaultLayoutId: string
  key: KeyParams
  brand: { accent: string; logoFile?: string }  // venue can co-brand; default imagine red
  /** Digital delivery (QR + gallery + email). Absent or enabled=false => booth works fully offline, no uploads. */
  share?: ShareSettings
  /** 'staff' = an attendant runs the booth from an operator console (default). 'kiosk' = guests self-serve. */
  mode?: 'staff' | 'kiosk'
  staff?: StaffSettings
  /** The exhibit whose backdrops guests see. Undefined = 'general'. */
  activeExhibitId?: string
  /** The webcam (or HDMI capture dongle) for the live picture, and for photos when no other camera takes them. Undefined = first one found. */
  webcam?: { deviceId: string; label: string }
  /** Where the live picture comes from while a tethered camera takes the photos. 'auto' = the camera itself if it can, else a webcam. */
  preview?: 'auto' | 'camera' | 'webcam' | 'none'
  /** Folder other camera software saves into (EOS Utility, NX Tether, digiCamControl…). Used by the 'photos from a folder' camera. */
  hotFolder?: string
  /** Prints left on the current roll. Counted down by the booth; reset when a new roll goes in. */
  paper?: PaperCount
  /** What the counter sells. Empty = photos are free or rung up elsewhere, and no prices are shown. */
  packages?: PhotoPackage[]
  currency?: string
  /** Saved green-screen settings for different lighting ('morning', 'evening event'). */
  keyProfiles?: KeyProfile[]
  /** Keep guests a similar size on every photo, wherever they stood. Default on. */
  autoSize?: boolean
  /** Open the guest screen by itself when a second screen is plugged in. Default on. */
  autoDisplay?: boolean
  /** The camera is mounted on its side (portrait): the live picture is turned upright. 90 = clockwise. */
  turn?: 0 | 90 | 270
  /** Show the finished photo on the guest screen for a few seconds. Default on. */
  showResult?: boolean
  /** Flip the guest screen like a mirror. Default off, so words in the artwork stay readable. */
  mirrorDisplay?: boolean
  /** imagination station: what this computer shows when the app starts. */
  suite?: SuiteSettings
  /** imagination station: the ticketing server this booth works with. Both empty = no ticketing, and the booth is exactly as before. */
  tickets?: TicketsSettings
}
/** 'home' = the imagination station home screen (photo booth and tickets). 'booth' = straight to the photo booth, as before. */
export interface SuiteSettings { startOn: 'home' | 'booth' }
export interface TicketsSettings {
  url: string          // e.g. https://tickets.example.com (https, or http://localhost while trying it out)
  deviceToken: string  // this booth's key, issued by the ticketing server. Never shown in full again, never exported.
}
export interface PaperCount { capacity: number; left: number; warnAt: number }
export const DEFAULT_PAPER: PaperCount = { capacity: 400, left: 400, warnAt: 25 }
export interface KeyProfile { id: string; name: string; key: KeyParams }
export interface StaffSettings {
  autoPrint: boolean          // print immediately after capture on the default scene (fast line mode)
  copies: number              // default copies per capture
  defaultSceneId?: string     // scene applied to every new capture until changed
  ticketPrefix: string        // e.g. 'A' -> A001, A002 (printed small on the sheet, written on the guest's ticket)
  captureKey: string          // keyboard/remote-clicker key that fires the shutter (default ' ')
  countdownSec: number        // 0 = instant (staff says 'ready'), else shows countdown on the guest-facing screen
}
export interface ShareSettings {
  enabled: boolean
  baseUrl: string      // e.g. https://photos.example.com  (the cloud/ worker)
  venueId: string
  apiKey: string       // booth key issued for the venue
  retentionDays?: number
}
export const DEFAULT_SETTINGS: VenueSettings = {
  venueName: 'your venue', welcomeText: 'step into the story', idleTimeoutSec: 60, countdownSec: 3,
  maxPrintsPerSession: 2, adminPin: '1234', defaultLayoutId: 'classic-4x6', key: DEFAULT_KEY,
  brand: { accent: '#B80021' },
  mode: 'staff',
  staff: { autoPrint: false, copies: 1, ticketPrefix: 'A', captureKey: ' ', countdownSec: 3 },
  suite: { startOn: 'home' },
  tickets: { url: '', deviceToken: '' }
}

// ─── Driver interfaces (main process) ───
export interface CameraDriver {
  readonly kind: CameraDevice['kind']
  /** ids of this driver's devices start with this ('gphoto2:') */
  readonly prefix?: string
  list(): Promise<CameraDevice[]>
  /** resolves with the device actually in use when that can differ from `id` (a camera gets a new usb port after a power cycle) */
  connect(id: string): Promise<CameraDevice | void>
  /** DSLR/simulated only: capture full-res still, return JPEG bytes. Webcams capture in renderer. */
  capture(): Promise<Buffer>
  /** live view: calls onFrame with JPEG frames until the returned function is called. capture() may pause it. */
  startLive?(onFrame: (jpeg: Buffer) => void, onError?: (e: Error) => void): Promise<() => Promise<void>>
  disconnect(): Promise<void>
}
export interface PrinterDriver {
  list(): Promise<PrinterDevice[]>
  /** Print a finished image at physical size. Resolves when spooled. `sheets` = paper used, when that is not the number of copies. */
  print(opts: { printer: string; file: string; size: PrintSize; copies: number }): Promise<{ jobId: string; sheets?: number }>
}

// ─── IPC surface exposed on window.booth by preload ───
export interface BoothAPI {
  camera: {
    list(): Promise<CameraDevice[]>
    connect(id: string): Promise<void>
    capture(): Promise<ImageData64>
    status(): Promise<CameraStatus>
    /** look for the chosen camera again right now */
    retry(): Promise<CameraStatus>
    onStatus(cb: (s: CameraStatus) => void): () => void
    /** ask the tethered camera for a live picture (frames arrive through onFrame). false = it has none. */
    startLive(): Promise<boolean>
    stopLive(): Promise<void>
    onFrame(cb: (jpeg: Uint8Array) => void): () => void
    /** a photo arrived without the booth asking for it (someone pressed the camera's own shutter; hot folder) */
    onPhoto(cb: (p: { dataUrl: ImageData64; name: string }) => void): () => void
  }
  printer: {
    list(): Promise<PrinterDevice[]>
    /** Resolves when the job is queued. What happened to it arrives through onStatus. */
    print(sessionId: string, copies: number, opts?: PrintRequest): Promise<{ jobId: string }>
    cancel(jobId: string): Promise<boolean>
    onStatus(cb: (e: PrintJobEvent) => void): () => void
    health(): Promise<PrinterHealth>
    /** sends a page with borders, colours and the date, to check paper, size and ribbon. pass a printer name to test one that is not saved yet */
    testPage(printer?: string): Promise<{ printer: string; virtual: boolean }>
  }
  session: {
    start(): Promise<Session>
    saveShot(sessionId: string, dataUrl: ImageData64): Promise<Session>
    /** the print sheet; `photo` is the finished picture without the sheet around it */
    saveComposite(sessionId: string, dataUrl: ImageData64, photo?: ImageData64): Promise<Session>
    get(id: string): Promise<Session | undefined>
    list(limit?: number): Promise<Session[]>
    update(id: string, patch: SessionPatch): Promise<Session>
    /** a new session with the same original shots, for a second backdrop */
    duplicate(id: string): Promise<Session>
    /** deletes the pictures and the record for good */
    remove(id: string): Promise<void>
  }
  library: {
    scenes(): Promise<BackgroundScene[]>
    saveScene(s: BackgroundScene, imageDataUrl?: ImageData64): Promise<void>
    deleteScene(id: string): Promise<void>
    /** All exhibits, 'general' first. Also picks up new folders dropped into <data>/exhibits/. */
    exhibits(): Promise<Exhibit[]>
    saveExhibit(e: Exhibit): Promise<void>
    /** Removes the exhibit and its backdrops ('general' cannot be removed). */
    deleteExhibit(id: string): Promise<void>
    frames(): Promise<FrameOverlay[]>
    saveFrame(f: FrameOverlay, imageDataUrl?: ImageData64): Promise<void>
    deleteFrame(id: string): Promise<void>
    layouts(): Promise<PrintLayout[]>
    saveLayout(l: PrintLayout): Promise<void>
    deleteLayout(id: string): Promise<void>
    /** store a picture used by a scene, a layout or the brand; returns the file to reference */
    saveAsset(kind: 'foreground' | 'template' | 'logo', id: string, dataUrl: ImageData64): Promise<string>
    imageUrl(file: string): Promise<ImageData64>
    /** save an exhibit (pictures + placement) as one zip. null = cancelled */
    exportExhibit(id: string): Promise<string | null>
    /** add an exhibit from such a zip, or a zip of plain pictures. null = cancelled */
    importExhibit(): Promise<Exhibit | null>
    /** removed backdrops whose pictures are still on this computer (they came with the app, or sit in the venue's own exhibit folder), so they can be offered back */
    removedBuiltIn(): Promise<RemovedPack[]>
    /** bring removed backdrops back: one pack folder, or all of them */
    restoreBuiltIn(folder?: string): Promise<void>
  }
  settings: { get(): Promise<VenueSettings>; set(s: Partial<VenueSettings>): Promise<VenueSettings> }
  stats: {
    summary(): Promise<StatsSummary>
    /** everything about one day ('2026-12-22'; default today) */
    day(day?: string): Promise<DayReport>
    /** save that day's list as a spreadsheet file. null = cancelled */
    saveDay(day?: string): Promise<string | null>
  }
  ai: { cutout(dataUrl: ImageData64): Promise<ImageData64> } // returns PNG with alpha
  share: {
    /** Is digital delivery configured? */
    enabled(): Promise<boolean>
    /** Reserve the guest link for this session BEFORE the print sheet is built, so the QR can be printed. null => sharing off. */
    reserve(sessionId: string): Promise<{ shareId: string; guestUrl: string } | null>
    /** Queue the gallery link by email. consent must be true. Never blocks; delivery is retried in the background. */
    email(shareId: string, email: string, consent: boolean, marketingOptIn: boolean): Promise<{ queued: boolean }>
    status(): Promise<{ pending: number; failed: number; total: number }>
  }
  system: {
    info(): Promise<SystemInfo>
    openFolder(which: SystemFolder): Promise<void>
    /** let the person choose a folder. null = cancelled */
    pickFolder(title?: string): Promise<string | null>
    /** "save as" for a picture. null = cancelled */
    savePicture(name: string, dataUrl: ImageData64): Promise<string | null>
    /** open the booth when the computer starts. Without an argument it only reports the current setting. */
    autoStart(on?: boolean): Promise<boolean>
  }
  /** imagination station: the ticketing server named in admin, settings. Whatever goes wrong arrives as plain words. */
  tickets: {
    /** open the ticketing window on its staff page, or bring it to the front */
    open(): Promise<void>
    /** is the address right, and does the server know this booth? `draft` tries an address or key that is typed but not saved yet */
    ping(draft?: Partial<TicketsSettings>): Promise<TicketsPing>
    /** find an order by ticket code, order number or photo pass code; a scanned link works too */
    lookup(code: string): Promise<TicketLookup>
    /** use one photo of a prepaid package. `reference` is what the booth calls the photo (its number, 'A012') */
    redeem(entitlementId: string, reference?: string): Promise<TicketRedemption>
    /** take that back */
    unredeem(redemptionId: string): Promise<TicketUnredeemed>
  }
}
export type SessionPatch = Partial<Pick<Session, 'sceneId' | 'frameId' | 'emailed' | 'test' | 'ticket' | 'label' | 'removed' | 'variant'>> & { sale?: Sale | null; prepaid?: TicketLink | null }
export type SystemFolder = 'data' | 'prints' | 'exhibits' | 'photos' | 'logs' | 'hot'
export interface SystemInfo { version: string; platform: string; screens: number; displayOpen: boolean; freeGb?: number; dataDir: string; hotFolder: string }
/** Everything so far, counted like a day. `prints`: on paper; `pdfs`: only saved as a file. */
export interface StatsSummary { sessions: number; prints: number; pdfs: number; byScene: Record<string, number>; byDay: Record<string, number> }
export interface DayReport {
  day: string
  groups: number
  prints: number
  /** saved as pdf because no printer was chosen (not counted in `prints`) */
  pdfs: number
  emailed: number
  firstAt?: number
  lastAt?: number
  byScene: { id: string; name: string; groups: number; prints: number }[]
  byHour: number[]
  sales: { name: string; count: number; amount: number }[]
  revenue: number
}
declare global { interface Window { booth: BoothAPI } }
