// Windows: how a printer is doing, asked from Windows itself.
// Electron 36 and later no longer pass PRINTER_INFO_2.Status (or which printer is the default) along with the printer list. Windows keeps the
// same bits in Win32_Printer.PrinterState and says the same thing in other words in the fields next to it. All of them are read, because
// photo-printer drivers fill some and not others: a printer that is switched off or unplugged usually shows as WorkOffline and nothing else.
// Nothing is installed for this: it is one question to the PowerShell that ships with Windows, asked in the background, with no window.
import { execFile } from 'node:child_process'
import { join } from 'node:path'

export interface WinPrinterState { status: number; isDefault: boolean }
export type WinPrinterStates = Map<string, WinPrinterState>

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
// DetectedErrorState and ExtendedPrinterStatus -> the PRINTER_INFO_2 bit that says the same (low paper and low ink are left out: no reason to stop)
const DETECTED: Record<number, number> = { 4: 0x10, 6: 0x40000, 7: 0x400000, 8: 0x8, 9: 0x80, 10: 0x100000, 11: 0x800 }
const EXTENDED: Record<number, number> = { 7: 0x80, 8: 0x1, 11: 0x1000 }

/** One Win32_Printer row as PRINTER_INFO_2 status bits, which is what readStatus takes. */
export function winStatusBits(row: Record<string, unknown>): number {
  let bits = num(row.PrinterState) >>> 0
  if (row.WorkOffline === true || num(row.PrinterStatus) === 7) bits |= 0x80
  bits |= (DETECTED[num(row.DetectedErrorState)] ?? 0) | (EXTENDED[num(row.ExtendedPrinterStatus)] ?? 0)
  // nothing else was said: printing (4) and warming up (5) still mean busy
  if (!bits && (num(row.PrinterStatus) === 4 || num(row.PrinterStatus) === 5)) bits = 0x400
  return bits
}

/** What PowerShell printed (one object for one printer, a list for more, nothing for none), by printer name. Undefined when it is not that. */
export function parseWinPrinters(text: string): WinPrinterStates | undefined {
  const t = text.trim()
  if (!t) return new Map()
  const from = t.search(/[[{]/)
  if (from < 0) return undefined
  let rows: unknown
  try { rows = JSON.parse(t.slice(from)) } catch { return undefined }
  const out: WinPrinterStates = new Map()
  for (const r of Array.isArray(rows) ? rows : [rows]) {
    if (!r || typeof r !== 'object') continue
    const row = r as Record<string, unknown>
    if (typeof row.Name === 'string' && row.Name) out.set(row.Name, { status: winStatusBits(row), isDefault: row.Default === true })
  }
  return out
}

const QUESTION = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance -ClassName Win32_Printer | ' +
  'Select-Object Name, PrinterState, PrinterStatus, ExtendedPrinterStatus, DetectedErrorState, WorkOffline, Default | ConvertTo-Json -Compress'

/** Asks Windows once. Rejects when PowerShell is not allowed on this computer, fails, or takes longer than eight seconds. */
export function askWindows(): Promise<string> {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve, reject) => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', QUESTION],
      { windowsHide: true, timeout: 8000, maxBuffer: 4 << 20, encoding: 'utf8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

export interface WinPrinterWatch { get(): Promise<WinPrinterStates | undefined> }

/**
 * Keeps the last answer and asks again once it is older than `freshMs`: one question at a time, and never more often than that.
 * A caller waits at most `waitMs` for the new answer and then gets the last one. An answer older than `staleMs` is dropped, so a printer
 * is never called ready on old news when Windows stops answering: with no answer, the app says it does not know.
 */
export function watchWinPrinters(ask: () => Promise<string> = askWindows, o: { freshMs?: number; waitMs?: number; staleMs?: number; now?: () => number } = {}): WinPrinterWatch {
  const freshMs = o.freshMs ?? 10_000, waitMs = o.waitMs ?? 2500, staleMs = o.staleMs ?? 60_000, now = o.now ?? Date.now
  let last: WinPrinterStates | undefined, at = -Infinity, asked = -Infinity, flight: Promise<void> | undefined
  const refresh = (): Promise<void> => {
    if (!flight) {
      asked = now()
      flight = Promise.resolve().then(ask).then(parseWinPrinters)
        .then(s => { if (s) { last = s; at = now() } }, () => undefined) // no answer: the last one stands until it is too old
        .finally(() => { flight = undefined })
    }
    return flight
  }
  return {
    async get() {
      if (now() - at >= freshMs && (flight || now() - asked >= freshMs)) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([refresh(), new Promise<void>(r => { timer = setTimeout(r, waitMs) })])
        clearTimeout(timer)
      }
      return now() - at < staleMs ? last : undefined
    }
  }
}

/** Electron's printer list with the state Windows gave for each name. A printer Windows said nothing about is left as it is. */
export function withWinState<T extends { name: string; status?: number; isDefault?: boolean }>(list: T[], states: WinPrinterStates | undefined): T[] {
  if (!states) return list
  return list.map(p => { const s = states.get(p.name); return s ? { ...p, status: p.status ?? s.status, isDefault: p.isDefault ?? s.isDefault } : p })
}
