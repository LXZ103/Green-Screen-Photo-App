// Guest flow state machine. Pure + unit-testable. Image bytes live outside the reducer (KioskApp) so a reset can wipe them.

export type Screen = 'idle' | 'welcome' | 'pose' | 'review' | 'scenes' | 'preview' | 'printing' | 'share' | 'thanks'

export interface FlowState {
  screen: Screen
  /** number of shots needed for the active layout (photosPerSheet) */
  shotsNeeded: number
  /** number of shots captured so far */
  shots: number
  /** which captured shot is being reviewed */
  reviewIndex: number
  sceneId?: string
  frameId?: string
  copies: number
  maxCopies: number
  printError?: string
  /** digital delivery (QR + email) is configured: show the share screen after a successful print */
  shareEnabled: boolean
  /** bumps every reset so async work can detect it belongs to a dead session */
  epoch: number
}

export type FlowAction =
  | { type: 'configure'; shotsNeeded?: number; maxCopies?: number; shareEnabled?: boolean }
  | { type: 'touch' }
  | { type: 'consent' }
  | { type: 'captured' }
  | { type: 'retake' }
  | { type: 'continue' }
  | { type: 'pickScene'; id: string }
  | { type: 'pickFrame'; id?: string }
  | { type: 'toPreview' }
  | { type: 'back' }
  | { type: 'setCopies'; copies: number }
  | { type: 'print' }
  | { type: 'printOk' }
  | { type: 'printFail'; error: string }
  | { type: 'done' }
  | { type: 'skip' }
  | { type: 'reset' }
  | { type: 'timeout' }

export const initialFlow = (shotsNeeded = 1, maxCopies = 2): FlowState => ({
  screen: 'idle', shotsNeeded: clamp(shotsNeeded, 1, 4), shots: 0, reviewIndex: 0,
  copies: 1, maxCopies: Math.max(1, maxCopies), shareEnabled: false, epoch: 0
})

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

const fresh = (s: FlowState): FlowState => ({
  ...initialFlow(s.shotsNeeded, s.maxCopies), shareEnabled: s.shareEnabled, epoch: s.epoch + 1
})

export function flowReducer(s: FlowState, a: FlowAction): FlowState {
  switch (a.type) {
    case 'configure': {
      const shotsNeeded = clamp(a.shotsNeeded ?? s.shotsNeeded, 1, 4)
      const maxCopies = Math.max(1, a.maxCopies ?? s.maxCopies)
      return { ...s, shotsNeeded, maxCopies, shareEnabled: a.shareEnabled ?? s.shareEnabled, copies: clamp(s.copies, 1, maxCopies) }
    }
    case 'touch':
      return s.screen === 'idle' ? { ...s, screen: 'welcome' } : s
    case 'consent':
      return s.screen === 'welcome' ? { ...s, screen: 'pose' } : s
    case 'captured': {
      if (s.screen !== 'pose') return s
      const shots = Math.min(s.shots + 1, s.shotsNeeded)
      return { ...s, shots, reviewIndex: shots - 1, screen: 'review' }
    }
    case 'retake': {
      if (s.screen !== 'review') return s
      // drop the shot being reviewed (always the latest) and go shoot it again
      return { ...s, shots: Math.max(0, s.shots - 1), screen: 'pose', reviewIndex: Math.max(0, s.shots - 2) }
    }
    case 'continue': {
      if (s.screen !== 'review') return s
      return s.shots < s.shotsNeeded ? { ...s, screen: 'pose' } : { ...s, screen: 'scenes' }
    }
    case 'pickScene':
      return s.screen === 'scenes' ? { ...s, sceneId: a.id } : s
    case 'pickFrame':
      return s.screen === 'scenes' ? { ...s, frameId: a.id } : s
    case 'toPreview':
      return s.screen === 'scenes' && s.sceneId ? { ...s, screen: 'preview' } : s
    case 'back': {
      switch (s.screen) {
        case 'welcome': return { ...s, screen: 'idle' }
        case 'pose': return s.shots > 0 ? { ...s, screen: 'review' } : { ...s, screen: 'welcome' }
        case 'scenes': return { ...s, screen: 'review', reviewIndex: s.shots - 1 }
        case 'preview': return { ...s, screen: 'scenes' }
        // a failed print can go back to the preview (session kept); mid-print there is no way back
        case 'printing': return s.printError ? { ...s, screen: 'preview', printError: undefined } : s
        default: return s
      }
    }
    case 'setCopies':
      return s.screen === 'preview' ? { ...s, copies: clamp(a.copies, 1, s.maxCopies) } : s
    case 'print':
      return s.screen === 'preview' || (s.screen === 'printing' && s.printError)
        ? { ...s, screen: 'printing', printError: undefined } : s
    case 'printOk':
      return s.screen === 'printing' ? { ...s, screen: s.shareEnabled ? 'share' : 'thanks' } : s
    case 'done':
    case 'skip':
      return s.screen === 'share' ? { ...s, screen: 'thanks' } : s
    case 'printFail':
      // never lose the session: stay on printing screen with an error, retry or go back to preview
      return s.screen === 'printing' ? { ...s, printError: a.error } : s
    case 'timeout':
      // never time out mid-print (unless it failed and is waiting on a guest/staff)
      if (s.screen === 'idle') return s
      if (s.screen === 'printing' && !s.printError) return s
      return fresh(s)
    case 'reset':
      return fresh(s)
    default:
      return s
  }
}

