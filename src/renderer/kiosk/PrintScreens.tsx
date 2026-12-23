import Wordmark from './Wordmark'
import { printProgress, type PrintStage } from './flow'

export type { PrintStage }

export function PrintingScreen({ error, copies, stage, onRetry, onBack }: { error?: string; copies: number; stage: PrintStage; onRetry: () => void; onBack: () => void }) {
  if (error) {
    return (
      <main className="k-screen k-printing">
        <div className="print-card">
          <div className="oops">!</div>
          <h2>our printer needs a moment</h2>
          <p>your photo is safe. try again, or ask a team member to help.</p>
          <p className="ask">for our team: {error}</p>
          <div className="row">
            <button className="im-btn ghost" onClick={onBack}>back to my print</button>
            <button className="im-btn big" onClick={onRetry}>try again</button>
          </div>
        </div>
      </main>
    )
  }
  const p = printProgress(stage, copies)
  return (
    <main className="k-screen k-printing">
      <div className="print-card" role="status" aria-live="polite">
        <div className="printer-anim" aria-hidden="true"><i /><i /><i /></div>
        <h2>{p.title}</h2>
        {/* three real steps, not a guessed percentage: sent, printing, in the tray. the lit ones have happened */}
        <ol className="print-steps" aria-hidden="true">
          <li className={p.step >= 1 ? (p.step === 1 ? 'now' : 'done') : ''}><i />sent</li>
          <li className={p.step >= 2 ? 'now' : ''}><i />printing</li>
          <li><i />in the tray</li>
        </ol>
        <p>{p.text}</p>
      </div>
    </main>
  )
}

export function ThanksScreen({ venue, seconds, paper = true, onDone }: { venue?: string; seconds: number; paper?: boolean; onDone: () => void }) {
  return (
    <main className="k-screen k-thanks" onPointerDown={onDone}>
      <Wordmark size={110} />
      <h1>you're part of the story now</h1>
      {/* no printer on this booth: the photo was saved, so nobody is sent to an empty tray */}
      <p>{paper ? 'grab your print from the tray' : 'your photo is saved. a team member has it for you'}{venue ? `, and thank you for visiting ${venue}` : ''}.</p>
      <div className="thanks-timer"><div style={{ animationDuration: `${seconds}s` }} /></div>
      <button className="im-btn big" onClick={onDone}>done</button>
    </main>
  )
}
