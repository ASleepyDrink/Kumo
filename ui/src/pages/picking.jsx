import { useEffect, useRef, useState } from 'react'
import { Icon } from '../parts.jsx'

/** Which page of a list is showing. It follows `home` (where you're up to) until you turn a page yourself. */
export function usePages(home, active = true) {
  const follow = useRef(true)
  const [page, set] = useState(home)
  useEffect(() => { if (active) follow.current = true }, [active])
  useEffect(() => { if (follow.current) set(home) }, [home, active])
  return { page, go: (p) => { follow.current = false; set(p) }, stay: () => { follow.current = false } }
}

/** Previous, the pages around this one, next; long lists also get a menu to jump with. `ranges` names each page. */
export function Pager({ page, ranges, onPage, noun }) {
  const n = ranges.length
  if (n < 2) return null
  const near = [...new Set([0, page - 1, page, page + 1, n - 1])].filter((p) => p >= 0 && p < n)
  return (
    <nav className="pager" aria-label={`${noun} pages`}>
      <button type="button" className="btn" disabled={page === 0} onClick={() => onPage(page - 1)}><Icon name="back" /><span>Previous</span></button>
      <div>{near.map((p, i) => <span key={p}>{i > 0 && p - near[i - 1] > 1 && <i>…</i>}<button type="button" aria-current={p === page ? 'page' : undefined} aria-label={`Page ${p + 1}`} onClick={() => onPage(p)}>{p + 1}</button></span>)}</div>
      {n > 5 && <select className="field" aria-label="Go to page" value={page} onChange={(e) => onPage(+e.target.value)}>{ranges.map((r, i) => <option key={i} value={i}>{r}</option>)}</select>}
      <button type="button" className="btn" disabled={page === n - 1} onClick={() => onPage(page + 1)}><span>Next</span><Icon name="next" /></button>
    </nav>
  )
}

/** Choosing several things at once. `order` is every key as shown, so Shift can fill in a range. */
export function usePicks(order) {
  const [set, change] = useState(null)
  const last = useRef(null)
  return {
    on: !!set, set: set ?? new Set(), size: set?.size ?? 0,
    start: () => { last.current = null; change(new Set()) }, stop: () => change(null),
    add: (keys) => change((s) => new Set([...(s ?? []), ...keys])),
    replace: (keys) => change(new Set(keys)),
    toggle: (key, shift) => {
      const from = order.indexOf(last.current), to = order.indexOf(key)
      last.current = key
      change((s) => {
        const next = new Set(s ?? [])
        if (shift && from >= 0) order.slice(Math.min(from, to), Math.max(from, to) + 1).forEach((k) => next.add(k))
        else next.has(key) ? next.delete(key) : next.add(key)
        return next
      })
    },
  }
}

/** What to do with everything that's ticked. It stays in view while you scroll. */
export const PickBar = ({ picks, children }) => (
  <div className="pick-bar" role="toolbar" aria-label="Selected items">
    <strong aria-live="polite">{picks.size ? `${picks.size} selected` : 'Tap to select'}</strong>
    {children}
    <button type="button" className="btn" onClick={picks.stop}>Done</button>
  </div>
)
export const Tick = ({ on }) => <i className={'pick' + (on ? ' on' : '')} aria-hidden="true">{on && <Icon name="check" />}</i>
