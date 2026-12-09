// ─── Shared contracts. Every module codes against THIS file. Change only with the integrator. ───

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
}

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
}

export interface CameraDevice { id: string; label: string; kind: 'webcam' | 'dslr' | 'simulated' }
export interface PrinterDevice { name: string; displayName: string; isDefault: boolean; status: 'ready' | 'busy' | 'offline' | 'unknown' }

export interface Session {
  id: string
  createdAt: number
  shots: { raw: string; keyed?: string }[]   // file paths in data dir
  sceneId?: string
  frameId?: string
  composite?: string
  printed: number
  emailed?: string
  /** staff hardware tests; excluded from stats */
  test?: boolean
  /** staff mode: running capture number for the day, e.g. 12 -> 'A012' */
  ticket?: number
  label?: string  // optional staff note, e.g. 'smith family' or group name
}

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
}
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
  staff: { autoPrint: false, copies: 1, ticketPrefix: 'A', captureKey: ' ', countdownSec: 3 }
}

// ─── Driver interfaces (main process) ───
export interface CameraDriver {
  readonly kind: CameraDevice['kind']
  list(): Promise<CameraDevice[]>
  connect(id: string): Promise<void>
  /** DSLR/simulated only: capture full-res still, return JPEG bytes. Webcams capture in renderer. */
  capture(): Promise<Buffer>
  /** optional low-res live frame for preview */
  liveFrame?(): Promise<Buffer>
  disconnect(): Promise<void>
}
export interface PrinterDriver {
  list(): Promise<PrinterDevice[]>
  /** Print a finished image at physical size. Resolves when spooled. */
  print(opts: { printer: string; file: string; size: PrintSize; copies: number }): Promise<{ jobId: string }>
}

// ─── IPC surface exposed on window.booth by preload ───
export interface BoothAPI {
  camera: {
    list(): Promise<CameraDevice[]>
    connect(id: string): Promise<void>
    capture(): Promise<ImageData64>
  }
  printer: {
    list(): Promise<PrinterDevice[]>
    print(sessionId: string, copies: number): Promise<{ jobId: string }>
  }
  session: {
    start(): Promise<Session>
    saveShot(sessionId: string, dataUrl: ImageData64): Promise<Session>
    saveComposite(sessionId: string, dataUrl: ImageData64): Promise<Session>
    get(id: string): Promise<Session | undefined>
    list(limit?: number): Promise<Session[]>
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
    layouts(): Promise<PrintLayout[]>
    saveLayout(l: PrintLayout): Promise<void>
    imageUrl(file: string): Promise<ImageData64>
  }
  settings: { get(): Promise<VenueSettings>; set(s: Partial<VenueSettings>): Promise<VenueSettings> }
  stats: { summary(): Promise<{ sessions: number; prints: number; byScene: Record<string, number>; byDay: Record<string, number> }> }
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
}
declare global { interface Window { booth: BoothAPI } }
