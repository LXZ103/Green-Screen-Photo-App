import { useEffect, useRef } from 'react'
import { qrMatrix } from '@core/index'

/** a QR code on a white tile, sharp at any size */
export function QrTile({ text, className = 'share-qr', px = 720 }: { text: string; className?: string; px?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current; if (!c) return
    let m: boolean[][]
    try { m = qrMatrix(text) } catch { return }
    const quiet = 4, n = m.length + quiet * 2, scale = Math.max(4, Math.floor(px / n))
    c.width = c.height = n * scale
    const x = c.getContext('2d')!
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height)
    x.fillStyle = '#181818'
    m.forEach((row, y) => row.forEach((d, i) => { if (d) x.fillRect((i + quiet) * scale, (y + quiet) * scale, scale, scale) }))
  }, [text, px])
  return <canvas ref={ref} className={className} role="img" aria-label="qr code that opens the photo on a phone" />
}
