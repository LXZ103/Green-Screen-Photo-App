import { describe, expect, it, vi } from 'vitest'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { CameraDevice, CameraStatus } from '../../src/shared/types'
import { CameraError, JpegSplitter, isRaw, type Streamer } from '../../src/main/camera/exec'
import { GPhoto2Camera, movieArgs } from '../../src/main/camera/gphoto2'
import { DigiCamControlCamera } from '../../src/main/camera/digicam'
import { FolderCamera } from '../../src/main/camera/folder'
import { CameraManager } from '../../src/main/camera/manager'
import { SimulatedCamera } from '../../src/main/camera/simulated'
import { cleanupTmp, tmp } from './helpers'
cleanupTmp()

const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, n, n, 0xff, 0xda, 0x00, 0x02, n, 0x00, n, 0xff, 0xd9])
const RAW = Buffer.concat([Buffer.from('II*\0', 'latin1'), Buffer.alloc(40, 7)])
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await wait(5) } }

describe('motion jpeg', () => {
  it('cuts frames out of any chunking, ignoring a small picture inside the header', () => {
    const inner = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x11, 0xff, 0xd9]) // thumbnail inside an app segment
    const withThumb = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, inner.length + 2]), inner, Buffer.from([0xff, 0xda, 0x00, 0x02, 0x55, 0xff, 0xd9])])
    const all = Buffer.concat([Buffer.from('noise'), jpeg(1), withThumb, jpeg(3)])
    for (const size of [1, 3, 7, 1000]) {
      const got: Buffer[] = [], sp = new JpegSplitter(b => got.push(b))
      for (let i = 0; i < all.length; i += size) sp.push(all.subarray(i, i + size))
      expect(got.map(b => b.length)).toEqual([jpeg(1).length, withThumb.length, jpeg(3).length])
      expect(got[1].equals(withThumb)).toBe(true)
    }
  })
  it('knows a raw file from a jpeg', () => { expect(isRaw(RAW)).toBe(true); expect(isRaw(jpeg(1))).toBe(false) })
})

describe('gphoto2 live view', () => {
  it('stops the live picture for a capture and starts it again afterwards; follows a camera to its new port', async () => {
    const log: string[] = []
    let port = 'usb:001,004'
    const stream: Streamer = (_c, args, onFrame) => {
      log.push('live ' + args.join(' ')); onFrame(jpeg(1))
      let end!: (v: { stderr: string }) => void
      return { done: new Promise(r => { end = r }), stop: async () => { log.push('stop'); end({ stderr: '' }) } }
    }
    const cam = new GPhoto2Camera({
      stream, sleep: async () => undefined,
      run: async (_c, a) => {
        if (a[0] === '--auto-detect') return { code: 0, stdout: Buffer.from(`Model Port\n----------\nCanon EOS R50            ${port}\n`), stderr: '', timedOut: false }
        log.push('shoot'); return { code: 0, stdout: jpeg(9), stderr: '', timedOut: false }
      }
    })
    expect((await cam.connect('gphoto2:usb:001,004')).id).toBe('gphoto2:usb:001,004')
    const frames: Buffer[] = []; const onError = vi.fn()
    const stop = await cam.startLive(f => frames.push(f), onError)
    expect((await cam.capture()).equals(jpeg(9))).toBe(true)
    await stop()
    expect(log).toEqual([`live ${movieArgs('usb:001,004').join(' ')}`, 'stop', 'shoot', `live ${movieArgs('usb:001,004').join(' ')}`, 'stop'])
    expect(frames).toHaveLength(2); expect(onError).not.toHaveBeenCalled()
    port = 'usb:001,009' // switched off and on
    expect(await cam.connect('gphoto2:usb:001,004')).toMatchObject({ id: 'gphoto2:usb:001,009', label: 'Canon EOS R50' })
  })
  it('says when the camera is set to raw', async () => {
    const cam = new GPhoto2Camera({ run: async () => ({ code: 0, stdout: RAW, stderr: '', timedOut: false }), sleep: async () => undefined })
    await expect(cam.capture()).rejects.toMatchObject({ code: 'raw-only' })
  })
})

