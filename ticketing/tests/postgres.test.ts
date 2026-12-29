import pg from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql } from '../server/db/index'
import { openPostgres } from '../server/db/postgres'

// The hosted database lets many people in at once, so two of them can end up waiting for each other. Tests run on the embedded one, where that cannot
// happen: here a stand-in for the connection says what a real one would.

afterEach(() => { vi.restoreAllMocks() })

/** a pool whose connections stop the first few updates, as Postgres does with one of two that wait for each other */
function stopping(times: number, code: string): string[] {
  const said: string[] = []
  vi.spyOn(pg.Pool.prototype, 'connect').mockImplementation(async () => ({
    query: async (text: string) => {
      said.push(text)
      if (text.startsWith('update') && times-- > 0) throw Object.assign(new Error('deadlock detected'), { code })
      return { rows: [], rowCount: 1 }
    },
    release: () => {},
  }) as never)
  return said
}

describe('a transaction on the hosted database', () => {
  it('that is stopped because two waited for each other runs again from its start', async () => {
    const said = stopping(2, '40P01')
    const db = await openPostgres('postgres://db.example/tickets')
    let runs = 0
    const out = await db.tx(async tx => { runs++; await tx.run(sql`insert into a values (1)`); await tx.run(sql`update slots set sold = 1`); return 'moved' })
    expect([out, runs]).toEqual(['moved', 3])
    const one = ['begin', 'insert into a values (1)', 'update slots set sold = 1']
    expect(said).toEqual([...one, 'rollback', ...one, 'rollback', ...one, 'commit'])
  })

  it('gives up after four tries, and says why', async () => {
    const said = stopping(99, '40P01')
    const db = await openPostgres('postgres://db.example/tickets')
    await expect(db.tx(tx => tx.run(sql`update slots set sold = 1`))).rejects.toThrow('deadlock detected')
    expect(said.filter(t => t === 'rollback')).toHaveLength(4)
  })

  it('that fails for any other reason is not run again', async () => {
    const said = stopping(1, '23505')
    const db = await openPostgres('postgres://db.example/tickets')
    await expect(db.tx(tx => tx.run(sql`update slots set sold = 1`))).rejects.toThrow()
    expect(said).toEqual(['begin', 'update slots set sold = 1', 'rollback'])
  })
})
