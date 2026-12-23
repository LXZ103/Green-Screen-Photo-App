// Lighting setups: green-screen values kept under a name ("daylight", "evening event").
// Admin saves them on the green screen page; staff switch between them in the booth check.
import type { KeyParams, KeyProfile } from './types'

/** The green-screen values in one fixed order, without an empty "part of the picture". Two setups that mean the same come out identical. */
export function orderKey(k: KeyParams): KeyParams {
  const st = k.stage
  return {
    keyColor: [k.keyColor[0], k.keyColor[1], k.keyColor[2]], similarity: k.similarity, smoothness: k.smoothness, spill: k.spill, edgeShrink: k.edgeShrink, mode: k.mode,
    ...(st && (st.left || st.right || st.top || st.bottom) ? { stage: { left: st.left, right: st.right, top: st.top, bottom: st.bottom } } : {})
  }
}
export const sameKey = (a?: KeyParams, b?: KeyParams): boolean => !!a && !!b && JSON.stringify(orderKey(a)) === JSON.stringify(orderKey(b))

/** The saved lighting setup the booth is using right now, or '' when its values match none of them. */
export const lightingInUse = (key: KeyParams | undefined, setups: KeyProfile[] | undefined): string => setups?.find(p => sameKey(p.key, key))?.id ?? ''

/**
 * What to save so that a lighting setup replaces the values in use. `stage` is always sent, also when the setup has none:
 * the booth merges `key` field by field (src/main/store/settings.ts), so without it a fixed part of the picture from the
 * setup before would stay behind and the new setup would cut the photo to the old one's edges.
 */
export function lightingPatch(setup: KeyProfile): { key: KeyParams } {
  const k = orderKey(setup.key)
  return { key: { ...k, stage: k.stage } }
}
