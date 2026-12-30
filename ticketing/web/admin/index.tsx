import { Suspense, useEffect, useRef, useState } from 'react'
import type { Me } from '../../shared/api-staff'
import { Link, matchPath, usePath } from '../lib/router'
import { atLeast, PracticeStrip, StaffOnly } from '../lib/session'
import { Button, Icon, Loading, Wordmark } from '../ui/kit'
import { MARKETING_PAGES } from './marketing/pages'
import { OPS_PAGES } from './ops/pages'
import { ADMIN_PAGES } from './pages'
import type { AdminPage } from './types'
import './admin.css'

// The back office's frame: sign-in, the menu, and whichever page the address names.
// Pages register themselves in pages.tsx, ops/pages.tsx and marketing/pages.tsx; nothing here knows what they do.
const GROUPS: { id: AdminPage['group']; label: string }[] = [
  { id: 'overview', label: 'overview' }, { id: 'sales', label: 'sales' }, { id: 'marketing', label: 'marketing' },
  { id: 'setup', label: 'set up' }, { id: 'people', label: 'people and devices' },
]
/** as high as the faded edge of the menu in admin.css */
const FADE = 56

export default function Admin() {
  return <StaffOnly min="manager" title="back office sign-in">{(me, signOut) => <Frame me={me} signOut={signOut} />}</StaffOnly>
}

function Frame({ me, signOut }: { me: Me; signOut: () => Promise<void> }) {
  const path = usePath()
  const [menu, setMenu] = useState(false)
  const pages = [...ADMIN_PAGES, ...OPS_PAGES, ...MARKETING_PAGES].filter(p => atLeast(me, p.min ?? 'manager'))
  // the longest matching address wins, so /admin/runs/123 goes to "runs", not to a page at /admin
  const current = pages.filter(p => matchPath(`/admin/${p.path}/*`, path)).sort((a, b) => b.path.length - a.path.length)[0] ?? (matchPath('/admin', path) ? pages[0] : undefined)
  const Page = current?.component
  const rest = current ? path.slice(`/admin/${current.path}`.length) : ''
  // the menu is often taller than the window. It fades at an edge where it goes on (admin.css), and the entry of the open page comes into view: only the menu moves for it
  const nav = useRef<HTMLElement>(null)
  const edges = () => { const n = nav.current; n?.toggleAttribute('data-above', n.scrollTop > 1); n?.toggleAttribute('data-below', n.scrollHeight - n.clientHeight - n.scrollTop > 1) }
  useEffect(() => {
    const all = nav.current?.getBoundingClientRect(), open = nav.current?.querySelector('[aria-current]')?.getBoundingClientRect()
    if (all && open && (open.top < all.top + FADE || open.bottom > all.bottom - FADE)) nav.current!.scrollTop += (open.top + open.bottom - all.top - all.bottom) / 2
    edges()
  }, [current, menu])
  useEffect(() => { window.addEventListener('resize', edges); return () => window.removeEventListener('resize', edges) }, [])
  return (
    <div className="admin">
      <aside className={`admin-side ${menu ? 'open' : ''}`}>
        <div className="admin-brand">
          <Link to="/admin" className="row" style={{ textDecoration: 'none' }}><Wordmark size={20} /><span className="muted strong">back office</span></Link>
          <Button size="small" icon={menu ? 'x' : 'list'} className="admin-menu" aria-label="menu" onClick={() => setMenu(m => !m)} />
        </div>
        <nav ref={nav} className="admin-nav" onScroll={edges} onClick={() => setMenu(false)}>
          {GROUPS.map(g => {
            const mine = pages.filter(p => p.group === g.id)
            if (!mine.length) return null
            return (
              <div key={g.id} className="stack" style={{ gap: 2 }}>
                <span className="eyebrow admin-group">{g.label}</span>
                {mine.map(p => (
                  <Link key={p.path} to={`/admin/${p.path}`} className="admin-link" aria-current={p === current ? 'page' : undefined}>
                    {p.icon ? <Icon name={p.icon} size={18} /> : null}{p.label}
                  </Link>
                ))}
              </div>
            )
          })}
          <div className="stack" style={{ gap: 2, marginTop: 'auto' }}>
            <Link to="/staff" className="admin-link"><Icon name="ticket" size={18} />staff screens</Link>
            <a href="/" className="admin-link" target="_blank" rel="noreferrer"><Icon name="globe" size={18} />the store</a>
            <button className="admin-link" onClick={signOut}><Icon name="logout" size={18} />sign out · {me.name}</button>
          </div>
        </nav>
      </aside>
      <div className="admin-main">
        {me.practice ? <PracticeStrip mail={me.mail} /> : null}
        <Suspense fallback={<Loading />}>
          {Page ? <Page me={me} rest={rest} /> : <div className="center"><p className="muted">there is no page at this address.</p><Link className="btn" to="/admin">back office home</Link></div>}
        </Suspense>
      </div>
    </div>
  )
}
