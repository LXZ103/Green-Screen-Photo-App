import { lazy, Suspense } from 'react'
import { usePath } from './lib/router'
import { Loading, Safely, ToastHost } from './ui/kit'

// Four apps behind one address: the store guests buy from, the staff screens, the back office and the self-serve kiosk.
// Each is loaded only when someone goes there, so a guest's phone never downloads the back office.
const Store = lazy(() => import('./store/index'))
const Staff = lazy(() => import('./staff/index'))
const Admin = lazy(() => import('./admin/index'))
const Kiosk = lazy(() => import('./kiosk/index'))

export function App() {
  const path = usePath()
  const under = (home: string) => path === home || path.startsWith(home + '/')
  const [Area, home] = under('/staff') ? [Staff, '/staff'] as const : under('/admin') ? [Admin, '/admin'] as const : under('/kiosk') ? [Kiosk, '/kiosk'] as const : [Store, '/'] as const
  return (
    <ToastHost>
      <Safely key={home} instead={<Broken home={home} />}><Suspense fallback={<Loading />}><Area /></Suspense></Safely>
    </ToastHost>
  )
}

/**
 * What is left when an area cannot be drawn, or a part of it does not load: a sentence and the way back to that area's own start, so a guest
 * at a kiosk stays there. A plain link, because only loading the page afresh is sure to help. Guests get both languages: which one they chose went with the screen.
 */
export function Broken({ home }: { home: '/' | '/staff' | '/admin' | '/kiosk' }) {
  const staff = home === '/staff' || home === '/admin'
  return (
    <div className="center" style={{ minHeight: '100dvh', alignContent: 'center' }} role="alert">
      {staff ? (
        <div className="stack" style={{ gap: 6 }}>
          <p className="strong">this screen stopped working.</p>
          <p className="muted" style={{ maxWidth: '34em' }}>if you were taking a payment or giving one back, look the order up first: it may have gone through.</p>
        </div>
      ) : (
        <div className="stack" style={{ gap: 6 }}>
          <p className="strong">something went wrong on our side. please start again.</p>
          <p className="strong" lang="es">algo ha fallado por nuestra parte. empieza de nuevo, por favor.</p>
        </div>
      )}
      <a className="btn big" href={home}>{staff ? (home === '/staff' ? 'staff home' : 'back office home') : <>start again · <span lang="es">empezar de nuevo</span></>}</a>
    </div>
  )
}
