import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { PrinterDevice, PrinterDriver, PrintSize } from '@shared/types'
import { jpegToPdf, prepareForPrint } from './image'
import { PRINT_INCHES } from './sizes'

export const VIRTUAL_PRINTER = 'virtual-pdf'

/** Writes PNG + PDF (exact paper size) into <printsDir>. Used when no real printer is selected and in tests. */
export class VirtualPdfPrinter implements PrinterDriver {
  constructor(private readonly printsDir: string) {}
  async list(): Promise<PrinterDevice[]> {
    return [{ name: VIRTUAL_PRINTER, displayName: 'Virtual PDF printer (saves to prints folder)', isDefault: false, status: 'ready' }]
  }
  async print(opts: { printer: string; file: string; size: PrintSize; copies: number }): Promise<{ jobId: string }> {
    const jobId = `vpdf-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`
    await mkdir(this.printsDir, { recursive: true })
    const img = await prepareForPrint(opts.file, opts.size)
    const inch = PRINT_INCHES[opts.size]
    const pdf = jpegToPdf(img.jpeg, img.width, img.height, inch.w, inch.h)
    await writeFile(join(this.printsDir, `${jobId}.png`), img.png)
    await writeFile(join(this.printsDir, `${jobId}.pdf`), pdf)
    if (opts.copies > 1) await writeFile(join(this.printsDir, `${jobId}.copies.txt`), `copies=${opts.copies}\n`)
    return { jobId }
  }
  /** These files are photos of guests, so they go after as many days as the photos do (0 = never). Only files this printer wrote. Returns how many were deleted. */
  async purgeOlderThan(days: number, now = Date.now()): Promise<number> {
    if (!(days > 0)) return 0
    const names = await readdir(this.printsDir).catch(() => [] as string[])
    const old = names.filter(n => { const at = /^vpdf-([0-9a-z]+)-[0-9a-f]{4}\.(png|pdf|copies\.txt)$/.exec(n)?.[1]; return !!at && parseInt(at, 36) < now - days * 86_400_000 })
    for (const n of old) await rm(join(this.printsDir, n), { force: true })
    return old.length
  }
}
