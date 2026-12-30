import { useEffect, useRef, useState } from 'react'
import { Card, Cover, Empty, Icon, IconButton, Problem, Skeletons, Spinner, Tabs, useOpen } from '../parts.jsx'
import { ask, img, mediaCard, nameOf, useMatches } from '../meta.jsx'
import { useLoad, usePrefs } from '../state.jsx'
import { SourceSearch } from './browse.jsx'
import { Billboard } from './billboard.jsx'
import { Row } from './shelves.jsx'
import { both } from './library.jsx'

const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller']
/** The ten most talked-about titles, with their place in the chart. */
export function TopTen({ items, kind }) {
  const { titles } = usePrefs()
  return <Row title={`Top 10 ${kind === 'anime' ? 'anime' : 'manga'} right now`} className="ranked">{items.slice(0, 10).map((m, i) => <div key={m.id} className="rank"><b aria-label={`Number ${i + 1}`}>{i + 1}</b><Card item={mediaCard(m, titles)} /></div>)}</Row>
}

/** One AniList list as a row, asked for only when it is close to being seen. */
export function ListRow({ title, kind, list, genre = '' }) {
  const { titles } = usePrefs()
  const ref = useRef()
  const [near, setNear] = useState(false)
  useEffect(() => { const o = new IntersectionObserver((e) => { if (e[0].isIntersecting) { setNear(true); o.disconnect() } }, { root: ref.current.closest('.page'), rootMargin: '300px' }); o.observe(ref.current); return () => o.disconnect() }, [])
  const { data, error, reload } = useLoad(near ? `row-${kind}-${list}-${genre}` : 'row-idle', () => (near ? ask('/discover', { kind, list, genre }) : Promise.resolve(null)))
  return (
    <div ref={ref}>
      {error ? <Problem error={error} retry={reload} /> : data?.items.length !== 0 && <Row title={title}>{data ? data.items.map((m) => <Card key={m.id} item={mediaCard(m, titles)} />) : <Skeletons n={9} />}</Row>}
    </div>
  )
}

const LISTS = {
  anime: [['season', 'Popular this season'], ['last', 'Best of last season'], ['movies', 'Movies'], ['upcoming', 'Coming soon'], ['popular', 'All-time favorites']],
  manga: [['manhwa', 'Trending manhwa'], ['best', 'Highest rated'], ['popular', 'All-time favorites']],
}

/** Everything AniList knows about, like a service's browse page: pick a genre and the whole page follows. */
export function Discover({ active }) {
  const { kind, titles } = usePrefs()
  const open = useOpen()
  const [genre, setGenre] = useState('')
  const { data, error, reload } = useLoad(`trending-${kind}${genre && '-' + genre}`, () => ask('/discover', { kind, list: 'trending', genre }))
  const verb = kind === 'anime' ? 'Watch' : 'Read'
  const slides = (data?.items ?? []).filter((m) => m.banner).slice(0, 7).map((m) => ({ key: m.id, kind, media: m, title: nameOf(m, titles), eyebrow: genre ? `Trending in ${genre}` : 'Trending now', playLabel: verb, play: () => open(mediaCard(m, titles)) }))
  return (
    <>
      {slides.length > 0 ? <Billboard key={kind + genre} slides={slides} active={active} /> : !error && !data && <div className="billboard waiting" />}
      <div className={slides.length || !data ? 'rows' : undefined}>
        <div className="pills" role="group" aria-label="Genre">{['', ...GENRES].map((g) => <button key={g} type="button" aria-pressed={g === genre} onClick={() => setGenre(g)}>{g || 'All'}</button>)}</div>
        {error && <Problem error={error} retry={reload} />}
        {data && (genre ? <Row title={`Trending in ${genre}`}>{data.items.map((m) => <Card key={m.id} item={mediaCard(m, titles)} />)}</Row> : <TopTen items={data.items} kind={kind} />)}
        {LISTS[kind].map(([list, title]) => <ListRow key={kind + list + genre} title={title} kind={kind} list={list} genre={genre} />)}
      </div>
    </>
  )
}

// ---- schedule ----

export function Schedule() {
  const { titles } = usePrefs()
  const open = useOpen()
  const [shift, setShift] = useState(0)
  const [mine, setMine] = useState(false)
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() + shift * 7)
  const { data, error, reload } = useLoad('week-' + start.getTime(), () => ask('/schedule', { from: start.getTime() / 1000 }))
  const library = useLoad('home-library', () => both('library'))
  const shows = (library.data ?? []).filter((x) => x.kind === 'anime')
  const found = useMatches(shows)
  const ids = new Set(Object.values(found).map((m) => m.id))
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d })
  const list = data?.filter((x) => !mine || ids.has(x.media.id))
  const now = Date.now()
  return (
    <>
      <div className="head"><h1>Schedule</h1>
        <IconButton icon="back" label="Previous week" onClick={() => setShift(shift - 1)} /><IconButton icon="next" label="Next week" onClick={() => setShift(shift + 1)} />
        {shift !== 0 && <button type="button" className="btn" onClick={() => setShift(0)}>Today</button>}
        <span className="gap" /><Tabs label="Show" value={mine ? 'mine' : 'all'} options={[['all', 'Everything'], ['mine', 'My library']]} onChange={(v) => setMine(v === 'mine')} />
      </div>
      {error && <Problem error={error} retry={reload} />}
      {!data && !error && <Spinner label="Getting the schedule" />}
      {list && <div className="week">{days.map((d) => {
        const end = new Date(d); end.setDate(end.getDate() + 1)
        const day = list.filter((x) => x.at * 1000 >= d && x.at * 1000 < end)
        const today = d.toDateString() === new Date().toDateString()
        return (
          <section key={+d} className={today ? 'today' : ''}><h2>{d.toLocaleDateString(undefined, { weekday: 'long' })}<small>{d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></h2>
            {day.map((x) => (
              <button key={x.media.id + '-' + x.episode} type="button" className={'airs' + (x.at * 1000 < now ? ' past' : '') + (ids.has(x.media.id) ? ' mine' : '')} onClick={() => open(mediaCard(x.media, titles))}>
                <Cover src={img(x.media.cover)} title="" /><span><small>{new Date(x.at * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · Ep {x.episode}</small><strong>{nameOf(x.media, titles)}</strong></span>
              </button>
            ))}
            {!day.length && <p className="note">Nothing</p>}
          </section>
        )
      })}</div>}
    </>
  )
}

// ---- search ----

const years = Array.from({ length: 60 }, (_, i) => new Date().getFullYear() + 1 - i)
const Pick = ({ label, value, options, onChange }) => <select className="field" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{label}</option>{options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return <option key={v} value={v}>{t}</option> })}</select>

