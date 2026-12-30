import { useEffect, useState } from 'react'
import { Card, Cover, Empty, Icon, IconButton, Problem, Skeletons, Tabs, useOpen } from '../parts.jsx'
import { ask, dress, img, mediaCard, nameOf, useMatches } from '../meta.jsx'
import { attempt, forget, setPref, toast, useLoad, useNav, usePrefs } from '../state.jsx'
import { setStatus, sides } from '../api.js'
import { NAMES, STATUSES, settled, standing } from '../standing.js'
import { PickBar, Tick, usePicks } from './picking.jsx'
import { Welcome, both, useFresh, useResume } from './library.jsx'
import { Billboard } from './billboard.jsx'
import { ContinueMenu } from './reset.jsx'
import { ListRow, TopTen } from './discover.jsx'
import { Row, SourceShelf, useShelfSources } from './shelves.jsx'

/** What to carry on with, as wide pictures that play straight away. */
function Continue({ items, found, onChange }) {
  const [menu, setMenu] = useState(null)
  const { titles } = usePrefs()
  const resume = useResume()
  return (
    <>
    <Row title={items[0].kind === 'anime' ? 'Continue watching' : 'Continue reading'} className="wide-row">
      {items.map((h) => {
        const m = found[h.key], name = m ? nameOf(m, titles) : h.title
        return (
          <div key={h.key} className="wide">
          <button type="button" onClick={() => resume(h)}>
            <span className="still"><Cover src={img(m?.banner) ?? img(m?.cover) ?? h.cover} title="" /><i className="go"><Icon name={h.kind === 'manga' ? 'book' : 'play'} fill={h.kind !== 'manga'} /></i>{!h.done && h.progress > 0 && <span className="bar"><i style={{ width: `${Math.max(3, h.progress * 100)}%` }} /></span>}</span>
            <strong>{name}</strong><small>{h.done ? `Next after ${h.label}` : h.label}</small>
          </button>
          <IconButton icon="more" className="more-btn" label={`Options for ${name}`} onClick={() => setMenu({ item: h, name })} />
          </div>
        )
      })}
    </Row>
    {menu && <ContinueMenu key={menu.item.key} {...menu} onDone={onChange} onClose={() => setMenu(null)} />}
    </>
  )
}

/** Picks based on something you finished or started, from what AniList readers recommend with it. */
function Because({ media, kind }) {
  const { titles } = usePrefs()
  const { data } = useLoad('media-' + media.id, () => ask('/media', { id: media.id }))
  const items = data?.recommendations?.filter((m) => m.kind === kind)
  return items?.length > 4 ? <Row title={`Because you ${kind === 'anime' ? 'watched' : 'read'} ${nameOf(media, titles)}`}>{items.map((m) => <Card key={m.id} item={mediaCard(m, titles)} />)}</Row> : null
}

