import { useEffect, useRef } from 'react'
import { composeShot } from './assets'
import { pixelsToCanvas } from './imaging'
import type { BackgroundScene } from '../../shared/types'

/** Draws one composited shot (keyed subject on a scene). Recomposes instantly when scene/frame change. */
export default function SceneCanvas({ keyed, scene, frameFile, shape, autoSize, className }: {
  keyed?: ImageData; scene?: BackgroundScene; frameFile?: string; /** width and height of the photo on the print */ shape?: [number, number]; autoSize?: boolean; className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [sw, sh] = shape ?? (scene?.orientation === 'landscape' ? [3, 2] : [2, 3]), k = 810 / Math.max(sw, sh)
  const land = sw > sh, w = Math.round(sw * k), h = Math.round(sh * k)
  const seq = useRef(0)
  useEffect(() => {
    if (!keyed || !scene || !ref.current) return
    const mine = ++seq.current
    composeShot({ keyed, scene, frameFile, outW: w, outH: h, autoSize })
      .then(img => { if (mine === seq.current && ref.current) pixelsToCanvas(img, ref.current) })
      .catch(() => { /* leave previous frame */ })
  }, [keyed, scene, frameFile, w, h, autoSize])
  return <canvas ref={ref} width={w} height={h} className={`${className ?? ''}${land ? ' wide' : ''}`} />
}