function Found({ filters }) {
  const { titles } = usePrefs()
  const [state, set] = useState({ items: [], page: 0, more: true })
  const end = useRef(), run = useRef(0)
  const next = async () => {
    const mine = run.current
    set((s) => ({ ...s, busy: true, error: null }))
    try {
      const r = await ask('/search', { ...filters, page: state.page + 1 })
      if (mine === run.current) set((s) => { const have = new Set(s.items.map((i) => i.id)); return { items: [...s.items, ...r.items.filter((i) => !have.has(i.id))], page: s.page + 1, more: r.hasNext, busy: false } })
    } catch (error) { if (mine === run.current) set((s) => ({ ...s, busy: false, error })) }
  }
  useEffect(() => { next(); return () => { run.current++ } }, []) // eslint-disable-line
  useEffect(() => {
    if (state.busy || state.error || !state.more || !state.page) return
    const o = new IntersectionObserver((e) => e[0].isIntersecting && next(), { rootMargin: '300px' })
    o.observe(end.current); return () => o.disconnect()
  }, [state]) // eslint-disable-line
  return (
    <>
      <div className="grid">{state.items.map((m) => <Card key={m.id} item={mediaCard(m, titles)} />)}{!state.items.length && !state.error && (state.busy || !state.page) && <Skeletons n={18} />}</div>
      {state.page > 0 && !state.items.length && !state.busy && <Empty title="No results"><p>Try fewer filters, or search your sources instead.</p></Empty>}
      {state.busy && state.items.length > 0 && <Spinner />}
      {state.error && <Problem error={state.error} retry={next} />}
      <div ref={end} />
    </>
  )
}

export function Search({ query: first = '', active }) {
  const [text, setText] = useState(first)
  const [query, setQuery] = useState(first)
  const [where, setWhere] = useState('anilist')
  const [f, setF] = useState({ kind: usePrefs().kind, genre: '', format: '', season: '', year: '', status: '', sort: '' })
  const input = useRef()
  useEffect(() => { if (active) input.current?.focus() }, [active])
  useEffect(() => { const t = setTimeout(() => setQuery(text.trim()), 600); return () => clearTimeout(t) }, [text])
  const put = (k) => (v) => setF({ ...f, [k]: v })
  return (
    <>
      <div className="head"><h1>Search</h1><span className="gap" /><Tabs label="Search in" value={where} options={[['anilist', 'AniList'], ['sources', 'Your sources']]} onChange={setWhere} /></div>
      <form role="search" className="search-form" onSubmit={(e) => { e.preventDefault(); setQuery(text.trim()) }}><Icon name="search" /><input id="search" ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={where === 'anilist' ? 'Title' : 'Search every source you’ve installed'} aria-label="Search" autoComplete="off" spellCheck="false" /></form>
      {where === 'anilist' ? <>
        <div className="head filters-row">
          <Tabs label="Type" value={f.kind} options={[['anime', 'Anime'], ['manga', 'Manga']]} onChange={(kind) => setF({ ...f, kind, format: '', season: '' })} />
          <Pick label="Genre" value={f.genre} options={GENRES} onChange={put('genre')} />
          <Pick label="Format" value={f.format} options={f.kind === 'anime' ? [['TV', 'TV'], ['MOVIE', 'Movie'], ['ONA', 'ONA'], ['OVA', 'OVA'], ['SPECIAL', 'Special'], ['TV_SHORT', 'TV short']] : [['MANGA', 'Manga'], ['NOVEL', 'Novel'], ['ONE_SHOT', 'One shot']]} onChange={put('format')} />
          {f.kind === 'anime' && <Pick label="Season" value={f.season} options={[['WINTER', 'Winter'], ['SPRING', 'Spring'], ['SUMMER', 'Summer'], ['FALL', 'Fall']]} onChange={put('season')} />}
          <Pick label="Year" value={f.year} options={years} onChange={put('year')} />
          <Pick label="Status" value={f.status} options={[['RELEASING', 'Releasing'], ['FINISHED', 'Finished'], ['NOT_YET_RELEASED', 'Not yet released']]} onChange={put('status')} />
          <Pick label="Sort" value={f.sort} options={[['TRENDING_DESC', 'Trending'], ['POPULARITY_DESC', 'Most popular'], ['SCORE_DESC', 'Highest rated'], ['START_DATE_DESC', 'Newest']]} onChange={put('sort')} />
        </div>
        <Found key={query + JSON.stringify(f)} filters={{ query, ...f }} />
      </> : query ? <SourceSearch key={query} query={query} /> : <Empty title="Type a title to search your sources" />}
    </>
  )
}
