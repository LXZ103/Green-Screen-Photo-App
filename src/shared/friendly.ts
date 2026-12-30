// Every problem an attendant can meet, in plain words: what is wrong, then what to do about it.
// Used by the main process (so the reason survives the trip to the window) and by the screens.
import type { CameraErrorCode } from './types'

type Platform = string | undefined

/** What to tell staff when the camera that takes the photos is not working. */
export function cameraMessage(code: CameraErrorCode, o: { platform?: Platform; kind?: string; label?: string } = {}): string {
  const who = o.label ? o.label.toLowerCase() : 'the camera'
  switch (code) {
    case 'no-device':
      return o.kind === 'folder'
        ? 'the photo folder is missing. check that the drive is plugged in, or choose the folder again in admin, hardware.'
        : `${o.label ? `${who} isn’t answering` : 'no camera found'}. check that it is switched on and the usb cable is pushed in at both ends.`
    case 'busy':
      return o.platform === 'win32'
        ? 'another program is using the camera. close the camera maker’s software, then try again.'
        : 'another app is using the camera. close photos, image capture and the camera maker’s software, then try again.'
    case 'timeout':
      return 'the camera did not answer in time. switch it off and on again, then try again.'
    case 'not-installed':
      return o.platform === 'win32'
        ? 'digiCamControl isn’t installed on this laptop. it is free and lets the booth work the camera. install it, open it once, then try again.'
        : 'gphoto2 isn’t installed on this computer. it is free and lets the booth work the camera.'
    case 'not-connected':
      return 'no camera is connected yet. pick one in admin, hardware.'
    case 'no-photo':
      return 'no new photo arrived. take it with the button on the camera, and check the camera software saves into the booth’s photo folder.'
    case 'raw-only':
      return 'the camera saved a raw file. set its picture quality to jpeg (large, fine), then try again.'
    default:
      return 'the camera could not take the picture. if the lens is hunting for focus, switch it to manual focus (mf) and try again.'
  }
}

/** What to tell staff when a webcam (or hdmi dongle) does not open. `reason` is the browser's own name for the problem. */
export function webcamMessage(reason: string, o: { platform?: Platform; label?: string } = {}): string {
  const who = o.label ? `“${o.label.toLowerCase()}”` : 'the webcam'
  switch (reason) {
    case 'NotAllowedError': case 'SecurityError':
      return o.platform === 'web' ? 'the browser is blocking the camera. allow it next to the address bar, then try again.'
        : o.platform === 'darwin' ? 'this mac is blocking the webcam. open system settings, privacy & security, camera and switch it on for imagine booth.'
        : 'windows is blocking the webcam. open settings, privacy, camera and allow desktop apps to use it.'
    case 'NotReadableError': case 'TrackStartError': case 'AbortError':
      return `another program is using ${who}. close teams, zoom or the camera app and it starts by itself.`
    case 'missing': return `${who} isn’t plugged in. check its usb cable, or pick another one in the booth check.`
    case 'no-picture': return `${who} is connected but sends no picture. unplug it, wait a moment and plug it in again.`
    default: return 'no webcam found. plug one in and it starts by itself.'
  }
}

/** What to tell staff about the printer. `label` is the printer's own name. */
export function printerMessage(state: 'missing' | 'offline' | 'attention' | 'pdf', label?: string, detail?: string): string {
  const who = label ? `“${label.toLowerCase()}”` : 'the printer'
  switch (state) {
    case 'missing': return `${who} isn’t connected. check that it is switched on and the usb cable is in, then print again.`
    case 'offline': return `${who} says it is offline. check its power and cable, then print again.`
    case 'attention': return `${who} needs a hand${detail ? `: ${detail}` : ''}.`
    case 'pdf': return 'no printer is chosen, so prints are saved as pdf files.'
  }
}

/**
 * One sentence about the chosen printer, the same on the staff console and in admin. It never says "ready" when the
 * computer cannot tell: some printer drivers report no state at all, and then a test page is the only way to know.
 */
export function printerSentence(p: { state: string; label?: string; message?: string; waiting?: number }): string {
  if (p.message) return p.message
  const who = (p.label ?? 'the printer').toLowerCase()
  if (p.state === 'busy') return `${who} is printing${p.waiting ? `, ${p.waiting} waiting` : ''}.`
  if (p.state === 'unknown') return `${who} is chosen, but this computer does not say how it is doing. print a test page to be sure.`
  return `${who} is ready.`
}
/** The same in two or three words, for the hint on the printer light at the top of the staff screen. */
export function printerShort(p: { state: string; message?: string }): string {
  return p.message ?? (p.state === 'busy' ? 'printing' : p.state === 'unknown' ? 'chosen. print a test page to be sure' : 'ready')
}

/** The guest screen, the same words in the booth check and in admin. With one screen it lies over or under the staff window, so nobody is told that guests see it. */
export function guestScreenSentence(open: boolean, screens = 1): string {
  if (screens > 1) return open ? 'open. guests see themselves, the countdown and their finished photo.' : 'a second screen is connected but not in use.'
  return open ? 'open in its own window on this screen. plug in a second screen and guests can see themselves.' : 'optional. plug in a second screen and guests can see themselves.'
}

/** Removes the wrapper Electron puts around an error that crossed from the main process. */
export function cleanError(e: unknown, fallback = 'something went wrong. try again.'): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  const msg = raw.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(?:[A-Z][A-Za-z]*Error|Error):\s*/, '').trim()
  return msg || fallback
}
