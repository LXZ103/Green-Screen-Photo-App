import type { StaffEmail } from '../../shared/api-staff'

export interface MailState { label: string; tone: 'ok' | 'warn' | 'bad' | 'off'; /** when it is tried again, for one that is still waiting */ next?: string }
type Sent = Pick<StaffEmail, 'status' | 'send_after'> & { error?: string | null }

/**
 * What has become of an email, in the same words on every staff screen. mail is Me.mail, whether a sending service is set up. Practice mode says
 * nothing about it: with a service emails really leave in practice mode too, and without one they are kept outside it as well.
 * One that was kept has no next try, and never gets one.
 */
export function mailState(m: Sent, mail: boolean, timezone: string, now = Date.now()): MailState {
  if (m.status === 'sent') return { label: 'sent', tone: 'ok' }
  if (m.status === 'failed') return { label: 'failed', tone: 'bad' }
  if (!mail || !m.send_after) return { label: 'kept, not sent', tone: 'off' }
  const at = new Date(m.send_after)
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return { label: m.error ? 'refused' : 'waiting', tone: 'warn', next: at.getTime() > now ? `tries again at ${clock.format(at)}` : 'tries again soon' }
}

/** the same as one line of text */
export const mailWords = (m: Sent, mail: boolean, timezone: string, now?: number): string => { const s = mailState(m, mail, timezone, now); return s.next ? `${s.label}, ${s.next}` : s.label }
