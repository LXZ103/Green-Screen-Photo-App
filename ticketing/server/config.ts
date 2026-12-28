export interface Config {
  /** Postgres address; without one the embedded database in dataDir is used */
  databaseUrl?: string
  dataDir: string
  /** where the site lives, for links in emails and QR codes; empty = work it out from each request */
  publicUrl: string
  /** practice mode: pretend payments, emails kept in the outbox. The only mode until a payment company is chosen. */
  practice: boolean
  orgSlug: string
  orgName: string
  /** the first owner account, made when there is none yet */
  ownerEmail?: string
  ownerPassword?: string
  /** load the example exhibitions into an empty database */
  seedExamples: boolean
  /** and, while there are no orders yet, three weeks of invented sales for them, so reports and the door have something to show */
  seedSales: boolean
  email: { provider: 'outbox' | 'resend'; from: string; resendKey?: string }
  holdMinutes: number
  sessionDays: number
  /** set behind a proxy that fills x-forwarded-for (Vercel does) */
  trustProxy: boolean
}

/** the owner password written in .env.example. The whole world can read it, so it is only good on the computer the server runs on. */
export const EXAMPLE_OWNER_PASSWORD = 'imagine-practice-only'

const flag = (v: string | undefined, fallback: boolean) => (v === undefined || v === '' ? fallback : /^(1|true|yes|on)$/i.test(v))

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const resendKey = env.RESEND_API_KEY || undefined
  return {
    databaseUrl: env.DATABASE_URL || undefined,
    dataDir: env.DATA_DIR || '.data/db',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    practice: flag(env.PRACTICE_MODE, true),
    orgSlug: env.ORG_SLUG || 'imagine',
    orgName: env.ORG_NAME || 'Imagine',
    ownerEmail: env.OWNER_EMAIL || undefined,
    ownerPassword: env.OWNER_PASSWORD || undefined,
    seedExamples: flag(env.SEED_EXAMPLES, true),
    seedSales: flag(env.SEED_SALES, true),
    email: { provider: env.EMAIL_PROVIDER === 'resend' && resendKey ? 'resend' : 'outbox', from: env.EMAIL_FROM || 'imagination station tickets <tickets@example.com>', resendKey },
    holdMinutes: Number(env.HOLD_MINUTES) || 10,
    sessionDays: Number(env.SESSION_DAYS) || 14,
    trustProxy: flag(env.TRUST_PROXY, !!env.VERCEL),
  }
}
