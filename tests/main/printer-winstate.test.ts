import { describe, expect, it } from 'vitest'
import { readStatus } from '../../src/main/printer/electron'
import { askWindows, parseWinPrinters, watchWinPrinters, winStatusBits, withWinState } from '../../src/main/printer/winstate'

// one row of Win32_Printer for a printer with nothing to report
const idle = { Name: 'DS620', PrinterState: 0, PrinterStatus: 3, ExtendedPrinterStatus: 2, DetectedErrorState: 0, WorkOffline: false, Default: true }
const say = (row: Record<string, unknown>) => readStatus({ status: winStatusBits(row) }, 'win32')

describe('the printer state on windows, asked from windows itself', () => {
  it('turns what windows says into the words staff see', () => {
    expect(say(idle)).toEqual({ status: 'ready' })
    expect(say({ ...idle, WorkOffline: true })).toEqual({ status: 'offline' }) // switched off or unplugged: the usual way it shows
    expect(say({ ...idle, PrinterState: 0x80 })).toEqual({ status: 'offline' })
    expect(say({ ...idle, PrinterStatus: 7 })).toEqual({ status: 'offline' })
    expect(say({ ...idle, ExtendedPrinterStatus: 11 })).toEqual({ status: 'offline' }) // "not available"
    expect(say({ ...idle, PrinterState: 0x10 })).toEqual({ status: 'attention', detail: 'it is out of paper' })
    expect(say({ ...idle, DetectedErrorState: 4 })).toEqual({ status: 'attention', detail: 'it is out of paper' })
    expect(say({ ...idle, DetectedErrorState: 6 })).toEqual({ status: 'attention', detail: 'the ribbon or ink has run out' })
    expect(say({ ...idle, DetectedErrorState: 7 })).toEqual({ status: 'attention', detail: 'a cover is open' })
    expect(say({ ...idle, DetectedErrorState: 8 })).toEqual({ status: 'attention', detail: 'the paper is jammed' })
    expect(say({ ...idle, ExtendedPrinterStatus: 8 }).status).toBe('attention') // paused
    expect(say({ ...idle, WorkOffline: true, DetectedErrorState: 4 })).toEqual({ status: 'offline' }) // off comes first
    expect(say({ ...idle, PrinterStatus: 4 })).toEqual({ status: 'busy' })
    expect(say({ ...idle, PrinterState: 0x400, PrinterStatus: 4 })).toEqual({ status: 'busy' })
    expect(say({ ...idle, DetectedErrorState: 3 })).toEqual({ status: 'ready' }) // low paper is no reason to stop
    expect(say({ ...idle, DetectedErrorState: 5, PrinterState: 0x20000 })).toEqual({ status: 'ready' }) // nor is low ink
    expect(say({ Name: 'x' })).toEqual({ status: 'ready' }) // nothing reported
    expect(winStatusBits({ PrinterState: 'what', WorkOffline: 'true', DetectedErrorState: null })).toBe(0) // only real values count
  })

  it('reads one printer, several, none, and refuses what is not an answer', () => {
    expect([...parseWinPrinters(JSON.stringify(idle))!]).toEqual([['DS620', { status: 0, isDefault: true }]])
    const many = parseWinPrinters('\uFEFF' + JSON.stringify([idle, { Name: 'Microsoft Print to PDF', PrinterState: 0, WorkOffline: false, Default: false },
      { Name: 'Kodak 305', WorkOffline: true }, { PrinterState: 1 }, null]) + '\r\n')!
    expect([...many.keys()]).toEqual(['DS620', 'Microsoft Print to PDF', 'Kodak 305'])
    expect(many.get('Kodak 305')).toEqual({ status: 0x80, isDefault: false })
    expect(parseWinPrinters('')!.size).toBe(0)
    expect(parseWinPrinters('  \r\n')!.size).toBe(0)
    expect(parseWinPrinters('WARNING: something\r\n' + JSON.stringify([idle]))!.size).toBe(1)
    expect(parseWinPrinters('Get-CimInstance : Access denied')).toBeUndefined()
    expect(parseWinPrinters('{"Name":"DS620"')).toBeUndefined()
  })

  it('adds the state to the list electron gives, by name', () => {
    const states = parseWinPrinters(JSON.stringify([{ ...idle, WorkOffline: true }]))
    const list = [{ name: 'DS620', displayName: 'DNP DS620' }, { name: 'Other' }]
    expect(withWinState(list, states)).toEqual([{ name: 'DS620', displayName: 'DNP DS620', status: 0x80, isDefault: true }, { name: 'Other' }])
    expect(withWinState(list, undefined)).toBe(list)
    expect(withWinState([{ name: 'DS620', status: 0x10 }], states)[0].status).toBe(0x10) // what electron itself says wins
  })

  it('asks windows at most once in ten seconds, and one question at a time', async () => {
    let t = 0, calls = 0
    const w = watchWinPrinters(async () => { calls++; return JSON.stringify(idle) }, { now: () => t })
    expect((await w.get())!.get('DS620')).toEqual({ status: 0, isDefault: true })
    t = 9_999
    await w.get(); await Promise.all([w.get(), w.get()])
    expect(calls).toBe(1)
    t = 10_000
    await Promise.all([w.get(), w.get(), w.get()])
    expect(calls).toBe(2)
  })

  it('keeps the last answer while windows is silent, then says it does not know', async () => {
    let t = 0, fail = false
    const w = watchWinPrinters(async () => { if (fail) throw new Error('powershell is not allowed here'); return JSON.stringify(idle) }, { now: () => t })
    expect((await w.get())!.size).toBe(1)
    fail = true; t = 30_000
    expect((await w.get())!.size).toBe(1) // old news, but less than a minute old
    t = 60_000
    expect(await w.get()).toBeUndefined() // too old to call the printer ready
    fail = false; t = 70_000
    expect((await w.get())!.size).toBe(1) // and it comes back by itself
  })

  it('does not make the booth wait for a slow answer, and a broken question does not block later ones', async () => {
    let t = 0, calls = 0, release: (s: string) => void = () => {}
    const slow = watchWinPrinters(() => { calls++; return new Promise<string>(r => { release = r }) }, { now: () => t, waitMs: 20 })
    expect(await slow.get()).toBeUndefined() // stopped waiting after 20 ms: unknown for now
    expect(await slow.get()).toBeUndefined() // the same question is still on its way
    expect(calls).toBe(1)
    release(JSON.stringify(idle)); await new Promise(r => setTimeout(r, 5))
    expect((await slow.get())!.size).toBe(1) // the answer arrived in the background
    let thrown = 0
    const broken = watchWinPrinters((() => { thrown++; throw new Error('thrown before any promise') }) as () => Promise<string>, { now: () => t })
    expect(await broken.get()).toBeUndefined()
    t += 10_000
    expect(await broken.get()).toBeUndefined()
    expect(thrown).toBe(2) // asked again instead of staying stuck on the first failure
  })

  it.skipIf(process.platform === 'win32')('where there is no windows powershell the app simply does not know', async () => {
    await expect(askWindows()).rejects.toThrow()
    expect(await watchWinPrinters().get()).toBeUndefined()
    expect(readStatus({ status: undefined }, 'win32')).toEqual({ status: 'unknown' })
  })

  // the one part that needs a real Windows. The installer build runs this file on its Windows machine and prints what Windows answered.
  it.runIf(process.platform === 'win32')('windows answers the real question', async () => {
    const text = await askWindows()
    const states = parseWinPrinters(text)
    console.log('windows said:', text.trim().slice(0, 3000))
    console.log('read as:', states && [...states])
    expect(states).toBeInstanceOf(Map)
  }, 30_000)
})
