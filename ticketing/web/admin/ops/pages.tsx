import { lazy, type ComponentType } from 'react'
import type { AdminPage, AdminPageProps } from '../types'

/** each page is loaded when it is first opened, and sits in a block of its own so ops.css can tell when one of them is showing */
const page = (load: () => Promise<{ default: ComponentType<AdminPageProps> }>) => lazy(async () => {
  const Page = (await load()).default
  return { default: (props: AdminPageProps) => <div className="admin-ops"><Page {...props} /></div> }
})

/** back-office pages that live in web/admin/ops: all shows, reports, gift vouchers, groups, partner sellers */
export const OPS_PAGES: AdminPage[] = [
  { path: 'shows', label: 'all shows', group: 'overview', icon: 'list', component: page(() => import('./shows')) },
  { path: 'reports', label: 'reports', group: 'overview', icon: 'chart', component: page(() => import('./reports')) },
  { path: 'vouchers', label: 'gift vouchers', group: 'sales', icon: 'gift', component: page(() => import('./vouchers')) },
  { path: 'groups', label: 'groups and schools', group: 'sales', icon: 'users', component: page(() => import('./groups')) },
  { path: 'partners', label: 'partner sellers', group: 'sales', icon: 'building', component: page(() => import('./partners')) },
]
