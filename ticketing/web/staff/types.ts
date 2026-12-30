import type { ComponentType, LazyExoticComponent } from 'react'
import type { Me, Role, StaffRun } from '../../shared/api-staff'
import type { IconName } from '../ui/kit'

/** what every staff area is handed: who is signed in, the exhibition they are working on, and the way back to the staff home */
export interface StaffAreaProps { me: Me; run: StaffRun; onExit: () => void; /** the rest of the address after the area's own part, e.g. "/ord_123" */ rest: string }
export interface StaffArea { path: string; label: string; hint: string; icon: IconName; min: Role; component: LazyExoticComponent<ComponentType<StaffAreaProps>> }
