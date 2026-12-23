import { EventEmitter } from 'node:events'
import type { PrintErrorCode, PrinterDevice, PrinterDriver, PrinterHealth, PrintJobEvent, PrintRequest, PrintSize, Session } from '@shared/types'
import { printerMessage } from '@shared/friendly'
import { VIRTUAL_PRINTER } from './virtual'
import { sleep } from '../util'

export type { PrintJobEvent }
export type PrintStatus = PrintJobEvent['status']

export class PrintError extends Error {
  constructor(public readonly code: PrintErrorCode, message: string) { super(message); this.name = 'PrintError' }
}

export interface PrintQueueDeps {
  /** Real printer driver (ElectronPrinter). May be undefined in headless/tests. */
  real?: PrinterDriver
  virtual: PrinterDriver
  getSettings(): Promise<{ printerName?: string; maxPrintsPerSession: number; defaultLayoutId: string }>
  getSession(id: string): Promise<Session | undefined>
  /** Atomically add `n` to Session.printed (`virtual`: they were saved as pdf, no paper was used). */
  addPrinted(id: string, n: number, virtual: boolean): Promise<Session>
  /** Sheets that left the booth for a real printer (paper counter). */
  usePaper?(sheets: number): Promise<void>
  /** Absolute path of the image to print for a session. */
  compositePath(s: Session): string | undefined
  /** Paper size for the session's layout. */
  sizeFor(s: Session): Promise<PrintSize>
  maxAttempts?: number
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
}

interface Job { jobId: string; sessionId: string; copies: number; opts: PrintRequest }

/**
 * One job at a time, in order. A printer that was chosen but is not there fails the job with a plain reason: it is never
 * quietly swapped for a pdf, because the attendant would tell the guest their picture is printing.
 */
export class PrintQueue extends EventEmitter {
  private jobs: Job[] = []
  private active?: Job
  private running = false
  private seq = 0
  private idleResolvers: (() => void)[] = []
  private reserved = new Map<string, number>() // sessionId -> copies queued/in flight, counted against the cap
  constructor(private readonly d: PrintQueueDeps) { super() }

  /** Union of real printers and the virtual PDF printer. */
  async listPrinters(): Promise<PrinterDevice[]> {
    let real: PrinterDevice[] = []
    try { real = (await this.d.real?.list()) ?? [] } catch { real = [] }
    return [...real, ...(await this.d.virtual.list())]
  }

  /** Copies queued or on their way. */
  get waiting(): number { return this.jobs.reduce((n, j) => n + j.copies, 0) + (this.active?.copies ?? 0) }

  async health(): Promise<PrinterHealth> {
    const { printerName: name } = await this.d.getSettings()
    const waiting = this.waiting
    if (!name || name === VIRTUAL_PRINTER) return { state: 'pdf', message: printerMessage('pdf'), waiting }
    let list: PrinterDevice[]
    try { list = (await this.d.real?.list()) ?? [] } catch { return { name, label: name, state: 'unknown', waiting } }
    const p = list.find(x => x.name === name)
    if (!p) return { name, label: name, state: 'missing', message: printerMessage('missing', name), waiting }
    const label = p.displayName
    if (p.status === 'offline') return { name, label, state: 'offline', message: printerMessage('offline', label), waiting }
    if (p.status === 'attention') return { name, label, state: 'attention', message: printerMessage('attention', label, p.detail), waiting }
    return { name, label, state: p.status, waiting }
  }

  /** Validates, queues, returns immediately with the jobId. Status flows via 'status' events. Guests are held to maxPrintsPerSession; staff are not. */
  async enqueue(sessionId: string, copies: number, opts: PrintRequest = {}): Promise<{ jobId: string }> {
    const n = Math.floor(copies)
    if (!(n >= 1)) throw new Error('copies must be >= 1')
    const s = await this.d.getSession(sessionId)
    if (!s) throw new Error('that photo is no longer on this computer')
    if (!this.d.compositePath(s)) throw new Error('the picture isn’t ready to print yet')
    if (!opts.staff) {
      const { maxPrintsPerSession } = await this.d.getSettings()
      const used = s.printed + (this.reserved.get(sessionId) ?? 0)
      if (used + n > maxPrintsPerSession) throw new Error(`print limit reached (${maxPrintsPerSession} for each group). ask a member of staff for more.`)
    }
    this.reserved.set(sessionId, (this.reserved.get(sessionId) ?? 0) + n)
    const jobId = `job-${Date.now().toString(36)}-${++this.seq}`
    this.jobs.push({ jobId, sessionId, copies: n, opts })
    this.emitStatus({ jobId, sessionId, status: 'queued', attempt: 0, copies: n })
    void this.pump()
    return { jobId }
  }