/** behaves like digiCamControl's web server (see WebServerModule.cs / CommandLineProcessor.cs in its public source) */
function fakeDcc(o: { serials?: string[]; actions?: boolean; failWhileLive?: boolean; raw?: boolean; ext?: string } = {}) {
  const st = { live: false, last: '-', n: 0, cmds: [] as string[], files: new Map<string, Buffer>(), up: true, serials: o.serials ?? ['SN1'] }
  const get = async (url: string): Promise<Buffer> => {
    if (!st.up) throw new TypeError('fetch failed')
    const u = new URL(url), q = u.searchParams
    if (u.pathname === '/liveview.jpg') return st.live ? jpeg((st.n = (st.n + 1) % 200)) : Buffer.alloc(0)
    if (u.pathname.startsWith('/image/')) return st.files.get(decodeURIComponent(u.pathname.slice(7))) ?? Buffer.alloc(0)
    if (o.actions === false) return Buffer.from('<html>digiCamControl</html>')
    const cmd = q.get('CMD')
    if (cmd) { st.cmds.push(cmd); if (cmd === 'LiveViewWnd_Show') st.live = true; if (cmd === 'LiveViewWnd_Hide') st.live = false; return Buffer.alloc(0) }
    const [slc, p1] = [q.get('slc'), q.get('param1')]
    if (slc === 'get' && p1 === 'lastcaptured') return Buffer.from(st.last)
    if (slc === 'list' && p1 === 'cameras') return Buffer.from(st.serials.join('\n') || 'OK')
    if (slc === 'list' && p1 === 'camera') return Buffer.from('camera.mode=M\ncamera.displayname=Canon EOS R50')
    if (slc === 'capture') {
      st.cmds.push('capture')
      if (o.failWhileLive && st.live) return Buffer.from('Device is in live view')
      shoot(); return Buffer.from('OK')
    }
    return Buffer.from(`Unknow parameter ${slc}; `)
  }
  const shoot = () => { const base = `DSC_${String(st.files.size + 1).padStart(4, '0')}`; if (o.raw) { st.last = `${base}.CR3`; st.files.set(`${base}.CR3`, RAW) } else { st.last = `${base}.jpg`; st.files.set(st.last, jpeg(50 + st.files.size)) } }
  return { st, get, shoot }
}
const quick = { sleep: async (ms: number) => { await wait(Math.min(ms, 3)) } }

