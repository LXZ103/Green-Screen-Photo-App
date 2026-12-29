import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'

const scrypt = (password: string, salt: Buffer, len: number, n: number): Promise<Buffer> =>
  new Promise((resolve, reject) => scryptCb(password, salt, len, { N: n, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))))

const N = 16384

/** a stored password: scrypt, with its own random salt. Never reversible. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, 32, N)
  return `scrypt$${N}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, salt, key] = stored.split('$')
  if (kind !== 'scrypt' || !n || !salt || !key) return false
  const want = Buffer.from(key, 'base64')
  const got = await scrypt(password, Buffer.from(salt, 'base64'), want.length, Number(n))
  return got.length === want.length && timingSafeEqual(got, want)
}

/** what is stored for a session or device key: only its hash, so a copy of the database cannot sign in */
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')

export const newSessionToken = (): string => randomBytes(32).toString('hex')

/** a hash nobody can check a guess against without the key: for things there are few enough of to try them all, like internet addresses */
export const keyedHash = (key: string, s: string): string => createHmac('sha256', key).update(s).digest('hex')
export const newHashKey = (): string => randomBytes(32).toString('hex')
