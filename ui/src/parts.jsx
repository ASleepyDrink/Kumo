import { formatName, nameOf, when } from './meta.jsx'
import { useEffect, useRef, useState } from 'react'
import { useNav, usePrefs } from './state.jsx'

const PATHS = {
  more: 'M5.500 12h.01M12 12h.01M18.500 12h.01',
  star: 'M12 4l2.400 5.200 5.600.7-4.200 3.800 1.200 5.600-5-2.900-5 2.900 1.200-5.600L4 9.900l5.600-.7z', pin: 'M9 4h6l-1 6 3.500 3.500h-11L10 10zM12 13.500V20', trash: 'M5 7h14M10 4h4M7 7l1 13h8l1-13',
  calendar: 'M4 6h16v14H4zM4 10.500h16M8 3.500V7M16 3.500V7',
  web2: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3.500 6 3.500 9s-.5 6-3.500 9c-3-3-3.500-6-3.500-9s.5-6 3.500-9',
  menu: 'M4 7h16M4 12h11M4 17h16', film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 12h16', spark: 'M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z', folder: 'M3 6h6l2 2h10v11H3z', grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', book: 'M12 6c-2-1.500-5-2-8-1.500v13c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500v-13c-3-.5-6 0-8 1.500zM12 6v13',
  home: 'M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z', library: 'M5 4h4v16H5zM11 4h4v16h-4zM17.2 5l3.3-.8L23 19l-3.4.8z',
  browse: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z', history: 'M12 4a8 8 0 1 1-7.4 5M4 4v5h5M12 8v4.5l3 2',
  extensions: 'M9 4.5a2 2 0 1 1 4 0V6h5v5h-1.500a2 2 0 1 0 0 4H18v5H6v-5H4.500a2 2 0 1 1 0-4H6V6h3z', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  bell: 'M6 16.500V11a6 6 0 1 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4', person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20.500a7.500 6.500 0 0 1 15 0z',
  search: 'M10.5 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 20 20', back: 'M14.500 5 8 12l6.500 7', next: 'M9.500 5 16 12l-6.500 7',
  close: 'M6 6l12 12M18 6 6 18', refresh: 'M19 12a7 7 0 1 1-2-4.900M19 4v4.500h-4.500', check: 'M5 12.500 10 17.500 19 7', plus: 'M12 5v14M5 12h14', filter: 'M4 6h16M7 12h10M10 18h4',
  play: 'M8 5v14l11-7z', pause: 'M8 5v14M16 5v14', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', skip: 'M6 5v14l9-7zM18 5v14', list: 'M4 6h16M4 12h16M4 18h16', gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  volume: 'M4 10v4h3.500L12 18V6L7.500 10zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11', mute: 'M4 10v4h3.500L12 18V6L7.500 10zM16 10l4 4M20 10l-4 4', cc: 'M3 6h18v12H3zM10 10.500a2 2 0 1 0 0 3M17 10.500a2 2 0 1 0 0 3', web: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', pip: 'M3 5h18v14H3zM12 12h7v5h-7z',
}
export const Icon = ({ name, fill }) => (
  <svg className="icon" viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
)

export const IconButton = ({ icon, label, fill, className = '', ...rest }) => (
  <button type="button" className={'icon-btn ' + className} aria-label={label} title={label} {...rest}><Icon name={icon} fill={fill} /></button>
)

export function Tabs({ value, options, onChange, label }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  )
}

/** A cover that fades in, and falls back to the title when the image can't be loaded. */
export function Cover({ src, title }) {
  // Kept per address: a cached picture can finish loading before any reset would run.
  const [done, setDone] = useState({})
  const state = done.src === src ? done.how : 'loading'
  const set = (how) => setDone({ src, how })
  return (
    <div className={'cover ' + (src ? state : 'failed')}>
      {src && <img src={src} alt="" loading="lazy" decoding="async" onLoad={() => set('ready')} onError={() => set('failed')} />}
      {(!src || state === 'failed') && <span>{title}</span>}
    </div>
  )
}