/** where a print really is: 'sending' until the print queue has it, then exactly what the queue reports */
export type PrintStage = 'sending' | 'queued' | 'printing' | 'retrying'

/** what the guest reads at each real step, and how far along the three steps (sent, printing, in the tray) that is */
export function printProgress(stage: PrintStage, copies: number): { step: 1 | 2; title: string; text: string } {
  const what = copies > 1 ? `${copies} copies` : 'your photo'
  switch (stage) {
    case 'sending': return { step: 1, title: `sending ${what} to the printer`, text: 'one moment' }
    case 'queued': return { step: 1, title: `${what} ${copies > 1 ? 'are' : 'is'} next in line`, text: 'the printer is finishing the one before yours' }
    case 'retrying': return { step: 2, title: `printing ${what}`, text: 'the printer needed a second try. still on it' }
    default: return { step: 2, title: `printing ${what}`, text: 'hang tight, it will be in the tray in a moment' }
  }
}

/**
 * What a guest is told about the photo before the first one is taken: only what is true with the settings of this booth. `retentionDays`: how long the
 * booth keeps its pictures (0 = until staff delete them). The camera maker's software (folder, digicam) has a folder of its own that the booth never
 * empties, so no end is promised there. `online`: photos go to the photo server, which deletes them after `share.retentionDays`.
 */
export function photoPromise(s: { retentionDays?: number; cameraId?: string; share?: { retentionDays?: number } }, online: boolean): string {
  const days = (n: number) => (n === 1 ? '1 day' : `${n} days`)
  const kept = s.retentionDays ?? 30, ends = kept > 0 && !/^(folder|digicam):/.test(s.cameraId ?? '')
  const use = online
    ? `your photo goes to a private link, so you can open it on your phone. it stays online for ${days(s.share?.retentionDays ?? 30)}, and you can delete it there any time.`
    : 'your photo is only used to make your print. it does not go online.'
  return `${use} ${ends ? `our team can see it on this computer for ${days(kept)}, then it is deleted.` : 'our team keeps a copy on this computer.'}`
}
/** after a guest asked for the link by email: it goes out in the background, and the address is only kept when they also asked for news */
export const emailNote = (news: boolean): string =>
  `your link is on its way. ${news ? 'we keep your address only for the news you asked for.' : 'we forget your address as soon as it is sent.'}`
