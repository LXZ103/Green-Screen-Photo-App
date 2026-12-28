import { lazy } from 'react'
import type { AdminPage } from './types'

/** the back office's own pages: today, orders, exhibitions and runs, staff, devices, emails, activity, settings. The first one is what /admin shows. */
export const ADMIN_PAGES: AdminPage[] = [
  { path: 'today', label: 'today', group: 'overview', icon: 'home', component: lazy(() => import('./overview/today')) },
  { path: 'orders', label: 'orders', group: 'sales', icon: 'ticket', component: lazy(() => import('./orders/index')) },
  { path: 'exhibitions', label: 'exhibitions', group: 'setup', icon: 'star', component: lazy(() => import('./setup/exhibitions')) },
  { path: 'venues', label: 'venues', group: 'setup', icon: 'building', component: lazy(() => import('./setup/venues')) },
  { path: 'runs', label: 'runs', group: 'setup', icon: 'calendar', component: lazy(() => import('./setup/runs')) },
  { path: 'settings', label: 'settings', group: 'setup', icon: 'settings', component: lazy(() => import('./setup/settings')) },
  { path: 'staff', label: 'staff', group: 'people', icon: 'users', min: 'owner', component: lazy(() => import('./people/staff')) },
  { path: 'devices', label: 'devices', group: 'people', icon: 'camera', component: lazy(() => import('./people/devices')) },
  { path: 'emails', label: 'emails', group: 'people', icon: 'mail', component: lazy(() => import('./people/emails')) },
  { path: 'activity', label: 'activity', group: 'people', icon: 'list', component: lazy(() => import('./people/activity')) },
]
