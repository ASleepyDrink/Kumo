import { useState } from 'react'
import { putAway, resetProgress } from '../api.js'
import { Dialog, Icon, useOpen } from '../parts.jsx'
import { attempt, forget } from '../state.jsx'

const stale = () => ['home', 'library-', 'history', 'statuses'].forEach(forget)

/** Asks first: clearing what you've watched can't be undone. */
export function ResetDialog({ item, name, onDone, onClose }) {
  const [busy, setBusy] = useState(false)
  const anime = item.kind === 'anime'
  const reset = async (e) => {
    const box = e.currentTarget.closest('dialog')
    setBusy(true)
    const ok = await attempt(() => resetProgress(item), `Progress reset for ${name}`)
    setBusy(false)
    if (ok !== undefined) { stale(); onDone?.(); box.close() }
  }
  return (
    <Dialog title="Reset progress?" onClose={onClose}>
      <p className="note">This marks every {anime ? 'episode' : 'chapter'} of {name} as un{anime ? 'watched' : 'read'} and forgets where you stopped. It can’t be undone.</p>
      <footer><button type="button" className="btn" onClick={(e) => e.currentTarget.closest('dialog').close()}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={reset}>{busy ? 'Resetting…' : 'Reset progress'}</button></footer>
    </Dialog>
  )
}

/** What you can do with something in Continue watching, besides carrying on. */
export function ContinueMenu({ item, name, onDone, onClose }) {
  const open = useOpen()
  const [asking, setAsking] = useState(false)
  if (asking) return <ResetDialog item={item} name={name} onDone={onDone} onClose={onClose} />
  const shut = (e) => e.currentTarget.closest('dialog').close()
  const verb = item.kind === 'anime' ? 'watching' : 'reading'
  return (
    <Dialog title={name} side="sheet" onClose={onClose}>
      <button type="button" className="choice-row" onClick={async (e) => { const box = e.currentTarget.closest('dialog'); if (await attempt(() => putAway([item.key]), `Removed from Continue ${verb}`) !== undefined) { stale(); onDone(); box.close() } }}><Icon name="close" /><span>Remove from Continue {verb}<small>Keeps your progress. It comes back when you {item.kind === 'anime' ? 'watch' : 'read'} more.</small></span></button>
      <button type="button" className="choice-row" onClick={() => setAsking(true)}><Icon name="refresh" /><span>Reset progress<small>Start over from the beginning.</small></span></button>
      <button type="button" className="choice-row" onClick={(e) => { shut(e); open(item) }}><Icon name="menu" /><span>Details</span></button>
    </Dialog>
  )
}