  /** Take a job off the queue before it starts. false = too late (or unknown). */
  cancel(jobId: string): boolean {
    const i = this.jobs.findIndex(j => j.jobId === jobId)
    if (i < 0) return false
    const [j] = this.jobs.splice(i, 1)
    this.unreserve(j)
    this.emitStatus({ jobId, sessionId: j.sessionId, status: 'cancelled', attempt: 0, copies: j.copies })
    return true
  }

  /** Print any picture file outside a session (test page). */
  async printFile(file: string, size: PrintSize, printer?: string): Promise<{ printer: string; virtual: boolean }> {
    const t = await this.pickDriver({}, printer)
    const r = await t.driver.print({ printer: t.printer, file, size, copies: 1 })
    if (!t.virtual) await this.d.usePaper?.(r.sheets ?? 1).catch(() => undefined)
    return { printer: t.label, virtual: t.virtual }
  }

  /** Resolves when all queued jobs have finished (for tests / shutdown). */
  idle(): Promise<void> { return !this.running && !this.jobs.length ? Promise.resolve() : new Promise(r => this.idleResolvers.push(r)) }

  private emitStatus(e: PrintJobEvent): void { this.emit('status', e) }
  private unreserve(j: Job): void {
    const left = (this.reserved.get(j.sessionId) ?? 0) - j.copies
    if (left > 0) this.reserved.set(j.sessionId, left); else this.reserved.delete(j.sessionId)
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      for (let j = this.jobs.shift(); j; j = this.jobs.shift()) {
        this.active = j
        try { await this.run(j) } finally { this.active = undefined; this.unreserve(j) }
      }
    } finally {
      this.running = false
      this.idleResolvers.splice(0).forEach(r => r())
    }
  }

  private async pickDriver(opts: PrintRequest, printer?: string): Promise<{ driver: PrinterDriver; printer: string; label: string; virtual: boolean }> {
    const name = printer ?? (await this.d.getSettings()).printerName
    if (!name || name === VIRTUAL_PRINTER) return { driver: this.d.virtual, printer: VIRTUAL_PRINTER, label: 'pdf', virtual: true }
    const p = (await this.d.real?.list() ?? []).find(x => x.name === name)
    if (!p || !this.d.real) throw new PrintError('printer-missing', printerMessage('missing', name))
    if (p.status === 'offline' && !opts.force) throw new PrintError('printer-offline', printerMessage('offline', p.displayName))
    return { driver: this.d.real, printer: name, label: p.displayName, virtual: false }
  }

  private async run(job: Job): Promise<void> {
    const { jobId, sessionId, copies, opts } = job
    const base = { jobId, sessionId, copies }
    if (opts.practice) {
      this.emitStatus({ ...base, status: 'printing', attempt: 1, virtual: true })
      await (this.d.sleep ?? sleep)(900)
      this.emitStatus({ ...base, status: 'done', attempt: 1, virtual: true })
      return
    }
    const max = this.d.maxAttempts ?? 3
    const wait = this.d.sleep ?? sleep
    let lastErr = '', code: PrintErrorCode = 'failed', attempt = 1
    for (; attempt <= max; attempt++) {
      this.emitStatus({ ...base, status: attempt === 1 ? 'printing' : 'retrying', attempt, ...(lastErr ? { error: lastErr } : {}) })
      try {
        const s = await this.d.getSession(sessionId)
        const file = s && this.d.compositePath(s)
        if (!s || !file) throw new Error('the picture file is missing')
        const size = await this.d.sizeFor(s)
        const t = await this.pickDriver(opts)
        const r = await t.driver.print({ printer: t.printer, file, size, copies })
        await this.d.addPrinted(sessionId, copies, t.virtual)
        if (!t.virtual) await this.d.usePaper?.(r.sheets ?? copies).catch(() => undefined)
        this.emitStatus({ ...base, status: 'done', attempt, printer: t.label, virtual: t.virtual })
        return
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e)
        code = e instanceof PrintError ? e.code : 'failed'
        if (code !== 'failed') break // someone has to plug it in: say so now instead of trying again in silence
        if (attempt < max) await wait((this.d.retryDelayMs ?? 2000) * attempt)
      }
    }
    this.emitStatus({ ...base, status: 'failed', attempt: Math.min(attempt, max), error: lastErr, code })
  }
}