export function Home({ active }) {
  const nav = useNav(), open = useOpen(), resume = useResume()
  const { titles, kind } = usePrefs()
  const history = useFresh('home-history', () => both('history'), active)
  const library = useFresh('home-library', () => both('library'), active)
  const { any, order, error, reload } = useShelfSources(kind)
  const trending = useLoad('trending-' + kind, () => ask('/discover', { kind, list: 'trending' }))
  const past = (history.data ?? []).filter((h) => h.kind === kind).sort((a, b) => b.at - a.at).slice(0, 20)
  const mine = (library.data ?? []).filter((x) => x.kind === kind).sort((a, b) => b.lastAt - a.lastAt || b.addedAt - a.addedAt)
  // Finished, reset or removed titles stay in history but aren't something to carry on with.
  const shut = new Set(mine.filter((x) => ['done', 'drop'].includes(x.status?.s) && x.status.at >= x.lastAt).map((x) => x.key))
  const going = past.filter((h) => !h.away && !shut.has(h.key))
  const found = useMatches([...past, ...mine.filter((x) => !past.some((h) => h.key === x.key))])
  if (error) return <Problem error={error} retry={reload} />
  if (!history.data || !library.data || !order) return <div className="billboard waiting" />
  const own = order.find((s) => s.id === 'local')
  if (!any && !own && !mine.length) return <Welcome />
  const fresh = order.filter((s) => s.latest && s.id !== 'local').slice(0, 3)
  const last = going[0], known = last && found[last.key]
  const verb = kind === 'anime' ? 'Watch' : 'Read'
  const slides = [
    ...(last ? [{ key: last.key, kind, media: known, cover: last.cover, title: known ? nameOf(known, titles) : last.title, eyebrow: `Keep ${verb.toLowerCase()}ing`, note: last.done ? `Next after ${last.label}` : last.label, progress: last.done ? 0 : last.progress, playLabel: last.done ? 'Next' : 'Resume', play: () => resume(last), details: () => open(dress(last, known)) }] : []),
    ...(trending.data?.items ?? []).filter((m) => m.banner && m.id !== known?.id).slice(0, last ? 5 : 6).map((m) => ({ key: 'al' + m.id, kind, media: m, title: nameOf(m, titles), eyebrow: 'Trending now', playLabel: verb, play: () => open(mediaCard(m, titles)) })),
  ]
  const seen = past.map((h) => found[h.key]).filter(Boolean)
  // The genres you come back to most decide which extra rows appear.
  const tally = new Map()
  for (const m of [...seen, ...mine.map((x) => found[x.key]).filter(Boolean)]) for (const g of m.genres ?? []) tally.set(g, (tally.get(g) ?? 0) + 1)
  const likes = [...tally].sort((a, b) => b[1] - a[1]).map(([g]) => g).filter((g) => g !== 'Ecchi').slice(0, 2)
  return (
    <>
      {slides.length > 0 && <Billboard key={kind} slides={slides} active={active} />}
      <div className={slides.length ? 'rows' : undefined}>
        {going.length > 0 && <Continue items={going} found={found} onChange={() => { history.reload(); library.reload() }} />}
        {mine.length > 0 && <Row title="My library" onTitle={() => nav.go('library')}>{mine.slice(0, 30).map((x) => <Card key={x.key} item={{ ...dress(x, found[x.key]), inLibrary: false }} badge={settled(x) ? 0 : x.left} />)}</Row>}
        {trending.data && <TopTen items={trending.data.items} kind={kind} />}
        {trending.error && <p className="note">{trending.error.message}</p>}
        {kind === 'anime' && own && <SourceShelf source={own} mode="latest" title="My files" />}
        {fresh.map((s) => <SourceShelf key={s.id} source={s} mode="latest" note="Just added" />)}
        {seen[0] && <Because media={seen[0]} kind={kind} />}
        {kind === 'anime' ? <ListRow key="s" title="Popular this season" kind={kind} list="season" /> : <ListRow key="h" title="Trending manhwa" kind={kind} list="manhwa" />}
        {likes.map((g) => <ListRow key={kind + g} title={`${g} for you`} kind={kind} list="popular" genre={g} />)}
      </div>
    </>
  )
}

const SORTS = { recent: ['Last opened', (a, b) => b.lastAt - a.lastAt || b.addedAt - a.addedAt], added: ['Date added', (a, b) => b.addedAt - a.addedAt], title: ['Title', (a, b) => a.title.localeCompare(b.title)], score: ['Score', (a, b) => (b.media?.score ?? 0) - (a.media?.score ?? 0)], left: ['Most left', (a, b) => b.left - a.left] }