describe('digiCamControl over its web server', () => {
  it('finds the camera by name, captures, shows a live picture with its own windows tucked away', async () => {
    const d = fakeDcc(), cam = new DigiCamControlCamera({ get: d.get, exists: () => false, ...quick })
    expect(await cam.list()).toEqual([{ id: 'digicam:SN1', label: 'Canon EOS R50', kind: 'dslr' }])
    await cam.connect('digicam:auto'); expect(cam.canLive()).toBe(true)
    const back = vi.fn(); cam.onWindows = back
    const frames: Buffer[] = []
    const stop = await cam.startLive(f => frames.push(f))
    await until(() => frames.length > 2)
    expect(d.st.cmds.slice(0, 3)).toEqual(['LiveViewWnd_Show', 'All_Minimize', 'LiveView_NoProcess']); expect(back).toHaveBeenCalled()
    expect((await cam.capture()).equals(jpeg(50))).toBe(true)
    await stop(); expect(d.st.live).toBe(false)
    await cam.disconnect()
  })
  it('a camera that cannot shoot during live view: switches it off, tries again, and remembers', async () => {
    const d = fakeDcc({ failWhileLive: true }), cam = new DigiCamControlCamera({ get: d.get, exists: () => false, ...quick })
    await cam.connect('digicam:SN1')
    const stop = await cam.startLive(() => undefined)
    expect((await cam.capture()).equals(jpeg(50))).toBe(true)
    expect(d.st.live).toBe(true) // back on for the next guests
    d.st.cmds.length = 0
    await cam.capture()
    expect(d.st.cmds.filter(c => c === 'capture')).toHaveLength(1) // no failed try the second time
    await stop(); await cam.disconnect()
  })
  it('a photo taken with the camera’s own button arrives by itself', async () => {
    const d = fakeDcc(), cam = new DigiCamControlCamera({ get: d.get, exists: () => false, ...quick })
    const got: string[] = []; cam.onPhoto = (_b, name) => got.push(name)
    await cam.connect('digicam:SN1'); d.shoot()
    await until(() => got.length > 0)
    expect(got).toEqual(['DSC_0001.jpg']); await cam.disconnect()
  })
  it('explains what is wrong: no camera, raw files, program closed, buttons not allowed', async () => {
    const none = fakeDcc({ serials: [] })
    await expect(new DigiCamControlCamera({ get: none.get, exists: () => true, ...quick }).connect('digicam:auto')).rejects.toMatchObject({ code: 'no-device' })
    let t = 0; const raw = fakeDcc({ raw: true }), rc = new DigiCamControlCamera({ get: raw.get, exists: () => true, ...quick, now: () => (t += 400) })
    await rc.connect('digicam:auto'); await expect(rc.capture()).rejects.toMatchObject({ code: 'raw-only' }); await rc.disconnect()
    const off = fakeDcc(); off.st.up = false
    await expect(new DigiCamControlCamera({ get: off.get, exists: () => false, ...quick }).connect('digicam:auto')).rejects.toMatchObject({ code: 'not-installed' })
    const cli = new DigiCamControlCamera({ get: off.get, exists: () => true, ...quick })
    await cli.connect('digicam:auto'); expect(cli.canLive()).toBe(false); expect(cli.hint).toContain('open digiCamControl')
    const locked = new DigiCamControlCamera({ get: fakeDcc({ actions: false }).get, exists: () => true, ...quick })
    await locked.connect('digicam:auto'); expect(locked.hint).toContain('allow interaction')
  })
})

describe('photos from a folder', () => {
  const mk = (dir: string, over = {}) => new FolderCamera({ dir: async () => dir, create: async () => false, pollMs: 8, settleMs: 16, waitMs: 700, ...over })
  it('waits for the next photo, ignores what was there before, and passes on photos nobody asked for', async () => {
    const d = await tmp(); await writeFile(join(d, 'old.jpg'), jpeg(1))
    const cam = mk(d); const extra: string[] = []; cam.onPhoto = (_b, n) => extra.push(n)
    await cam.connect('folder:hot')
    const shot = cam.capture()
    await writeFile(join(d, 'half.jpg'), jpeg(2).subarray(0, 6)); await wait(10); await writeFile(join(d, 'half.jpg'), jpeg(2)) // still being written at first
    expect((await shot).equals(jpeg(2))).toBe(true)
    await writeFile(join(d, 'more.JPG'), jpeg(3)); await until(() => extra.length > 0)
    expect(extra).toEqual(['more.JPG'])
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#0f0' } }).png().toBuffer()
    const p = cam.capture(); await writeFile(join(d, 'x.png'), png)
    expect((await sharp(await p).metadata()).format).toBe('jpeg')
    await cam.disconnect()
  })
  it('no photo, raw only, folder gone', async () => {
    const d = join(await tmp(), 'in'); await mkdir(d)
    const cam = mk(d, { waitMs: 60 }); const lost = vi.fn(); cam.onLost = lost
    await cam.connect('folder:hot')
    await expect(cam.capture()).rejects.toMatchObject({ code: 'no-photo' })
    let t = 0; const rawCam = mk(d, { now: () => (t += 500), waitMs: 3000 })
    await rawCam.connect('folder:hot'); const p = rawCam.capture(); await writeFile(join(d, 'a.CR3'), RAW)
    await expect(p).rejects.toMatchObject({ code: 'raw-only' }); await rawCam.disconnect()
    await rm(d, { recursive: true }); await until(() => lost.mock.calls.length > 0)
    expect(lost.mock.calls[0][0]).toMatchObject({ code: 'no-device' })
    await expect(mk(join(d, 'nope')).connect('folder:hot')).rejects.toMatchObject({ code: 'no-device' })
  })
})