export function SourceIcon({ src, name }) {
  const [bad, set] = useState(false)
  return src && !bad ? <img className="src-icon" src={src} alt="" loading="lazy" onError={() => set(true)} /> : <span className="src-icon">{name?.[0]}</span>
}

/** Which app's extensions a kind of title comes from. */
export const appOf = (kind) => (kind === 'manga' ? 'Mihon' : 'Aniyomi')

export const Score = ({ value }) => (value > 0 ? <b className="score" title="Average score on AniList"><Icon name="star" fill />{(value / 10).toFixed(1)}</b> : null)

export function useOpen() {
  const nav = useNav()
  return (c) => nav.push({ page: 'entry', kind: c.kind, media: c.media, item: c.source || c.id ? c : null, title: c.title, cover: c.cover })
}

export function Card({ item, badge, progress, hint, onClick }) {
  const open = useOpen()
  const m = item.media
  const { titles } = usePrefs()
  const name = m ? nameOf(m, titles) : item.title
  return (
    <button type="button" className="card" onClick={onClick ?? (() => open(item))} title={hint ? `${name}, ${hint}` : name}>
      <div className="poster"><Cover src={item.cover} title={name} />
        <span className="card-more"><Icon name={item.kind === 'manga' ? 'book' : 'play'} fill={item.kind !== 'manga'} />{m && <><small>{[formatName(m), m.episodes && `${m.episodes} ep`, m.chapters && `${m.chapters} ch`].filter(Boolean).join(' · ')}</small><small>{m.genres?.slice(0, 3).join(', ')}</small></>}</span>
        {m?.score > 0 && <Score value={m.score} />}{progress > 0 && <span className="bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></span>}</div>
      {badge > 0 && <b className="badge">{badge}</b>}
      {item.inLibrary && badge === undefined && <b className="badge owned"><Icon name="check" /></b>}
      <span className="card-title">{name}</span>
      {m && when(m) && <small className="card-when">{when(m)}</small>}
    </button>
  )
}

export const Skeletons = ({ n = 12 }) => Array.from({ length: n }, (_, i) => <div key={i} className="card skeleton"><div className="cover" /></div>)

export const Spinner = ({ label }) => <div className="spinner" role="status"><i />{label && <span>{label}</span>}</div>

export const Problem = ({ error, retry }) => (
  <div className="empty"><h2>That didn’t load</h2><p>{error.message}</p>{retry && <button type="button" className="btn" onClick={() => retry()}>Try again</button>}</div>
)

export const Empty = ({ title, children }) => <div className="empty"><h2>{title}</h2>{children}</div>

export function Dialog({ title, onClose, children, side }) {
  const ref = useRef()
  useEffect(() => { ref.current.showModal() }, [])
  return (
    <dialog ref={ref} className={side === true ? 'side' : side || ''} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="dialog-body">
        <header><h2>{title}</h2><IconButton icon="close" label="Close" onClick={() => ref.current.close()} /></header>
        {children}
      </div>
    </dialog>
  )
}

export function Toggle({ checked, onChange, children, note, disabled }) {
  return (
    <label className="setting">
      <span>{children}{note && <small>{note}</small>}</span>
      <input type="checkbox" role="switch" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

const LANGS = new Intl.DisplayNames(['en'], { type: 'language' })
export const langName = (code) => {
  if (!code || code === 'all' || code === 'other') return 'Multiple languages'
  if (code === 'local') return 'On this computer'
  try { return LANGS.of(code) } catch { return code }
}

export const ago = (t) => {
  const s = (Date.now() - t) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return s < 604800 ? `${Math.floor(s / 86400)} d ago` : new Date(t).toLocaleDateString()
}
export const day = (t) => (t > 0 ? new Date(+t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '')
export const clock = (s) => {
  s = Math.max(0, Math.floor(s || 0))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`
}
