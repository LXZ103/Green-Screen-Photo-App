import { describe, it, expect } from 'vitest'
import { cameraMessage, cleanError, guestScreenSentence, printerMessage, printerSentence, printerShort, webcamMessage } from '../../src/shared/friendly'
import type { CameraErrorCode } from '../../src/shared/types'

describe('what staff are told when something is wrong', () => {
  const codes: CameraErrorCode[] = ['no-device', 'busy', 'timeout', 'not-installed', 'failed', 'not-connected', 'no-photo', 'raw-only']

  it('every camera problem says what is wrong and what to do, in plain lowercase words', () => {
    for (const code of codes) for (const platform of ['win32', 'darwin', 'linux']) {
      const m = cameraMessage(code, { platform })
      expect(m.length).toBeGreaterThan(30)
      expect(m.endsWith('.')).toBe(true)
      expect(m).not.toMatch(/error|exception|undefined|null|ENOENT|usb device|ptp/i)
      expect(m.replace('digiCamControl', '')).toBe(m.replace('digiCamControl', '').toLowerCase())
    }
  })
  it('names the right thing for the computer it runs on', () => {
    expect(cameraMessage('not-installed', { platform: 'win32' })).toMatch(/digiCamControl/)
    expect(cameraMessage('not-installed', { platform: 'darwin' })).toMatch(/gphoto2/)
    expect(cameraMessage('busy', { platform: 'darwin' })).toMatch(/image capture/)
    expect(cameraMessage('busy', { platform: 'win32' })).not.toMatch(/image capture/)
  })
  it('names the camera when it knows which one, and the folder when photos come from a folder', () => {
    expect(cameraMessage('no-device', { label: 'Canon EOS R50' })).toMatch(/^canon eos r50 isn’t answering/)
    expect(cameraMessage('no-device')).toMatch(/^no camera found/)
    expect(cameraMessage('no-device', { kind: 'folder' })).toMatch(/photo folder is missing/)
    expect(cameraMessage('raw-only')).toMatch(/jpeg/)
    expect(cameraMessage('no-photo')).toMatch(/button on the camera/)
  })

  it('the guest screen: guests only see themselves on a second screen, so with one screen nobody says they do', () => {
    expect(guestScreenSentence(true, 2)).toBe('open. guests see themselves, the countdown and their finished photo.')
    expect(guestScreenSentence(false, 2)).toBe('a second screen is connected but not in use.')
    expect(guestScreenSentence(true, 1)).toMatch(/^open in its own window on this screen\. plug in a second screen/)
    expect(guestScreenSentence(false, 1)).toMatch(/^optional\. plug in a second screen/)
    for (const open of [true, false]) expect(guestScreenSentence(open)).toBe(guestScreenSentence(open, 1))
  })
  it('a webcam that will not open: who is blocking it and where to allow it', () => {
    expect(webcamMessage('NotAllowedError', { platform: 'darwin' })).toMatch(/system settings, privacy & security, camera/)
    expect(webcamMessage('NotAllowedError', { platform: 'win32' })).toMatch(/settings, privacy, camera/)
    expect(webcamMessage('NotAllowedError', { platform: 'web' })).toMatch(/address bar/)
    expect(webcamMessage('NotReadableError', { label: 'Logitech BRIO' })).toMatch(/another program is using “logitech brio”/)
    expect(webcamMessage('missing', { label: 'Cam Link 4K' })).toMatch(/“cam link 4k” isn’t plugged in/)
    expect(webcamMessage('no-picture')).toMatch(/sends no picture/)
    expect(webcamMessage('SomethingNew')).toMatch(/no webcam found/)
  })

  it('the printer, by its own name', () => {
    expect(printerMessage('missing', 'DNP DS620')).toMatch(/^“dnp ds620” isn’t connected/)
    expect(printerMessage('offline')).toMatch(/^the printer says it is offline/)
    expect(printerMessage('attention', 'DNP DS620', 'paper jam')).toBe('“dnp ds620” needs a hand: paper jam.')
    expect(printerMessage('attention')).toBe('the printer needs a hand.')
    expect(printerMessage('pdf')).toMatch(/saved as pdf files/)
  })

  it('the printer is only called ready when the computer says so', () => {
    expect(printerSentence({ state: 'ready', label: 'DNP DS620', waiting: 0 })).toBe('dnp ds620 is ready.')
    expect(printerSentence({ state: 'busy', label: 'DNP DS620', waiting: 2 })).toBe('dnp ds620 is printing, 2 waiting.')
    expect(printerSentence({ state: 'busy', waiting: 0 })).toBe('the printer is printing.')
    // some drivers report no state at all: say so, and say what to do, instead of promising it will print
    const unknown = printerSentence({ state: 'unknown', label: 'DNP DS620', waiting: 0 })
    expect(unknown).not.toMatch(/ready/); expect(unknown).toMatch(/dnp ds620 is chosen/); expect(unknown).toMatch(/test page/)
    expect(printerShort({ state: 'unknown' })).not.toMatch(/ready/)
    expect(printerShort({ state: 'ready' })).toBe('ready'); expect(printerShort({ state: 'busy' })).toBe('printing')
    // when the booth already has a message (offline, missing, no printer chosen), that is what is said
    const pdf = printerMessage('pdf')
    expect(printerSentence({ state: 'pdf', message: pdf, waiting: 0 })).toBe(pdf); expect(printerShort({ state: 'pdf', message: pdf })).toBe(pdf)
  })

  it('takes the wrapping off an error that came from the other half of the app', () => {
    expect(cleanError(new Error("Error invoking remote method 'camera:capture': Error: no camera found. check that it is switched on."))).toBe('no camera found. check that it is switched on.')
    expect(cleanError(new Error("Error invoking remote method 'printer:print': TypeError: the printer isn’t connected."))).toBe('the printer isn’t connected.')
    expect(cleanError('the roll is empty.')).toBe('the roll is empty.')
    expect(cleanError(new Error(''))).toBe('something went wrong. try again.')
    expect(cleanError(undefined, 'the photo could not be saved.')).toBe('the photo could not be saved.')
    expect(cleanError({ code: 5 })).toBe('something went wrong. try again.')
  })
})
