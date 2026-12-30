import { useEffect, useMemo, useRef, useState } from 'react'
import { anime, manga, setStatus, sides, statuses } from '../api.js'
import { Card, Cover, Dialog, Icon, IconButton, Problem, Score, SourceIcon, Spinner, appOf, clock, day } from '../parts.jsx'
import { best, episodeNumber, formatName, img, latin, mediaCard, nameOf, statusName, tidy, useEpisodes, useMedia, when, word } from '../meta.jsx'
import { NAMES, STATUSES, standing } from '../standing.js'
import { PickBar, Pager, Tick, usePages, usePicks } from './picking.jsx'
import { attempt, forget, once, setPref, toast, useLoad, useNav, usePrefs } from '../state.jsx'
import { ResetDialog } from './reset.jsx'
import { Row, useShelfSources } from './shelves.jsx'

const PER = 12
const NONE = Promise.resolve(null)
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n))

/** The episode's own picture, or the show's with the number on it when there is none or it fails to load. */
function Still({ own, back, n }) {
  const [bad, setBad] = useState(null)
  const src = bad === own ? null : own
  return <><span onErrorCapture={() => setBad(own)}><Cover key={src ?? 'back'} src={src ?? back} title="" /></span>{!src && n != null && <b className="big-number">{n}</b>}</>
}

/** Pages of 12, a way back to the top of the list, and the bar for marking several at once. */
function Marking({ picks, page, order, older, onMark, word }) {
  const act = (on) => { onMark([...picks.set], on); picks.stop() }
  return (
    <PickBar picks={picks}>
      <button type="button" className="btn" onClick={() => picks.add(page)}>This page</button>
      <button type="button" className="btn" disabled={!picks.size} title="Also select everything before the latest one selected" onClick={() => picks.add(older([...picks.set]))}>All before</button>
      <button type="button" className="btn" onClick={() => (picks.size === order.length ? picks.replace([]) : picks.replace(order))}>{picks.size === order.length ? 'Select none' : `All ${order.length}`}</button>
      <span className="gap" />
      <button type="button" className="btn primary" disabled={!picks.size} onClick={() => act(true)}>Mark {word}</button>
      <button type="button" className="btn" disabled={!picks.size} onClick={() => act(false)}>Mark un{word}</button>
    </PickBar>
  )
}

const toTop = (ref) => { const e = ref.current; if (e && e.getBoundingClientRect().top < 40) e.scrollIntoView({ block: 'start' }) }

