import type { TicketPage } from '../../shared/api'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useI18n } from '../lib/i18n'
import { Link } from '../lib/router'
import { Failed, Note, Wordmark } from '../ui/kit'
import { Pass } from './Order'
import { Example, Loading, Message, useErrorText, useNoMail, useTitle } from './parts'

/** what a ticket's QR code opens: the ticket itself, big enough to scan, and nothing else to press */
export default function Ticket({ code }: { code: string }) {
  const { t } = useI18n()
  const errorText = useErrorText(), noMail = useNoMail()
  const load = useLoad(() => api.get<TicketPage>(`/api/tickets/${encodeURIComponent(code)}`), [code])
  useTitle(load.data ? load.data.run.short : undefined)
  if (load.error && !load.data) {
    if (load.error.status === 404) return <Message icon="search" title={t('ticket.missing')}><p className="muted">{t(noMail ? 'missing.text' : 'ticket.missingText')}</p><Link to="/find" className="btn">{t('footer.find')}</Link></Message>
    return <Failed error={new Error(errorText(load.error))} retry={load.reload} label={t('common.tryAgain')} />
  }
  if (!load.data) return <Loading />
  const { ticket, run, order_number, practice_over } = load.data
  return (
    <div className="store-ticket">
      <Link to="/" aria-label={t('nav.home')} className="no-print store-brand"><Wordmark size={20} /></Link>
      {practice_over ? <Note tone="warn">{t('closed.practiceText')}</Note> : null}
      <Pass ticket={ticket} run={run} />
      <Example run={run} />
      {ticket.status === 'valid' && !practice_over ? <p className="faint small center-text no-print">{t('ticket.bright')}</p> : null}
      {order_number ? <p className="faint tiny center-text">{t('paid.order')} <span className="mono">{order_number}</span></p> : null}
    </div>
  )
}
