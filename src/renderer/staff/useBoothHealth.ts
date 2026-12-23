// Printer, paper and computer, checked in the background so the console can say what needs a hand before a guest notices.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PaperCount, PrinterHealth, SystemInfo } from '../../shared/types'

export interface BoothHealth { printer?: PrinterHealth; paper?: PaperCount; info?: SystemInfo; uploads?: { pending: number; failed: number }; refresh(): void }

export function useBoothHealth(on: boolean): BoothHealth {
  const [s, set] = useState<Omit<BoothHealth, 'refresh'>>({})
  const look = useRef<(all?: boolean) => void>(() => {})
  useEffect(() => {
    if (!on) return
    let dead = false, busy = false, again = 0
    const b = window.booth
    look.current = async (all = false) => {
      if (busy) return
      busy = true
      const [printer, settings, info, uploads] = await Promise.all([
        b.printer.health().catch(() => undefined), b.settings.get().catch(() => undefined),
        all ? b.system.info().catch(() => undefined) : undefined, all ? b.share.status().catch(() => undefined) : undefined
      ])
      busy = false
      if (!dead) set(p => ({ printer, paper: settings ? settings.paper : p.paper, info: info ?? p.info, uploads: uploads ?? p.uploads }))
    }
    look.current(true)
    let n = 0
    const t = window.setInterval(() => look.current(++n % 4 === 0), 5000)
    // a job just moved: the paper count and the printer's state may have changed
    const off = b.printer.onStatus(e => { if (e.status === 'done' || e.status === 'failed') { window.clearTimeout(again); again = window.setTimeout(() => look.current(), 400) } })
    return () => { dead = true; window.clearInterval(t); window.clearTimeout(again); off() }
  }, [on])
  const refresh = useCallback(() => look.current(true), [])
  return { ...s, refresh }
}
