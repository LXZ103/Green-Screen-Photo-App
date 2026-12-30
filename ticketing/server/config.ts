import { existsSync, readFileSync } from 'node:fs'
import { trackerCompanies, type TrackerCompany } from './lib/headers'

export interface Config {
  /** Postgres address; without one the embedded database in dataDir is used */
  databaseUrl?: string
  dataDir: string
  /** the port the self-hosted server listens on */
  port: number
  /**
   * where the site lives: links in emails, QR codes and calendar files are made from it. Empty only while the server answers nobody but
   * this computer (server/node.ts sees to that): then the address is taken from the request, which anybody else could make up.
   */
  publicUrl: string
  /** practice mode: pretend payments. The only mode until a payment company is chosen. Whether emails are sent is a setting of its own (email). */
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
  /** bulkADay: how many emails to people on a waiting list go out in a day, so that tickets keep the rest of what the sending service allows */
  email: { provider: 'outbox' | 'resend'; from: string; resendKey?: string; bulkADay: number }
  holdMinutes: number
  sessionDays: number
  /**
   * how many proxies stand in front of the server, 0 when there is none. Each one writes who called it at the end of x-forwarded-for,
   * so the visitor is that many places from the end; anything before that is what the visitor typed.
   */
  proxies: number
  /** whose ad trackers the store's open pages may let in (server/lib/headers.ts); none = no outside script anywhere. The hosted site takes them when it is built */
  adTrackers: TrackerCompany[]
  /** the name and password fever gives an organiser for its sales figures; null = they come from files alone. Never in the database, on a page or in a message */
  fever: { username: string; password: string } | null
}

/** the owner password written in .env.example. The whole world can read it, so it is only good on the computer the server runs on. */
export const EXAMPLE_OWNER_PASSWORD = 'imagine-practice-only'
/** the shortest password an account may have */
export const PASSWORD_LENGTH = 10

/** the server cannot start like this: the message says why, and what to do about it */
export class StartError extends Error {}

/**
 * KEY=value lines from a file, without overriding what is already set. When a file was named on the command line (--env-file, for a
 * database online) that one is meant instead: the settings for this computer must not fill its gaps.
 */
export function loadEnvFile(file: string): void {
  if (!existsSync(file) || process.execArgv.some(a => a.startsWith('--env-file'))) return
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // A value that cannot be meant never turns into the default without a word: a store that looks open and sends no tickets is worse
  // than one that does not start. Everything that is wrong is said at once, by the setting's name.
  const wrong: string[] = []
  const text = (name: string) => env[name]?.trim() || undefined
  const flag = (name: string, fallback: boolean): boolean => {
    const v = text(name)
    if (v && !/^(1|true|yes|on|0|false|no|off)$/i.test(v)) wrong.push(`${name} is "${v}": use true or false`)
    return v ? /^(1|true|yes|on)$/i.test(v) : fallback
  }
  const whole = (name: string, fallback: number, min: number, max: number): number => {
    const v = text(name)
    if (v && !(/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max)) wrong.push(`${name} is "${v}": use a whole number from ${min} to ${max}`)
    return v ? Number(v) : fallback
  }
  /** http(s)://name, with nothing after it */
  const site = (address: string): string => {
    try {
      const u = new URL(address.replace(/\/+$/, ''))
      if (/^https?:$/.test(u.protocol) && u.pathname === '/' && !u.search && !u.hash && !u.username) return u.origin
    } catch { /* said below */ }
    wrong.push(`PUBLIC_URL is "${address}": use the site's whole address with nothing after it, like https://tickets.example.com`)
    return ''
  }

  const provider = (text('EMAIL_PROVIDER') ?? 'outbox').toLowerCase()
  const resendKey = text('RESEND_API_KEY'), from = text('EMAIL_FROM')
  if (provider !== 'outbox' && provider !== 'resend') wrong.push(`EMAIL_PROVIDER is "${provider}": use resend to send emails, or outbox to keep them in the back office`)
  if (provider === 'resend' && !resendKey) wrong.push('RESEND_API_KEY is not set: with EMAIL_PROVIDER=resend no email can be sent without it')
  if (provider === 'resend' && !/^([^<>]*<[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/.test(from ?? '')) wrong.push(`EMAIL_FROM is ${from ? `"${from}"` : 'not set'}: with EMAIL_PROVIDER=resend use an address on a domain of your own, like Tickets <tickets@example.com>`)

  const ownerEmail = text('OWNER_EMAIL'), ownerPassword = env.OWNER_PASSWORD || undefined
  if (ownerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) wrong.push(`OWNER_EMAIL is "${ownerEmail}": that is not an email address`)
  if (ownerPassword && ownerPassword.length < PASSWORD_LENGTH) wrong.push(`OWNER_PASSWORD is too short: use at least ${PASSWORD_LENGTH} characters`)

  const adTrackers = trackerCompanies(text('AD_TRACKERS'))
  if (!adTrackers) wrong.push(`AD_TRACKERS is "${text('AD_TRACKERS')}": use google, meta and tiktok, with commas between them`)
  const username = text('FEVER_USERNAME'), password = text('FEVER_PASSWORD')
  if (!username !== !password) wrong.push(`${username ? 'FEVER_PASSWORD' : 'FEVER_USERNAME'} is not set: fever's sales can only be read with both the name and the password`)

  const proxies = flag('TRUST_PROXY', !!env.VERCEL || !!text('TRUSTED_PROXIES')) ? whole('TRUSTED_PROXIES', 1, 1, 10) : 0
  // Vercel knows the project's own address, so there the setting may be left out
  const address = text('PUBLIC_URL') ?? (env.VERCEL && text('VERCEL_PROJECT_PRODUCTION_URL') ? `https://${text('VERCEL_PROJECT_PRODUCTION_URL')}` : undefined)
  if (!address && (proxies || provider === 'resend')) wrong.push(`PUBLIC_URL is not set: ${provider === 'resend' ? 'real emails are on' : 'visitors come in through a proxy'}, so the links need the site's own address, like https://tickets.example.com`)

  const config: Config = {
    databaseUrl: text('DATABASE_URL'),
    dataDir: text('DATA_DIR') ?? '.data/db',
    port: whole('PORT', 8787, 1, 65535),
    publicUrl: address ? site(address) : '',
    practice: flag('PRACTICE_MODE', true),
    orgSlug: env.ORG_SLUG || 'imagine',
    orgName: env.ORG_NAME || 'Imagine',
    ownerEmail,
    ownerPassword,
    seedExamples: flag('SEED_EXAMPLES', true),
    seedSales: flag('SEED_SALES', true),
    email: { provider: provider === 'resend' ? 'resend' : 'outbox', from: from ?? 'imagine tickets <tickets@example.com>', resendKey,
      // (on Vercel one call a day sends them, and it has 20 seconds: server/vercel.ts)
      bulkADay: whole('EMAIL_BULK_A_DAY', 60, 0, env.VERCEL ? 60 : 10_000) },
    holdMinutes: whole('HOLD_MINUTES', 10, 1, 1440),
    sessionDays: whole('SESSION_DAYS', 14, 1, 365),
    proxies,
    adTrackers: adTrackers ?? [],
    fever: username && password ? { username, password } : null,
  }
  if (wrong.length) throw new StartError(`these settings have to be put right first:\n${wrong.map(w => `  ${w}`).join('\n')}`)
  return config
}
