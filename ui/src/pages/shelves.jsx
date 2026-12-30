import { useEffect, useRef, useState } from 'react'
import { defaultStates, sides } from '../api.js'
import { Card, Icon, Skeletons, SourceIcon } from '../parts.jsx'
import { dress, useMatches } from '../meta.jsx'
import { once, useLoad, useNav, usePrefs } from '../state.jsx'

// ---- what sources can be asked for ----

const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const filtersOf = (source) => once(`shelf-${source.id}-filters`, () => sides[source.kind].filters(source.id))

/** A filter state with the option called `name` switched on, or null if this source has none. */
function choose(filters, name, states = defaultStates(filters)) {
  for (const [i, f] of filters.entries()) {
    const put = (v) => states.map((s, j) => (j === i ? v : s))
    if (f.type === 'group') { const inner = choose(f.filters, name, states[i]); if (inner) return put(inner) }
    if ((f.type === 'check' || f.type === 'tri') && plain(f.name) === plain(name)) return put(f.type === 'check' ? true : 1)
    if (f.type === 'select') { const at = f.values.findIndex((v) => plain(v) === plain(name)); if (at >= 0) return put(at) }
  }
  return null
}

const list = (source, mode, option, page = 1) => once(`shelf-${source.id}-${mode}-${option ?? ''}-${page}`, async () => {
  const side = sides[source.kind]
  if (!option) return side.browse(source.id, mode, page)
  const filters = await filtersOf(source)
  const states = choose(filters, option)
  return states ? side.browse(source.id, 'search', 1, '', filters, states) : { items: [] }
})

const mine = navigator.language.split('-')[0]
export const chosenLangs = (prefs) => prefs.sourceLangs ?? [...new Set([mine, 'en', 'all'])]

/** Usable sources, one list per kind, your own language first. */
export function useShelfSources(kind) {
  const prefs = usePrefs()
  const kinds = kind ? [kind] : ['anime', 'manga']
  const r = useLoad('shelf-sources-' + (kind ?? 'all'), () => Promise.all(kinds.map((k) => sides[k].sources())))
  const langs = chosenLangs(prefs)
  const rank = (s) => (s.id === 'local' ? 2 : s.lang === mine ? 0 : 1)
  const lists = r.data?.map((l) => l.filter((s) => s.lang !== 'local' && (prefs.nsfw || !s.nsfw) && (s.id === 'local' || langs.includes(s.lang))).sort((a, b) => rank(a) - rank(b)))
  const any = r.data?.some((l) => l.some((s) => s.lang !== 'local'))
  const order = lists && Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i]).filter(Boolean)).flat()
  return { ...r, lists, order, any, ids: order?.map((s) => s.id).join() }
}

// ---- rows ----

/** A sideways row: swipe it, scroll it sideways, or drag it with the mouse. */
export function Row({ title, note, onTitle, children, className = '' }) {
  const box = useRef()
  const dragged = useRef(false)
  const grab = (e) => {
    dragged.current = false
    if (e.pointerType !== 'mouse' || e.button) return
    const from = e.clientX, at = box.current.scrollLeft, stop = new AbortController()
    addEventListener('pointermove', (m) => {
      if (Math.abs(m.clientX - from) > 6) dragged.current = true
      if (dragged.current) box.current.scrollLeft = at - (m.clientX - from)
    }, { signal: stop.signal })
    for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, () => stop.abort(), { signal: stop.signal })
  }
  const label = note ? <>{title}<small>{note}</small></> : title
  return (
    <section className={'shelf ' + className}>
      {title && (onTitle ? <button type="button" className="row-title link" onClick={onTitle}>{label}<span>See all<Icon name="next" /></span></button> : <h2 className="row-title">{label}</h2>)}
      <div className="shelf-body">
        <div ref={box} className="shelf-items" onPointerDown={grab} onDragStart={(e) => e.preventDefault()}
          onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.preventDefault(); e.stopPropagation() } }}>{children}</div>
      </div>
    </section>
  )
}

/** Asks a source for its list only once the row is close to being seen. */
export function SourceShelf({ source, mode = 'popular', option, title, note, onFail, onItems, skip }) {
  const nav = useNav()
  const ref = useRef()
  const [items, setItems] = useState(null)
  useEffect(() => {
    let gone = false
    setItems(null)
    const o = new IntersectionObserver((e) => {
      if (!e[0].isIntersecting) return
      o.disconnect()
      list(source, mode, option).then((r) => { if (!gone) { setItems(r.items); onItems?.(r.items.length) } }, (e) => { if (!gone) { setItems([]); onFail?.(source, e) } })
    }, { root: ref.current.closest('.page'), rootMargin: '500px' })
    o.observe(ref.current)
    return () => { gone = true; o.disconnect() }
  }, [source.id, mode, option]) // eslint-disable-line
  const shown = items?.filter((i) => !skip?.has(i.key)).slice(0, 30)
  const found = useMatches(shown)
  return (
    <div ref={ref}>
      {shown?.length !== 0 && (
        <Row title={title ?? <><SourceIcon src={source.icon} name={source.name} />{source.name}</>} note={note} onTitle={() => (source.id === 'local' ? nav.go('collection') : nav.push({ page: 'source', source }))}>
          {!shown ? <Skeletons n={8} /> : shown.map((i) => <Card key={i.key} item={dress(i, found[i.key])} />)}
        </Row>
      )}
    </div>
  )
}

export const Failed = ({ failed }) => {
  const nav = useNav()
  return failed.length > 0 && (
    <section className="failed-sources">
      <h2>These sources didn’t load</h2>
      {failed.map(({ s, error }) => <button key={s.id} type="button" onClick={() => nav.push({ page: 'source', source: s })}><strong>{s.name}</strong><small>{error.message}</small></button>)}
    </section>
  )
}
export const useFailed = () => {
  const [failed, set] = useState([])
  return [failed, (s, error) => set((l) => (l.some((x) => x.s.id === s.id) ? l : [...l, { s, error }]))]
}