/** Episodes as wide pictures. `episodes` is newest first, as sources list them. */
export function EpisodeCards({ show, media, current, onOpen, onMark, narrow, active = true, children }) {
  const top = useRef()
  const [newest, setNewest] = useState(false)
  const all = useMemo(() => { const l = show.episodes.map((e, n) => ({ e, n: e.number > 0 ? e.number : show.episodes.length - n })); return newest ? l : l.reverse() }, [show.episodes, newest])
  const known = useEpisodes(media)
  const per = narrow ? 50 : PER
  const next = newest ? all.findLastIndex((x) => !show.progress[x.e.url]?.seen) : all.findIndex((x) => !show.progress[x.e.url]?.seen)
  const { page, go, stay } = usePages(Math.max(0, Math.floor((current ? all.findIndex((x) => x.e.url === current) : next) / per)), active)
  const [find, setFind] = useState('')
  const q = find.trim().toLowerCase()
  const titled = (x) => known.title(x.e, x.n)
  const hits = q ? all.filter((x) => String(x.n) === q || titled(x).toLowerCase().includes(q)) : all
  const parts = chunk(hits, per)
  const at = Math.min(page, Math.max(0, parts.length - 1))
  const shown = parts[at] ?? []
  const picks = usePicks(hits.map((x) => x.e.url))
  const urls = show.episodes.map((e) => e.url)
  const film = media?.format === 'MOVIE' && all.length === 1
  const back = img(media?.banner) ?? show.background ?? img(media?.cover) ?? show.cover
  const mark = (rows, on) => { stay(); onMark(rows, on) }
  return (
    <section ref={top} className={'episodes' + (narrow ? ' narrow-list' : '')}>
      <div className="head sub"><h2>{film ? 'Movie' : 'Episodes'}</h2>
        <span className="gap" />
        {all.length > 12 && <input className="field" value={find} onChange={(e) => { setFind(e.target.value); go(0) }} placeholder="Find episode" aria-label="Find episode" />}
        {!narrow && all.length > 1 && <button type="button" className="btn" onClick={() => { setNewest(!newest); go(0) }}>{newest ? 'Newest first' : 'Oldest first'}</button>}
        {onMark && all.length > 1 && <button type="button" className="btn" aria-pressed={picks.on} onClick={picks.on ? picks.stop : picks.start}>Select</button>}
        {children}
      </div>
      <div className={'episode-grid' + (film ? ' film' : '')}>{shown.map(({ e, n }) => {
        const p = show.progress[e.url]
        const title = known.title(e, n), on = picks.set.has(e.url), name = film ? nameOf(media) : `Episode ${n}`
        return (
          <div key={e.url} className={'episode' + (p?.seen ? ' seen' : '') + (on ? ' picked' : '')} data-current={e.url === current || undefined}>
            <button type="button" aria-label={`${name}${title && !film ? ', ' + title : ''}${p?.seen ? ', watched' : ''}`} aria-pressed={picks.on ? on : undefined} aria-current={e.url === current ? 'true' : undefined} onClick={(ev) => (picks.on ? picks.toggle(e.url, ev.shiftKey) : onOpen(e.url))}>
              <span className="still"><Still own={known.picture(n) ?? anime.preview(show.source, e.preview)} back={back} n={film ? null : n} />{picks.on ? <Tick on={on} /> : <i className="go"><Icon name="play" fill /></i>}{p?.duration > 0 && !p.seen && <span className="bar"><i style={{ width: `${(p.position / p.duration) * 100}%` }} /></span>}</span>
              <span className="episode-text"><strong>{name}</strong>{title && !film && <small>{title}</small>}<small className="faint">{[day(e.date), e.filler && 'Filler', p?.position > 0 && !p.seen && `Stopped at ${clock(p.position)}`].filter(Boolean).join(' · ')}</small></span>
            </button>
            {onMark && !picks.on && <button type="button" className="seen-btn" aria-pressed={!!p?.seen} onClick={(ev) => mark(ev.shiftKey ? urls.slice(urls.indexOf(e.url)) : [e.url], !p?.seen)} title={`Mark ${p?.seen ? 'un' : ''}watched. Hold Shift to include everything before it.`}><Icon name="check" /><span className="sr">{p?.seen ? 'Mark unwatched' : 'Mark watched'}</span></button>}
          </div>
        )
      })}</div>
      {q && !shown.length && <p className="note">No episode matches that.</p>}
      <Pager page={at} noun="Episode" ranges={parts.map((l) => `${l[0].n} – ${l.at(-1).n}`)} onPage={(n) => { go(n); toTop(top) }} />
      {picks.on && <Marking picks={picks} word="watched" page={shown.map((x) => x.e.url)} order={hits.map((x) => x.e.url)} older={(on) => urls.slice(Math.min(...on.map((u) => urls.indexOf(u))))} onMark={mark} />}
    </section>
  )
}

