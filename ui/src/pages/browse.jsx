import { useCallback, useEffect, useRef, useState } from 'react'
import { defaultStates, sides } from '../api.js'
import { dress, useMatches } from '../meta.jsx'
import { Card, Dialog, Empty, Icon, IconButton, Problem, Skeletons, SourceIcon, Spinner, Tabs, Toggle, appOf, langName } from '../parts.jsx'
import { usePins } from '../sidebar.jsx'
import { Row, chosenLangs } from './shelves.jsx'
import { attempt, env, forget, useLoad, useNav, usePrefs } from '../state.jsx'

const useSources = () => {
  const { kind, nsfw } = usePrefs()
  const r = useLoad('sources-' + kind, () => sides[kind].sources())
  return { ...r, kind, data: r.data?.filter((s) => s.id !== 'local' && (nsfw || !s.nsfw)) }
}

export function Browse() {
  const nav = useNav()
  const { data, error, reload, kind } = useSources()
  const pins = usePins(kind)
  const groups = Map.groupBy(data ?? [], (s) => s.lang)
  // Your own language first, then sources that cover several.
  const mine = navigator.language.split('-')[0]
  const rank = (l) => (l === mine ? 0 : l === 'all' ? 1 : l === 'local' ? 3 : 2)
  const order = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || langName(a).localeCompare(langName(b)))
  const real = data?.filter((s) => s.lang !== 'local')
  return (
    <>
      <div className="head"><h1>{appOf(kind)} sources</h1><span className="gap" />{!env.remote && <button type="button" className="btn" onClick={() => nav.go('extensions')}><Icon name="extensions" />Get more</button>}</div>
      {real?.length > 0 && <p className="note lead">Pin the ones you use most to keep them in the sidebar.</p>}
      {error && <Problem error={error} retry={reload} />}
      {data && !real.length && <Empty title={`No ${kind} sources yet`}><p>Install a {kind === 'manga' ? 'Mihon' : 'Aniyomi'} extension to add one.</p><button type="button" className="btn primary" onClick={() => nav.go('extensions')}>Open extensions</button></Empty>}
      {real?.length > 0 && order.map((l) => (
        <section key={l}>
          <h2 className="row-title">{langName(l)}</h2>
          <div className="sources">
            {groups.get(l).map((s) => (
              <div key={s.id} className="source"><button type="button" onClick={() => nav.push({ page: 'source', source: s })}><SourceIcon src={s.icon} name={s.name} /><strong>{s.name}</strong></button>
                <IconButton icon="pin" fill={pins.has(s.id)} label={pins.has(s.id) ? `Unpin ${s.name}` : `Pin ${s.name}`} aria-pressed={pins.has(s.id)} onClick={() => pins.toggle(s.id)} /></div>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}

/** Endless results: pages load as the end of the list comes into view. */
function Results({ load, id }) {
  const [state, set] = useState({ items: [], page: 0, more: true, busy: false, error: null })
  const run = useRef(0), end = useRef(), now = useRef(state)
  now.current = state
  const next = useCallback(async () => {
    const s = now.current
    if (s.busy || !s.more) return
    const mine = run.current
    set((p) => ({ ...p, busy: true, error: null }))
    now.current = { ...s, busy: true }
    try {
      const r = await load(s.page + 1)
      if (mine !== run.current) return
      set((p) => {
        const have = new Set(p.items.map((i) => i.key))
        const fresh = r.items.filter((i) => !have.has(i.key) && have.add(i.key))
        // Some sources claim more pages forever and repeat the last one.
        return { items: [...p.items, ...fresh], page: p.page + 1, more: r.hasNext && fresh.length > 0, busy: false, error: null }
      })
    } catch (error) { if (mine === run.current) set((p) => ({ ...p, busy: false, error })) }
  }, [id]) // eslint-disable-line
  useEffect(() => {
    run.current++
    now.current = { items: [], page: 0, more: true, busy: false, error: null }
    set(now.current)
    next()
  }, [next])
  useEffect(() => {
    if (state.busy || state.error || !state.more || !state.page) return
    const o = new IntersectionObserver((e) => e[0].isIntersecting && next(), { rootMargin: '600px' })
    o.observe(end.current)
    return () => o.disconnect()
  }, [state, next])
  const found = useMatches(state.items)
  if (state.error && !state.items.length) return <Problem error={state.error} retry={next} />
  return (
    <>
      <div className="grid">{state.items.map((i) => <Card key={i.key} item={dress(i, found[i.key])} />)}{state.busy && !state.items.length && <Skeletons n={18} />}</div>
      {!state.busy && !state.items.length && <Empty title="No results" />}
      {state.busy && state.items.length > 0 && <Spinner />}
      {state.error && state.items.length > 0 && <Problem error={state.error} retry={next} />}
      <div ref={end} />
    </>
  )
}

export function Source({ source, query: first = '' }) {
  const side = sides[source.kind]
  const pins = usePins(source.kind)
  const [mode, setMode] = useState(first ? 'search' : 'popular')
  const [text, setText] = useState(first)
  const [query, setQuery] = useState(first)
  const [applied, setApplied] = useState(null)
  const [open, setOpen] = useState(null)
  const id = JSON.stringify([source.id, mode, query, applied?.states])
  const load = (page) => side.browse(source.id, mode, page, query, applied?.filters, applied?.states)
  const submit = (e) => { e.preventDefault(); setQuery(text.trim()); setMode(text.trim() || applied ? 'search' : 'popular') }
  const tabs = [['popular', 'Popular'], ...(source.latest ? [['latest', 'Latest']] : []), ...(mode === 'search' ? [['search', 'Results']] : [])]
  return (
    <>
      <div className="head">
        <SourceIcon src={source.icon} name={source.name} /><div className="source-name"><h1>{source.name}</h1><small>{appOf(source.kind)} · {langName(source.lang)}</small></div>
        <Tabs label="List" value={mode} options={tabs} onChange={setMode} />
        <span className="gap" />
        <form onSubmit={submit}><input className="field" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search this source" aria-label="Search this source" /></form>
        <button type="button" className="btn" aria-pressed={!!applied} onClick={() => setOpen('filters')}><Icon name="filter" />Filters</button>
        {source.id !== 'local' && <IconButton icon="pin" fill={pins.has(source.id)} label={pins.has(source.id) ? 'Unpin from sidebar' : 'Pin to sidebar'} aria-pressed={pins.has(source.id)} onClick={() => pins.toggle(source.id)} />}
        {source.configurable && !env.remote && <IconButton icon="gear" label="Source settings" onClick={() => setOpen('prefs')} />}
      </div>
      <Results key={id} id={id} load={load} />
      {open === 'filters' && <Filters side={side} source={source} applied={applied} onClose={() => setOpen(null)} onApply={(f) => { setApplied(f); setMode(f || query ? 'search' : 'popular') }} />}
      {open === 'prefs' && <SourcePrefs side={side} source={source} onClose={() => setOpen(null)} />}
    </>
  )
}

function Filters({ side, source, applied, onApply, onClose }) {
  const { data, error, reload } = useLoad('filters-' + source.id, () => side.filters(source.id))
  const [states, set] = useState(applied?.states)
  const value = states ?? (data && defaultStates(data))
  const finish = (e, f) => { onApply(f); e.currentTarget.closest('dialog').close() }
  return (
    <Dialog side title="Filters" onClose={onClose}>
      {error && <Problem error={error} retry={reload} />}
      {!data && !error && <Spinner />}
      {data && !data.length && <p>This source has no filters.</p>}
      {data?.length > 0 && <>
        <div className="filters"><FilterList filters={data} states={value} onChange={set} /></div>
        <footer><button type="button" className="btn" onClick={(e) => finish(e, null)}>Reset</button><button type="button" className="btn primary" onClick={(e) => finish(e, { filters: data, states: value })}>Apply</button></footer>
      </>}
    </Dialog>
  )
}

const FilterList = ({ filters, states, onChange }) => filters.map((f, i) => {
  const change = (v) => onChange(states.map((s, j) => (j === i ? v : s)))
  const s = states[i]
  switch (f.type) {
    case 'header': return <p key={i} className="note">{f.name}</p>
    case 'separator': return <hr key={i} />
    case 'text': return <label key={i} className="stack">{f.name}<input className="field" value={s ?? ''} onChange={(e) => change(e.target.value)} /></label>
    case 'select': return <label key={i} className="stack">{f.name}<select className="field" value={s} onChange={(e) => change(+e.target.value)}>{f.values.map((v, j) => <option key={j} value={j}>{v}</option>)}</select></label>
    case 'check': return <label key={i} className="tick"><input type="checkbox" checked={!!s} onChange={(e) => change(e.target.checked)} />{f.name}</label>
    case 'tri': return <button key={i} type="button" className={'tri s' + s} aria-label={`${f.name}: ${['any', 'include', 'exclude'][s]}`} onClick={() => change((s + 1) % 3)}><i>{s === 1 ? <Icon name="check" /> : s === 2 ? <Icon name="close" /> : null}</i>{f.name}</button>
    case 'sort': return (
      <label key={i} className="stack">{f.name}<span className="pair">
        <select className="field" value={s?.index ?? -1} onChange={(e) => change({ index: +e.target.value, ascending: s?.ascending ?? false })}>{!s && <option value={-1}>Default</option>}{f.values.map((v, j) => <option key={j} value={j}>{v}</option>)}</select>
        {s && <button type="button" className="btn" onClick={() => change({ ...s, ascending: !s.ascending })}>{s.ascending ? 'Ascending' : 'Descending'}</button>}
      </span></label>
    )
    case 'group': return <details key={i}><summary>{f.name}</summary><FilterList filters={f.filters} states={s} onChange={change} /></details>
    default: return null
  }
})

export function SourcePrefs({ side, source, onClose }) {
  const { data, error, reload } = useLoad('prefs-' + source.id, () => side.prefs(source.id))
  const save = async (p, v) => {
    await attempt(() => side.setPref(source.id, p, v))
    forget('shelf-' + source.id)
    await reload()
    // Some extensions sign in or fetch choices in the background after a change.
    setTimeout(reload, 1500)
  }
  return (
    <Dialog side title={source.name} onClose={onClose}>
      {error && <Problem error={error} retry={reload} />}
      {!data && !error && <Spinner />}
      <div className="filters">
        {data?.filter((p) => p.visible).map((p) => {
          const about = p.summary && <small>{p.summary}</small>
          const key = p.position + JSON.stringify(p.value)
          if (p.type === 'switch' || p.type === 'check') return <Toggle key={key} checked={p.value} disabled={!p.enabled} note={p.summary} onChange={(v) => save(p, v)}>{p.title}</Toggle>
          if (p.type === 'list') return <label key={key} className="stack">{p.title}{about}<select className="field" disabled={!p.enabled} value={p.value ?? ''} onChange={(e) => save(p, e.target.value)}>{!p.values?.includes(p.value) && <option value={p.value ?? ''}>Choose…</option>}{p.entries?.map((t, i) => <option key={i} value={p.values[i]}>{t}</option>)}</select></label>
          if (p.type === 'multi') return <fieldset key={key} disabled={!p.enabled}><legend>{p.title}</legend>{about}{p.entries?.map((t, i) => <label key={i} className="tick"><input type="checkbox" checked={!!p.value?.includes(p.values[i])} onChange={(e) => save(p, e.target.checked ? [...(p.value ?? []), p.values[i]] : p.value.filter((v) => v !== p.values[i]))} />{t}</label>)}</fieldset>
          if (p.type === 'text') return <label key={key} className="stack">{p.title}{about}<input className="field" type={/password|token|api key/i.test(p.title) ? 'password' : 'text'} disabled={!p.enabled} defaultValue={p.value ?? ''} onBlur={(e) => e.target.value !== (p.value ?? '') && save(p, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} /></label>
          return <div key={key} className="stack">{p.title}{about}</div>
        })}
      </div>
    </Dialog>
  )
}

export function SourceSearch({ query }) {
  const nav = useNav()
  const prefs = usePrefs(), { nsfw, kind } = prefs
  const { data, error, reload } = useLoad('shelf-sources-all', () => Promise.all([sides.anime.sources(), sides.manga.sources()]))
  // One language per extension keeps a multi-language source from filling the page.
  const usable = data?.map((l) => l.filter((s) => s.lang !== 'local' && (nsfw || !s.nsfw) && chosenLangs(prefs).includes(s.lang)))
  return (
    <>
      {error && <Problem error={error} retry={reload} />}
      {usable && !usable.flat().length && <Empty title="No sources to search"><button type="button" className="btn primary" onClick={() => nav.go('extensions')}>Open extensions</button></Empty>}
      {usable?.flat().sort((a, b) => (b.kind === kind) - (a.kind === kind)).map((s) => <SearchRow key={s.id + query} source={s} query={query} />)}
    </>
  )
}

function SearchRow({ source, query }) {
  const nav = useNav()
  const { data, error } = useLoad(`search-${source.id}-${query}`, () => sides[source.kind].browse(source.id, 'search', 1, query))
  const see = () => nav.push({ page: 'source', source, query })
  const title = <><SourceIcon src={source.icon} name={source.name} />{source.name}<small>{source.kind === 'anime' ? 'Watch' : 'Read'}</small></>
  const found = useMatches(data?.items)
  if (error || data?.items.length === 0) return <section><button type="button" className="row-title link" onClick={see}>{title}</button><p className="note">{error?.message ?? 'No results'}</p></section>
  return <Row title={title} onTitle={see}>{data ? data.items.map((i) => <Card key={i.key} item={dress(i, found[i.key])} />) : <Skeletons n={9} />}</Row>
}