export function Lists({ active }) {
  const { kind, librarySort, titles } = usePrefs()
  const side = sides[kind]
  const { data, error, reload } = useFresh('library-' + kind, () => side.library(), active)
  const [find, setFind] = useState('')
  const [only, setOnly] = useState('all')
  const [genre, setGenre] = useState('')
  const [busy, setBusy] = useState(false)
  const found = useMatches(data)
  useEffect(() => setGenre(''), [kind])
  const all = (data ?? []).map((x) => dress(x, found[x.key]))
  const genres = [...new Set(all.flatMap((x) => x.media?.genres ?? []))].sort()
  const items = all.filter((x) => [x.title, x.media && nameOf(x.media, titles)].some((t) => t?.toLowerCase().includes(find.toLowerCase())) && (!genre || x.media?.genres?.includes(genre))).sort((SORTS[librarySort] ?? SORTS.recent)[1])
  const refresh = async () => {
    setBusy(true)
    const r = await attempt(() => side.refreshLibrary())
    setBusy(false)
    if (r === undefined) return
    toast(r.failed ? `Checked for updates. ${r.failed} couldn’t be reached.` : 'Your library is up to date')
    forget('home'); reload()
  }
  const groups = STATUSES.filter((id) => only === 'all' || only === id).map((id) => [id, NAMES[kind][id]]).map(([id, name]) => [id, name, items.filter((x) => standing(x) === id)]).filter(([, , l]) => l.length)
  const picks = usePicks(groups.flatMap(([, , l]) => l.map((x) => x.key)))
  useEffect(() => picks.stop(), [kind]) // eslint-disable-line
  const [working, setWorking] = useState(false)
  const act = async (fn, done) => { setWorking(true); await attempt(fn, done); setWorking(false); picks.stop(); forget('home'); reload() }
  const chosen = () => all.filter((x) => picks.set.has(x.key))
  const word = kind === 'anime' ? 'watched' : 'read'
  const markAll = (on) => act(async () => { for (const x of chosen()) await side.markAll(x, on) }, `${picks.size} title${picks.size === 1 ? '' : 's'} marked ${on ? '' : 'un'}${word}`)
  const counts = Object.fromEntries(STATUSES.map((id) => [id, all.filter((x) => standing(x) === id).length]))
  return (
    <>
      <div className="head"><h1>Library</h1><span className="gap" />{data?.length > 0 && <button type="button" className="btn" aria-pressed={picks.on} onClick={picks.on ? picks.stop : picks.start}>Select</button>}<button type="button" className="btn" disabled={busy} onClick={refresh}>{busy ? 'Checking…' : 'Check for updates'}</button></div>
      <div className="head filters-row">
        <Tabs label="List" value={only} options={[['all', 'All'], ...STATUSES.map((id) => [id, counts[id] ? `${NAMES[kind][id]} ${counts[id]}` : NAMES[kind][id]])]} onChange={setOnly} />
        <span className="gap" />
        <input className="field" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Filter by title" aria-label="Filter by title" />
        {genres.length > 0 && <select className="field" aria-label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)}><option value="">All genres</option>{genres.map((g) => <option key={g}>{g}</option>)}</select>}
        <select className="field" aria-label="Sort by" value={SORTS[librarySort] ? librarySort : 'recent'} onChange={(e) => setPref({ librarySort: e.target.value })}>{Object.entries(SORTS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      {error ? <Problem error={error} retry={reload} /> : !data ? <div className="grid"><Skeletons /></div>
        : !data.length ? <Empty title={`No ${kind} in your library`}><p>Open any title and choose “Add to library” to keep it here.</p></Empty>
          : !groups.length ? <Empty title="Nothing matches" />
            : groups.map(([id, name, l]) => <section key={id}><h2 className="section-title">{name}<small>{l.length}</small></h2><div className="grid">{l.map((x) => { const on = picks.set.has(x.key), card = <Card key={x.key} item={{ ...x, inLibrary: false }} badge={picks.on || settled(x) ? 0 : x.left} onClick={picks.on ? (e) => picks.toggle(x.key, e.shiftKey) : undefined} />; return picks.on ? <div key={x.key} className={'choice' + (on ? ' picked' : '')}>{card}<Tick on={on} /></div> : card })}</div></section>)}
      {picks.on && <PickBar picks={picks}>
        <button type="button" className="btn" onClick={() => picks.replace(items.map((x) => x.key))}>All {items.length}</button>
        <span className="gap" />
        <select className="field" aria-label="Move to" value="" disabled={!picks.size || working} onChange={(e) => { const to = e.target.value; act(() => setStatus([...picks.set], to), `Moved to ${NAMES[kind][to]}`) }}><option value="" disabled>Move to…</option>{STATUSES.map((id) => <option key={id} value={id}>{NAMES[kind][id]}</option>)}</select>
        <button type="button" className="btn primary" disabled={!picks.size || working} onClick={() => markAll(true)}>{working ? 'Saving…' : `Mark all ${word}`}</button>
        <button type="button" className="btn" disabled={!picks.size || working} onClick={() => markAll(false)}>Mark un{word}</button>
      </PickBar>}
    </>
  )
}
