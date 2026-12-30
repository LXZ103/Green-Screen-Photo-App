import type { Cfg } from './types'
import { photoPromise } from './flow'
import { Icon } from '../theme/Icon'

export default function WelcomeScreen({ cfg, shareEnabled = false, onConsent, onBack }: { cfg: Cfg | null; shareEnabled?: boolean; onConsent: () => void; onBack: () => void }) {
  const venue = cfg?.settings.venueName ?? 'this venue'
  const n = cfg?.layout.photosPerSheet ?? 1
  return (
    <main className="k-screen k-welcome">
      <div className="welcome-card">
        <p className="eyebrow">welcome to {venue}</p>
        <h2>ready to become part of the exhibit?</h2>
        <ol className="how">
          <li><b>1</b><span>stand in front of the green screen</span></li>
          <li><b>2</b><span>{n > 1 ? `strike ${n} poses` : 'strike a pose'}, we take the photo</span></li>
          <li><b>3</b><span>pick your world and print it</span></li>
        </ol>
        <p className="privacy">{photoPromise(cfg?.settings ?? {}, shareEnabled)}</p>
        <div className="row">
          <button className="im-btn ghost" onClick={onBack}><Icon name="back" />back</button>
          <button className="im-btn big" onClick={onConsent}>sounds good, let's go<Icon name="next" /></button>
        </div>
      </div>
    </main>
  )
}
