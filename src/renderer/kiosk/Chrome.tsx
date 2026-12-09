import type { ReactNode } from 'react'
import Wordmark from './Wordmark'
import { Icon } from '../theme/Icon'
import type { Screen } from './flow'

/** the four things a guest does, in order; printing and sharing both count as the last step */
const STEPS: { label: string; screens: Screen[] }[] = [
  { label: 'pose', screens: ['pose'] },
  { label: 'check', screens: ['review'] },
  { label: 'world', screens: ['scenes'] },
  { label: 'print', screens: ['preview', 'printing', 'share'] }
]
const stepIndex = (s: Screen) => (s === 'welcome' ? -1 : s === 'thanks' ? STEPS.length : STEPS.findIndex(x => x.screens.includes(s)))

/** Header: wordmark, the step the guest is on, start over. */
export function Header({ screen, onStartOver }: { screen: Screen; onStartOver: () => void }) {
  const cur = stepIndex(screen)
  return (
    <header className="k-header">
      <Wordmark size={34} />
      <ol className="k-steps" aria-label="your progress">
        {STEPS.map((st, i) => (
          <li key={st.label} className={i < cur ? 'done' : i === cur ? 'on' : ''} aria-current={i === cur ? 'step' : undefined}>
            <i>{i < cur ? <Icon name="check" size={16} /> : i + 1}</i>
            <span>{st.label}</span>
          </li>
        ))}
      </ol>
      {screen !== 'thanks' && screen !== 'printing' && screen !== 'share'
        ? <button className="k-link" onClick={onStartOver}><Icon name="retake" size={20} />start over</button>
        : <span className="k-link-spacer" />}
    </header>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="k-spin-wrap">
      <div className="k-spin" />
      {label && <p>{label}</p>}
    </div>
  )
}

export function Screen({ name, children }: { name: string; children: ReactNode }) {
  return <main className={`k-screen k-${name}`} key={name}>{children}</main>
}
