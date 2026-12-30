import { useState } from 'react'
import { sides } from '../api.js'
import { Cover, Empty, Icon, Problem, useOpen } from '../parts.jsx'
import { attempt, forget, toast, usePrefs } from '../state.jsx'
import { img, nameOf, useMatches } from '../meta.jsx'
import { settled } from '../standing.js'
import { both, useFresh } from './library.jsx'
import { Failed, SourceShelf, useFailed, useShelfSources } from './shelves.jsx'

/** What's unread or unwatched in the library, then what each source has just put out. */
export function Updates({ active }) {
  const { kind, titles } = usePrefs()
  const open = useOpen()
  const { data, error, reload } = useFresh('home-library', () => both('library'), active)
  const { order } = useShelfSources(kind)
  const [failed, fail] = useFailed()
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const items = (data ?? []).filter((x) => x.kind === kind && x.left > 0 && !settled(x)).sort((a, b) => b.lastAt - a.lastAt || b.addedAt - a.addedAt)
  const found = useMatches(items)
  const unit = kind === 'anime' ? 'episode' : 'chapter'
  const check = async () => {
    setBusy(true)
    const r = await attempt(() => sides[kind].refreshLibrary())
    setBusy(false)
    if (r === undefined) return
    toast(r.failed ? `Checked for updates. ${r.failed} couldn’t be reached.` : 'Your library is up to date')
    forget('library-'); forget('home'); reload()
  }
  const usable = (order ?? []).filter((s) => s.latest && s.id !== 'local')
  return (
    <>
      <div className="head"><h1>Updates</h1><span className="gap" /><button type="button" className="btn" disabled={busy} onClick={check}><span className={busy ? 'spin' : ''}><Icon name="refresh" /></span>{busy ? 'Checking…' : 'Check library'}</button></div>
      {error && <Problem error={error} retry={reload} />}
      {data && !items.length && <p className="note lead">Nothing new in your library. New {unit}s of titles you add show up here.</p>}
      {items.length > 0 && <div className="wait-grid">{items.slice(0, all ? undefined : 12).map((x) => (
        <button key={x.key} type="button" className="wait" onClick={() => open(x)}><Cover src={img(found[x.key]?.cover) ?? x.cover} title="" /><span><strong>{found[x.key] ? nameOf(found[x.key], titles) : x.title}</strong><small>{x.left} {unit}{x.left === 1 ? '' : 's'} left</small></span></button>
      ))}</div>}
      {items.length > 12 && !all && <button type="button" className="btn more" onClick={() => setAll(true)}>Show all {items.length}</button>}
      {usable.length > 0 && <h2 className="section-title over">Just added to your sources</h2>}
      {usable.map((s) => <SourceShelf key={s.id} source={s} mode="latest" onFail={fail} />)}
      {order && !usable.length && !items.length && <Empty title="No sources to check yet"><p>Install an extension to see what it has just released.</p></Empty>}
      <Failed failed={failed.filter((f) => f.s.kind === kind)} />
    </>
  )
}