/** Rows for chapters or episodes, newest first in `items`; shift-click marks everything older as well. */
function Items({ noun, items, onOpen, onMark, active, children }) {
  const top = useRef()
  const [newest, setNewest] = useState(false)
  const [find, setFind] = useState('')
  const [left, setLeft] = useState(false)
  const all = items.filter((i) => (!left || !i.done) && i.name.toLowerCase().includes(find.toLowerCase()))
  const list = newest ? all : [...all].reverse()
  const next = newest ? list.findLastIndex((i) => !i.done) : list.findIndex((i) => !i.done)
  const { page, go, stay } = usePages(Math.max(0, Math.floor(next / PER)), active)
  const parts = chunk(list, PER)
  const at = Math.min(page, Math.max(0, parts.length - 1))
  const shown = parts[at] ?? []
  const picks = usePicks(list.map((i) => i.key))
  const done = noun === 'chapter' ? 'read' : 'watched'
  const keys = items.map((i) => i.key)
  const mark = (rows, on) => { stay(); onMark(rows, on) }
  return (
    <section ref={top}>
      <div className="head sub">
        <h2>{items.length} {noun}{items.length === 1 ? '' : 's'}</h2><span className="gap" />
        {items.length > 12 && <input className="field" value={find} onChange={(e) => { setFind(e.target.value); go(0) }} placeholder={`Find ${noun}`} aria-label={`Find ${noun}`} />}
        <button type="button" className="btn" aria-pressed={left} onClick={() => { setLeft(!left); go(0) }}>Un{done}</button>
        <button type="button" className="btn" onClick={() => { setNewest(!newest); go(0) }}>{newest ? 'Newest first' : 'Oldest first'}</button>
        {items.length > 1 && <button type="button" className="btn" aria-pressed={picks.on} onClick={picks.on ? picks.stop : picks.start}>Select</button>}
        {children}
      </div>
      {shown.map((i) => (
        <div key={i.key} className={'line' + (i.done ? ' done' : '') + (picks.set.has(i.key) ? ' picked' : '')}>
          <button type="button" className="line-main" aria-pressed={picks.on ? picks.set.has(i.key) : undefined} onClick={(e) => (picks.on ? picks.toggle(i.key, e.shiftKey) : onOpen(i))}>
            {picks.on && <Tick on={picks.set.has(i.key)} />}
            {i.number > 0 && <span className="still">{i.thumb ? <Cover src={i.thumb} title="" /> : <span className="cover number">{i.number}</span>}<i className="go"><Icon name="play" fill /></i>{i.progress > 0 && !i.done && <span className="bar"><i style={{ width: `${i.progress * 100}%` }} /></span>}</span>}
            <span><strong>{i.name}</strong><small>{[i.date, i.by, i.note].filter(Boolean).join(' · ')}</small></span>
          </button>
          {!picks.on && <button type="button" className="mark-btn" onClick={(e) => mark(e.shiftKey ? keys.slice(keys.indexOf(i.key)) : [i.key], !i.done)} title={`Mark ${i.done ? 'un' : ''}${done}. Hold Shift to include everything older.`}>
            <Icon name="check" /><span className="sr">{i.done ? `Mark un${done}` : `Mark ${done}`}</span>
          </button>}
        </div>
      ))}
      {!shown.length && <p className="note">{left && !find ? `You’ve ${done} everything.` : `No ${noun} matches that.`}</p>}
      <Pager page={at} noun={noun} ranges={parts.map((l, i) => `Page ${i + 1}: ${l[0].short} – ${l.at(-1).short}`)} onPage={(n) => { go(n); toTop(top) }} />
      {picks.on && <Marking picks={picks} word={done} page={shown.map((i) => i.key)} order={list.map((i) => i.key)} older={(on) => keys.slice(Math.min(...on.map((k) => keys.indexOf(k))))} onMark={mark} />}
    </section>
  )
}

/** Adds to the library, then says where the title stands in it. */
function Shelve({ kind, inLibrary, value, onStatus }) {
  if (!inLibrary) return <button type="button" className="btn big" onClick={() => onStatus('add')}><Icon name="plus" />Add to library</button>
  return (
    <label className="btn big shelve"><Icon name="check" />
      <select aria-label="Library status" value={value} onChange={(e) => onStatus(e.target.value)}>
        {STATUSES.map((s) => <option key={s} value={s}>{NAMES[kind][s]}</option>)}
        <option value="remove">Remove from library</option>
      </select>
      <Icon name="next" />
    </label>
  )
}

