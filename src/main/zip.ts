import { deflateRawSync, inflateRawSync } from 'node:zlib'

// Just enough zip to carry an exhibit (pictures + exhibit.json) between booths, and to read one made by Windows or macOS.
export interface ZipEntry { name: string; data: Buffer }

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
export function crc32(b: Buffer): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

export function zip(entries: ZipEntry[], when = new Date()): Buffer {
  const local: Buffer[] = [], central: Buffer[] = []
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8'), crc = crc32(e.data)
    const packed = /\.(jpe?g|png|webp)$/i.test(e.name) ? e.data : deflateRawSync(e.data)
    const small = packed.length < e.data.length, body = small ? packed : e.data
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(small ? 8 : 0, 8)
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(e.data.length, 22); h.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 28); c.writeUInt32LE(offset, 42)
    local.push(h, name, body); central.push(c, name)
    offset += 30 + name.length + body.length
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, dir, end])
}

/** Reads stored and deflated entries. `want` picks what to unpack; sizes are checked before anything is inflated. */
export function unzip(b: Buffer, want: (name: string) => boolean = () => true, limits = { file: 120_000_000, total: 800_000_000 }): ZipEntry[] {
  let end = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_600); i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break }
  if (end < 0) throw new Error('this file is not a zip, or it did not finish copying')
  const count = b.readUInt16LE(end + 10)
  let p = b.readUInt32LE(end + 16), total = 0
  const out: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new Error('this zip is damaged')
    const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), size = b.readUInt32LE(p + 20), full = b.readUInt32LE(p + 24)
    const nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), at = b.readUInt32LE(p + 42)
    const name = b.subarray(p + 46, p + 46 + nl).toString(flags & 0x0800 ? 'utf8' : 'latin1')
    p += 46 + nl + xl + cl
    if (name.endsWith('/') || !want(name)) continue
    if (flags & 1) throw new Error('this zip has a password. save it without one and try again')
    if (method !== 0 && method !== 8) throw new Error(`“${name}” is packed in a way the booth can’t read. make the zip again with windows or mac’s own zip`)
    if (full > limits.file || (total += full) > limits.total) throw new Error('the pictures in this zip are too large')
    if (at + 30 > b.length || b.readUInt32LE(at) !== 0x04034b50) throw new Error('this zip is damaged')
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), body = b.subarray(start, start + size)
    const data = method === 8 ? inflateRawSync(body, { maxOutputLength: Math.max(1, full) }) : Buffer.from(body)
    if (data.length !== full || crc32(data) !== crc) throw new Error(`“${name}” is damaged inside this zip`)
    out.push({ name, data })
  }
  return out
}
