import { lazy, type ComponentType } from 'react'
import type { AdminPage, AdminPageProps } from '../types'

/** each page is loaded when it is first opened, and sits in the same block as the pages in ops, whose parts and styles it is built from */
const page = (load: () => Promise<{ default: ComponentType<AdminPageProps> }>) => lazy(async () => {
  const Page = (await load()).default
  return { default: (props: AdminPageProps) => <div className="admin-ops"><Page {...props} /></div> }
})

/** back-office pages that live in web/admin/marketing. The first one's address starts like the reports' and is longer, so it wins over them. */
export const MARKETING_PAGES: AdminPage[] = [
  { path: 'reports/sources', label: 'where sales came from', group: 'marketing', icon: 'chart', component: page(() => import('./sources')) },
  { path: 'links', label: 'links and qr codes', group: 'marketing', icon: 'tag', component: page(() => import('./links')) },
  { path: 'fever', label: 'fever', group: 'marketing', icon: 'ticket', component: page(() => import('./fever')) },
  { path: 'news', label: 'news and waiting lists', group: 'marketing', icon: 'mail', component: page(() => import('./news')) },
  { path: 'trackers', label: 'ad trackers', group: 'marketing', icon: 'globe', component: page(() => import('./trackers')) },
]
