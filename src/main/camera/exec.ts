import { spawn, type ChildProcess } from 'node:child_process'
import type { CameraErrorCode } from '@shared/types'

export interface RunResult { code: number | null; stdout: Buffer; stderr: string; timedOut: boolean }

/** Spawn a command, collecting stdout as a Buffer (binary-safe, needed for `gphoto2 --stdout`). Never rejects on non-zero exit; rejects on spawn failure (ENOENT). */
export function runCommand(cmd: string, args: string[], opts: { timeoutMs?: number } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true })
    const out: Buffer[] = []
    let err = ''
    let timedOut = false
    let settled = false
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, opts.timeoutMs) : undefined
    child.stdout?.on('data', (d: Buffer) => out.push(d))
    child.stderr?.on('data', (d: Buffer) => { err += d.toString() })
    child.on('error', e => { if (settled) return; settled = true; if (timer) clearTimeout(timer); reject(e) })
    child.on('close', code => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve({ code, stdout: Buffer.concat(out), stderr: err, timedOut })
    })
  })
}

export type Runner = typeof runCommand

/** A long-running command whose stdout is a stream of JPEG frames. */
export interface JpegStream { stop(): Promise<void>; readonly done: Promise<{ stderr: string }> }
export type Streamer = (cmd: string, args: string[], onFrame: (jpeg: Buffer) => void) => JpegStream

/** Ask politely, then insist: a camera killed mid-transfer can refuse the next command until it is power-cycled. */
export function streamCommand(cmd: string, args: string[], onFrame: (jpeg: Buffer) => void): JpegStream {
  const child: ChildProcess = spawn(cmd, args, { windowsHide: true })
  const split = new JpegSplitter(onFrame)
  let err = ''
  child.stdout?.on('data', (d: Buffer) => split.push(d))
  child.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000) })
  const done = new Promise<{ stderr: string }>(resolve => {
    child.on('error', e => resolve({ stderr: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'ENOENT' : String(e) }))
    child.on('close', () => resolve({ stderr: err }))
  })
  return {
    done,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGINT')
      const t1 = setTimeout(() => child.kill('SIGTERM'), 1500), t2 = setTimeout(() => child.kill('SIGKILL'), 3000)
      await done
      clearTimeout(t1); clearTimeout(t2)
    }
  }
}

/** Cuts a byte stream of back-to-back JPEGs (motion jpeg) into single pictures. */
export class JpegSplitter {
  private buf: Buffer = Buffer.alloc(0)
  constructor(private readonly onFrame: (jpeg: Buffer) => void, private readonly maxBytes = 12_000_000) {}
  push(chunk: Buffer): void {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    for (;;) {
      const start = this.buf.indexOf(SOI)
      if (start < 0) { this.buf = this.buf.subarray(Math.max(0, this.buf.length - 2)); return }
      // the next picture's start marks the end of this one (a preview can carry its own small picture inside, so an end marker alone is not enough)
      const end = this.frameEnd(start)
      if (end < 0) { this.buf = start ? this.buf.subarray(start) : this.buf; if (this.buf.length > this.maxBytes) this.buf = Buffer.alloc(0); return }
      this.onFrame(Buffer.from(this.buf.subarray(start, end)))
      this.buf = this.buf.subarray(end)
    }
  }
  /** Walk the JPEG's own segments to its image data, then to the end marker that closes it. -1 = not all here yet. */
  private frameEnd(start: number): number {
    const b = this.buf
    let p = start + 2
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) return this.eoi(p)
      const m = b[p + 1]
      if (m === 0xff) { p++; continue }
      if (m === 0xda) return this.eoi(p + 2 + b.readUInt16BE(p + 2))
      if (m === 0xd9) return p + 2
      if (m >= 0xd0 && m <= 0xd7 || m === 0x01) { p += 2; continue }
      p += 2 + b.readUInt16BE(p + 2)
    }
    return -1
  }
  private eoi(from: number): number { const i = this.buf.indexOf(EOI, from); return i < 0 ? -1 : i + 2 }
}
const SOI = Buffer.from([0xff, 0xd8, 0xff]), EOI = Buffer.from([0xff, 0xd9])

export class CameraError extends Error {
  constructor(public readonly code: CameraErrorCode, message: string) {
    super(message)
    this.name = 'CameraError'
  }
}
export const isJpeg = (b: Buffer) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8
/** File names of camera raw formats: the booth needs the JPEG. */
export const RAW_EXT = /\.(cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|rw2|orf|dng|pef|raw)$/i
/** Raw files are TIFF-like (II*\0, MM\0*), Canon CR3 ('ftypcrx'), Fuji ('FUJIFILM') or Panasonic (IIU\0). */
export function isRaw(b: Buffer): boolean {
  if (b.length < 16) return false
  const h = b.subarray(0, 4).toString('latin1')
  return h === 'II*\0' || h === 'MM\0*' || h === 'IIU\0' || b.subarray(4, 11).toString('latin1') === 'ftypcrx' || b.subarray(0, 8).toString('latin1') === 'FUJIFILM'
}