// ---- joining an AniList entry to a source ----

const within = (ms, p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('Too slow')), ms))])

/** Asks each source for this title and keeps the closest result of each, surest first. */
async function lookIn(sources, media) {
  const names = [...new Set([media.romaji, media.english].filter(Boolean))]
  const hits = await Promise.all(sources.slice(0, 8).map(async (s) => {
    let top = null
    for (const name of names) try {
      const r = await within(12000, sides[s.kind].browse(s.id, 'search', 1, name))
      const b = best(media, r.items)
      if (b && (!top || b.score > top.score)) top = b
      if (top?.score >= 0.95) break
    } catch { /* another source may still have it */ }
    return top?.score >= 0.7 ? { source: s, ...top } : null
  }))
  return hits.filter(Boolean).sort((a, b) => Math.round(b.score * 10) - Math.round(a.score * 10))
}

/** Just enough of a source's card to open it again. */
const slimItem = (i) => (i.kind === 'manga' ? { kind: 'manga', key: i.key, id: i.id, title: i.title, cover: i.cover } : { kind: 'anime', key: i.key, source: i.source, anime: i.anime, title: i.title, cover: i.cover })

function PickMatch({ sources, first, name, onPick, onClose }) {
  const [source, setSource] = useState(first ?? (sources.find((x) => x.id !== 'local') ?? sources[0])?.id)
  const [text, setText] = useState(name)
  const [asked, setAsked] = useState(name)
  const s = sources.find((x) => x.id === source)
  const { data, error, busy } = useLoad(`pick-${source}-${asked}`, () => (s ? sides[s.kind].browse(s.id, 'search', 1, asked) : NONE))
  return (
    <Dialog title="Choose the right match" side="wide" onClose={onClose}>
      <form className="pair" onSubmit={(e) => { e.preventDefault(); setAsked(text.trim()) }}>
        <select className="field" aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>{sources.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <input className="field grow" value={text} onChange={(e) => setText(e.target.value)} aria-label="Title" /><button type="submit" className="btn primary">Search</button>
      </form>
      {busy && <Spinner label="Searching" />}{error && <p className="bad">{error.message}</p>}
      {data && !busy && !data.items.length && <p className="note">No results. Try a shorter title.</p>}
      <div className="grid">{data?.items.slice(0, 24).map((i) => <Card key={i.key} item={i} onClick={(e) => { onPick(slimItem(i)); e.currentTarget.closest('dialog').close() }} />)}</div>
    </Dialog>
  )
}

const RELATION = { PREQUEL: 0, SEQUEL: 1, PARENT: 2, SOURCE: 3, ADAPTATION: 4 }

/** One title: AniList says what it is, a source supplies the episodes or chapters. */
export function Entry({ kind, item: given, media: early, title, cover, active }) {
  const nav = useNav()
  const { titles, links, episodeView } = usePrefs()
  const [picking, setPicking] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [choice, setChoice] = useState(given ? slimItem(given) : null)
  const [more, setMore] = useState(false)

  // What AniList knows.
  const { media, busy: matching } = useMedia(kind, title, early)

  // Which source has it.
  const { order } = useShelfSources(kind)
  const sources = useMemo(() => (order ?? []).slice().sort((a, b) => (b.id === 'local') - (a.id === 'local')), [order?.map((s) => s.id).join()]) // eslint-disable-line
  const link = media && links?.[kind + media.id]
  const looking = !given && !link && media && order
  const hits = useLoad(looking ? `find-${kind}-${media.id}-${sources.map((s) => s.id).join()}` : 'find-none', () => (looking ? once('find-' + media.id + sources.map((s) => s.id).join(), () => lookIn(sources, media)) : NONE))
  const item = choice ?? link ?? hits.data?.[0]?.item ?? null
  const choose = (i) => { setChoice(i); if (media) setPref({ links: { ...links, [kind + media.id]: i } }) }

  // The source's own page.
  const key = !item ? 'entry-none' : kind === 'manga' ? 'manga-' + item.id : `anime-${item.source}-${item.anime.url}`
  const { data, error, busy, reload, mutate } = useLoad(key, (refresh) => (!item ? NONE : kind === 'manga' ? manga.open(item.id, refresh === true) : anime.open(item.source, item.anime, refresh === true)))
  const [away, setAway] = useState(false)
  useEffect(() => { if (!active) setAway(true); else if (away) reload() }, [active]) // eslint-disable-line

  const list = data?.chapters ?? data?.episodes ?? []
  const isDone = (x) => (kind === 'manga' ? x.isRead : data.progress[x.url]?.seen)
  const begun = list.some((x) => (kind === 'manga' ? x.isRead || x.lastPageRead > 0 : data.progress[x.url]?.seen || data.progress[x.url]?.position > 0))
  const next = [...list].reverse().find((x) => !isDone(x))
  const name = media ? nameOf(media, titles) : data?.title || title
  const start = (id) => nav.push(kind === 'manga' ? { page: 'reader', manga: data, chapterId: id } : { page: 'player', show: data, media, episodeUrl: id })
  const idOf = (x) => (kind === 'manga' ? x.id : x.url)
  const mark = (rows, on) => attempt(async () => {
    const ids = new Set(rows)
    if (kind === 'manga') {
      await manga.setChapters([...ids], { isRead: on, lastPageRead: 0 })
      mutate((m) => ({ ...m, chapters: m.chapters.map((c) => (ids.has(c.id) ? { ...c, isRead: on, lastPageRead: 0 } : c)) }))
    } else {
      const updates = [...ids].map((url) => ({ url, seen: on }))
      await anime.saveProgress(data, updates)
      mutate((d) => ({ ...d, progress: { ...d.progress, ...Object.fromEntries(updates.map((u) => [u.url, { ...d.progress[u.url], seen: on, ...(on ? {} : { position: 0 }) }])) } }))
    }
    forget('home'); forget('library-')
    if (ids.size > 1) toast(`${ids.size} ${kind === 'manga' ? 'chapters' : 'episodes'} marked ${on ? '' : 'un'}${kind === 'manga' ? 'read' : 'watched'}`)
  })
  const saved = useLoad('statuses', statuses)
  const lastAt = !data ? 0 : kind === 'manga' ? (begun ? Math.max(0, ...data.chapters.map((c) => +c.lastReadAt * 1000 || 0)) : 0) : data.entry.last?.at ?? 0
  const shelf = data && standing({ status: saved.data?.[data.key], total: list.length, left: list.filter((x) => !isDone(x)).length, lastAt })
  const shelve = (to) => attempt(async () => {
    const side = sides[kind], put = (on) => (kind === 'manga' ? side.setInLibrary(data.id, on) : side.setInLibrary(data, on))
    if (to === 'add' || to === 'remove') {
      await put(to === 'add')
      if (to === 'remove') await setStatus([data.key], null)
      mutate((d) => ({ ...d, inLibrary: to === 'add' }))
    } else await setStatus([data.key], to)
    forget('library-'); forget('home'); saved.reload()
    toast(to === 'add' ? 'Added to your library' : to === 'remove' ? 'Removed from your library' : `Moved to ${NAMES[kind][to]}`)
  })
  const text = media?.description || (latin(data?.description?.slice(0, 200)) ? data.description : '')
  const known = useEpisodes(media)
  const picture = img(media?.cover) ?? data?.cover ?? cover
  const names = media && titles === 'romaji' ? [...new Set([media.romaji, media.english, media.native].filter((n) => n && n !== name))].slice(0, 2) : []
  const relations = [...(media?.relations ?? [])].sort((a, b) => (RELATION[a.type] ?? 9) - (RELATION[b.type] ?? 9))
  const sourceName = data?.sourceName ?? sources.find((s) => s.id === item?.source)?.name
  const options = hits.data ?? []
  const finding = !item && (matching || !order || (looking && hits.busy))
  const wide = img(media?.banner) ?? data?.background
  return (
    <>
      <section className="billboard title-top">
        <div className="scene" aria-hidden="true">{(wide || picture) && <img className={wide ? '' : 'soft'} src={wide ?? picture} alt="" />}</div>
        <div className="billboard-text">
          <h1>{name}</h1>
          {names.length > 0 && <p className="other-names">{names.join(' · ')}</p>}
          <p className="meta-line"><Score value={media?.score} />{media ? <><span>{when(media)}</span><span>{formatName(media)}</span><span>{statusName(media)}</span>{(media.episodes || media.chapters) && <span>{media.episodes ? `${media.episodes} episodes` : `${media.chapters} chapters`}</span>}{media.studios?.[0] && <span>{media.studios[0]}</span>}</> : <><span>{data?.status}</span><span>{data?.author}</span></>}</p>
          {text && <p className={'desc' + (more ? '' : ' cut')}>{text}</p>}
          {text?.length > 320 && <button type="button" className="link-btn" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}
          {(media?.genres ?? data?.genres)?.length > 0 && <ul className="genres">{(media?.genres ?? data.genres).slice(0, 6).map((g) => <li key={g}>{g}</li>)}</ul>}
          <div className="actions">
            {list.length > 0 && <button type="button" className="btn big primary" onClick={() => start(idOf(next ?? list.at(-1)))}><Icon name={kind === 'manga' ? 'book' : 'play'} fill={kind !== 'manga'} />{!next ? (kind === 'manga' ? 'Read again' : 'Watch again') : begun ? 'Continue' : kind === 'manga' ? 'Start reading' : 'Start watching'}</button>}
            {data && <Shelve kind={kind} inLibrary={data.inLibrary} value={shelf} onStatus={shelve} />}
            {begun && <button type="button" className="btn big" onClick={() => setResetting(true)}><Icon name="refresh" />Reset progress</button>}
            {media?.trailer?.site === 'youtube' && <button type="button" className="btn big" onClick={() => { const u = 'https://www.youtube.com/watch?v=' + encodeURIComponent(media.trailer.id); window.desktop ? window.desktop.openWeb(u) : open(u, '_blank', 'noopener') }}>Trailer</button>}
          </div>
          {media?.next && <p className="airing">Episode {media.next.episode} airs {new Date(media.next.at * 1000).toLocaleString(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}
        </div>
        <div className="title-cover"><Cover src={picture} title={name} /></div>
      </section>
      <div className="title-body">
        {(sourceName || (sources.length > 0 && media)) && <div className="from">
          {sourceName && <><SourceIcon src={sources.find((x) => x.name === sourceName || x.id === item?.source)?.icon} name={sourceName} />
            {options.length > 1 && !given ? <select className="field" aria-label="Source" value={options.some((o) => o.item.key === item?.key) ? item.key : ''} onChange={(e) => choose(slimItem(options.find((o) => o.item.key === e.target.value).item))}>{!options.some((o) => o.item.key === item?.key) && <option value="">{sourceName}</option>}{options.map((o) => <option key={o.item.key} value={o.item.key}>{o.source.name}</option>)}</select> : <strong>{sourceName}</strong>}
            <small>{item?.source === 'local' ? 'On this PC' : `${appOf(kind)} source`}{item && media && latin(item.title) && item.title.toLowerCase() !== name.toLowerCase() && `, listed as “${item.title}”`}</small></>}
          <span className="gap" />
          {sources.length > 0 && media && <button type="button" className="link-btn" onClick={() => setPicking(true)}>{item ? 'Wrong match?' : 'Find it yourself'}</button>}
          {data && <IconButton icon="refresh" label="Refresh from source" className={busy ? 'spin' : ''} disabled={busy} onClick={() => reload(true)} />}
          {data?.webUrl && <IconButton icon="web" label="Open website" onClick={() => (window.desktop ? window.desktop.openWeb(data.webUrl) : open(data.webUrl, '_blank', 'noopener'))} />}
          {data?.episodes?.length > 0 && <IconButton icon={episodeView === 'list' ? 'grid' : 'list'} label={episodeView === 'list' ? 'Show episodes as pictures' : 'Show episodes as a list'} onClick={() => setPref({ episodeView: episodeView === 'list' ? 'grid' : 'list' })} />}
        </div>}
      {finding && <Spinner label="Looking through your sources" />}
      {!item && !finding && <section className="hint"><h2>{sources.length ? 'None of your sources have this' : `No ${kind} sources yet`}</h2><p>{sources.length ? 'It may be listed under another name, or not be out yet.' : `Install ${kind === 'anime' ? 'an Aniyomi' : 'a Mihon'} extension to ${kind === 'anime' ? 'watch' : 'read'} it here.`}</p>{!sources.length && <button type="button" className="btn" onClick={() => nav.go('extensions')}>Open extensions</button>}</section>}
      {item && error && <Problem error={error} retry={reload} />}
      {item && !data && !error && <Spinner label={kind === 'manga' ? 'Getting chapters' : 'Getting episodes'} />}
      {data?.seasons?.length > 0 && <><h2 className="section-title">Seasons</h2><div className="grid">{data.seasons.map((s) => <Card key={s.key} item={{ ...s, cover: s.cover ?? data.cover }} />)}</div></>}
      {data?.chapters && <Items noun="chapter" active={active} onMark={mark} onOpen={(i) => start(i.key)} items={data.chapters.map((c) => ({ key: c.id, name: tidy(c.name, 'Chapter', c.chapterNumber), short: c.chapterNumber > 0 ? c.chapterNumber : tidy(c.name, 'Chapter'), done: c.isRead, date: day(c.uploadDate), by: c.scanlator, note: !c.isRead && c.lastPageRead > 0 ? `Page ${c.lastPageRead + 1}` : '' }))} />}
      {data?.episodes && !data.seasons.length && (episodeView !== 'list' && data.episodes.length > 0 ? <EpisodeCards show={data} media={media} active={active} onOpen={start} onMark={mark} />
        : <Items noun="episode" active={active} onMark={mark} onOpen={(i) => start(i.key)} items={data.episodes.map((e) => { const p = data.progress[e.url], no = episodeNumber(data.episodes, e), t = known.title(e, no); return { key: e.url, short: no, name: `Episode ${no}${t ? ': ' + t : ''}`, done: p?.seen, date: day(e.date), by: e.scanlator, thumb: known.picture(no) ?? anime.preview(data.source, e.preview), number: no, progress: p?.duration > 0 ? p.position / p.duration : 0, note: [e.filler && 'Filler', !p?.seen && p?.position > 0 && `Stopped at ${clock(p.position)}`].filter(Boolean).join(' · ') } })} />)}
      {relations.length > 0 && <Row title="Relations">{relations.map((r) => <div key={r.type + r.media.id} className="related"><small>{word(r.type)}</small><Card item={mediaCard(r.media, titles)} /></div>)}</Row>}
      {media?.recommendations?.length > 0 && <Row title="More like this">{media.recommendations.map((m) => <Card key={m.id} item={mediaCard(m, titles)} />)}</Row>}
      {media?.characters?.length > 0 && <Row title="Characters" className="people">{media.characters.map((c, i) => <div key={i} className="person"><Cover src={img(c.image)} title="" /><strong>{c.name}</strong><small>{word(c.role)}</small></div>)}</Row>}
      </div>
      {resetting && <ResetDialog item={data} name={name} onDone={() => { reload(); saved.reload() }} onClose={() => setResetting(false)} />}
      {picking && <PickMatch sources={sources} first={sources.find((s) => s.id === item?.source || s.name === data?.sourceName)?.id} name={media.romaji || name} onPick={choose} onClose={() => setPicking(false)} />}
    </>
  )
}
