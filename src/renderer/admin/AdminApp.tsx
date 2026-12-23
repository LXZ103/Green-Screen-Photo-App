import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import '../theme/imagine.css'
import './admin.css'
import Wordmark from '../kiosk/Wordmark'
import { Icon } from '../theme/Icon'
import { Confirm, NavContext, type AdminNav, type TabId } from './ui'
import Dashboard from './tabs/Dashboard'
import GreenScreen from './tabs/GreenScreen'
import Hardware from './tabs/Hardware'
import Scenes from './tabs/Scenes'
import Layouts from './tabs/Layouts'
import Settings from './tabs/Settings'
import TestLab from './tabs/TestLab'
import Sharing from './tabs/Sharing'

interface TabDef { id: TabId; label: string; render(): React.ReactNode }
const TABS: TabDef[] = [
  { id: 'dashboard', label: 'dashboard', render: () => <Dashboard /> },
  { id: 'green', label: 'green screen', render: () => <GreenScreen /> },
  { id: 'hardware', label: 'hardware', render: () => <Hardware /> },
  { id: 'scenes', label: 'scenes', render: () => <Scenes /> },
  { id: 'layouts', label: 'layouts', render: () => <Layouts /> },
  { id: 'sharing', label: 'sharing', render: () => <Sharing /> },
  { id: 'settings', label: 'settings', render: () => <Settings /> },
  { id: 'testlab', label: 'test lab', render: () => <TestLab /> }
]
const isTab = (v: unknown): v is TabId => TABS.some(t => t.id === v)

export default function AdminApp({ onExit }: { onExit(): void }) {
  const [tab, setTab] = useState<TabId>(() => { try { const t = sessionStorage.getItem('imagine.admin.tab'); return isTab(t) ? t : 'dashboard' } catch { return 'dashboard' } })
  useEffect(() => { try { sessionStorage.setItem('imagine.admin.tab', tab) } catch { /* ignore */ } }, [tab])
  const cur = TABS.find(t => t.id === tab) ?? TABS[0]

  // a page with changes that are not saved: ask before leaving it, so nothing is lost without a word
  const dirty = useRef(false)
  const [leave, setLeave] = useState<{ go(): void } | null>(null)
  const attempt = useCallback((go: () => void) => { if (dirty.current) setLeave({ go }); else go() }, [])
  const nav = useMemo<AdminNav>(() => ({ go: t => attempt(() => setTab(t)), dirty: d => { dirty.current = d } }), [attempt])

  const main = useRef<HTMLElement>(null)
  useEffect(() => { main.current?.scrollTo(0, 0) }, [tab])
  const onKey = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex(t => t.id === cur.id)
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1
    if (n < 0 && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const next = TABS[(n + TABS.length) % TABS.length].id
    attempt(() => { setTab(next); requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus()) })
  }
  return (
    <NavContext.Provider value={nav}>
      <div className="ad">
        <header className="ad-top">
          <Wordmark size={26} /><span className="ad-sub">admin</span><span className="sp" />
          <button type="button" className="ad-btn ghost sm" onClick={() => attempt(onExit)}><Icon name="back" />back to the booth</button>
        </header>
        <nav className="ad-tabs" role="tablist" aria-label="admin pages" onKeyDown={onKey}>
          {TABS.map(t => <button key={t.id} type="button" id={`tab-${t.id}`} role="tab" className="ad-tab" aria-selected={t.id === cur.id} aria-controls="ad-panel" tabIndex={t.id === cur.id ? 0 : -1} onClick={() => nav.go(t.id)}>{t.label}</button>)}
        </nav>
        <main ref={main} className="ad-main" id="ad-panel" role="tabpanel" aria-labelledby={`tab-${cur.id}`}>{cur.render()}</main>
        {leave && <Confirm title="leave without saving?" body="you changed something on this page and have not saved it. if you leave now, those changes are lost." yes="leave without saving" no="stay here"
          onNo={() => setLeave(null)} onYes={() => { dirty.current = false; const go = leave.go; setLeave(null); go() }} />}
      </div>
    </NavContext.Provider>
  )
}