describe('the camera stays connected by itself', () => {
  function flaky() {
    const dev: CameraDevice = { id: 'cam:1', label: 'Canon EOS R50', kind: 'dslr' }
    const st = { on: true, port: 1, live: 0 }
    const now = () => ({ ...dev, id: `cam:${st.port}` })
    const driver = {
      kind: 'dslr' as const, prefix: 'cam:', list: async () => (st.on ? [now()] : []),
      connect: vi.fn(async () => { if (!st.on) throw new CameraError('no-device', 'gone'); return now() }),
      capture: vi.fn(async () => { if (!st.on) throw new CameraError('no-device', 'gone'); return jpeg(7) }),
      startLive: async (onFrame: (b: Buffer) => void) => { st.live++; onFrame(jpeg(st.live)); return async () => undefined },
      disconnect: async () => undefined
    }
    return { st, driver }
  }
  const mgr = (driver: ReturnType<typeof flaky>['driver']) => new CameraManager({ simulated: new SimulatedCamera({ width: 60, height: 40 }), dslr: [driver] }, { checkMs: 15, retryMs: 15, platform: 'win32' })

  it('connects at start, notices it is gone, picks it up again on a new port, and keeps the live picture wanted', async () => {
    const { st, driver } = flaky(); st.on = false
    const m = mgr(driver), seen: CameraStatus[] = [], frames: Buffer[] = []
    m.on('status', s => seen.push(s)); m.on('frame', f => frames.push(f))
    await m.use('cam:1')
    expect(m.status()).toMatchObject({ state: 'missing', code: 'no-device' }); expect(m.status().message).toContain('switched on')
    await expect(m.capture()).rejects.toMatchObject({ code: 'no-device' })
    st.on = true; await until(() => m.status().state === 'ready')
    expect(m.status()).toMatchObject({ label: 'Canon EOS R50', live: true })
    st.on = false; await until(() => m.status().state === 'missing')
    expect(m.status().message).toContain('canon eos r50')
    expect(await m.startLive()).toBe(false) // wanted, not possible yet
    st.on = true; st.port = 4; await until(() => frames.length > 0)
    expect(m.status().id).toBe('cam:4')
    expect((await m.capture()).equals(jpeg(7))).toBe(true)
    expect(seen.map(s => s.state)).toEqual(['connecting', 'missing', 'ready', 'missing', 'ready'])
    await m.stop()
  })
  it('a webcam needs nothing from here', async () => {
    const { driver } = flaky(), m = mgr(driver)
    await m.use('cam:1'); await m.use(undefined)
    expect(m.status()).toMatchObject({ kind: 'webcam', state: 'ready', live: false })
    await expect(m.capture()).rejects.toMatchObject({ code: 'not-connected' }); await m.stop()
  })
  it('a camera that never sends a live picture is still good for photos', async () => {
    const { driver } = flaky()
    driver.startLive = async () => { throw new CameraError('failed', 'no preview') }
    const m = new CameraManager({ simulated: new SimulatedCamera(), dslr: [driver] }, { platform: 'darwin' })
    await m.use('cam:1'); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try { await m.startLive(); for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(6000) } finally { vi.useRealTimers() }
    expect(m.status()).toMatchObject({ state: 'ready', live: false }); expect(m.status().hint).toContain('plug in a webcam')
    await m.stop()
  })
})
