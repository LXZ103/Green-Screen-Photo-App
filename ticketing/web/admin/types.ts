import type { ComponentType, LazyExoticComponent } from 'react'
import type { Me, Role } from '../../shared/api-staff'
import type { IconName } from '../ui/kit'

/** what every back-office page is handed */
export interface AdminPageProps { me: Me; /** the rest of the address after the page's own part, e.g. "/run_123/tickets"; empty on the page itself */ rest: string }
export interface AdminPage {
  /** the page lives at /admin/<path> and everything below it */
  path: string
  label: string
  group: 'overview' | 'sales' | 'marketing' | 'setup' | 'people'
  icon?: IconName
  /** who may see it; managers by default */
  min?: Role
  component: LazyExoticComponent<ComponentType<AdminPageProps>> | ComponentType<AdminPageProps>
}
