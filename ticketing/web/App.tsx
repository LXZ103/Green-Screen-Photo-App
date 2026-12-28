import { lazy, Suspense } from 'react'
import { usePath } from './lib/router'
import { Loading, ToastHost } from './ui/kit'

// Four apps behind one address: the store guests buy from, the staff screens, the back office and the self-serve kiosk.
// Each is loaded only when someone goes there, so a guest's phone never downloads the back office.
const Store = lazy(() => import('./store/index'))
const Staff = lazy(() => import('./staff/index'))
const Admin = lazy(() => import('./admin/index'))
const Kiosk = lazy(() => import('./kiosk/index'))

export function App() {
  const path = usePath()
  const Area = path === '/staff' || path.startsWith('/staff/') ? Staff : path === '/admin' || path.startsWith('/admin/') ? Admin : path === '/kiosk' || path.startsWith('/kiosk/') ? Kiosk : Store
  return (
    <ToastHost>
      <Suspense fallback={<Loading />}><Area /></Suspense>
    </ToastHost>
  )
}
