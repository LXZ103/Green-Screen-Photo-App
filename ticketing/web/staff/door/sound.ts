// What the door sounds and feels like: three short signals made on the spot (no audio files),
// and a matching buzz for a phone held in the hand. They are meant to be told apart without looking.

/** let in · a person must decide · do not let in */
export type Signal = 'ok' | 'ask' | 'no'

interface Note { at: number; lasts: number; hz: number; wave: OscillatorType; loud: number }
const NOTES: Record<Signal, Note[]> = {
  // two bright notes going up
  ok: [{ at: 0, lasts: .09, hz: 880, wave: 'sine', loud: .5 }, { at: .1, lasts: .18, hz: 1318.5, wave: 'sine', loud: .5 }],
  // the same middle note three times, like a knock
  ask: [0, .17, .34].map(at => ({ at, lasts: .1, hz: 587.3, wave: 'triangle' as const, loud: .6 })),
  // one long low buzz
  no: [{ at: 0, lasts: .55, hz: 150, wave: 'sawtooth', loud: .34 }, { at: 0, lasts: .55, hz: 157, wave: 'square', loud: .2 }],
}
const BUZZ: Record<Signal, number[]> = { ok: [70], ask: [90, 80, 90, 80, 90], no: [450] }

let audio: AudioContext | null = null
function context(): AudioContext | null {
  if (audio) return audio
  const Maker = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Maker) return null
  try { audio = new Maker() } catch { audio = null }
  return audio
}

/** browsers keep a page silent until somebody touches it: call this from a tap or a key press */
export function wakeSound(): void {
  const a = context()
  if (a && a.state === 'suspended') void a.resume().catch(() => {})
}

function play(signal: Signal): void {
  const a = context()
  if (!a) return
  if (a.state === 'suspended') void a.resume().catch(() => {})
  const start = a.currentTime + .02
  for (const n of NOTES[signal]) {
    const from = start + n.at, to = from + n.lasts
    const osc = a.createOscillator(), gain = a.createGain()
    osc.type = n.wave
    osc.frequency.setValueAtTime(n.hz, from)
    // a quick fade in and out, so a note does not click
    gain.gain.setValueAtTime(0, from)
    gain.gain.linearRampToValueAtTime(n.loud, from + .008)
    gain.gain.setValueAtTime(n.loud, to - .03)
    gain.gain.linearRampToValueAtTime(0, to)
    osc.connect(gain)
    gain.connect(a.destination)
    osc.start(from)
    osc.stop(to + .02)
  }
}

/** the sound (unless muted) and the buzz for an answer */
export function signal(kind: Signal, muted: boolean): void {
  if (!muted) { try { play(kind) } catch { /* no sound on this device: the screen still says it */ } }
  try { navigator.vibrate?.(BUZZ[kind]) } catch { /* no buzz on this device */ }
}
