import { useEffect, useState } from 'react'
import { anime, manga, sides } from '../api.js'
import { Logo } from '../logo.jsx'
import { Cover, Empty, Icon, Problem, Spinner, useOpen } from '../parts.jsx'
import { attempt, env, setPref, useLoad, useNav, usePrefs } from '../state.jsx'
import { img, nameOf, useMatches } from '../meta.jsx'
import { AddRepo } from './extensions.jsx'

/** Reloads when the page is shown again, since reading or watching changes these lists. */
export function useFresh(key, load, active) {
  const r = useLoad(key, load)
  const [first, set] = useState(true)
  useEffect(() => { if (first) set(false); else if (active) r.reload() }, [active]) // eslint-disable-line
  return r
}

export const both = async (what) => {
  const [m, a] = await Promise.all([manga[what](), anime[what]()])
  return [...m, ...a]
}

export function useResume() {
  const nav = useNav()
  return (h) => attempt(async () => {
    if (h.kind === 'manga') {
      const m = await manga.open(h.id)
      const at = m.chapters.findIndex((c) => c.id === h.chapterId)
      const chapter = h.done && at > 0 ? m.chapters[at - 1] : m.chapters[at]
      if (!chapter) throw new Error('That chapter is no longer listed. Open the title to pick another.')
      nav.push({ page: 'reader', manga: m, chapterId: chapter.id })
    } else {
      const s = await anime.open(h.source, h.anime)
      const at = s.episodes.findIndex((e) => e.url === h.episodeUrl)
      const episode = h.done && at > 0 ? s.episodes[at - 1] : s.episodes[at]
      if (!episode) throw new Error('That episode is no longer listed. Open the title to pick another.')
      nav.push({ page: 'player', show: s, episodeUrl: episode.url })
    }
  })
}

/** First run: one panel for each kind of extension, each carrying on from wherever it is. */
export function Welcome() {
  return (
    <div className="welcome">
      <Logo size={64} />
      <h1>Your Aniyomi and Mihon extensions, on your PC</h1>
      <p>Kumo comes with no sources of its own. Add a repository, install an extension, and what it offers shows up here.</p>
      <div className="setup"><Setup kind="anime" /><Setup kind="manga" /></div>
    </div>
  )
}

function Setup({ kind }) {
  const nav = useNav()
  const { data, error, reload } = useLoad('ext-' + kind, () => sides[kind].extensions())
  const ready = data?.extensions.filter((e) => e.installed).length
  const go = (page) => { setPref({ kind }); nav.go(page) }
  return (
    <section data-kind={kind}>
      <h2><Icon name={kind === 'anime' ? 'play' : 'book'} fill={kind === 'anime'} />{kind === 'anime' ? 'Watch with Aniyomi' : 'Read with Mihon'}</h2>
      {error ? <Problem error={error} retry={reload} /> : !data ? <Spinner />
        : env.remote ? <p>Add extensions in Kumo on the computer that runs it.</p>
          : ready ? <><p>{ready} extension{ready === 1 ? '' : 's'} installed.</p><button type="button" className="btn primary" onClick={() => go('browse')}>Open sources</button></>
            : data.repos.length ? <><p>{data.extensions.length} extensions ready to install.</p><button type="button" className="btn primary" onClick={() => go('extensions')}>Choose extensions</button></>
              : <><p>Paste the address of {kind === 'anime' ? 'an Aniyomi' : 'a Mihon'} extension repository.</p><AddRepo side={sides[kind]} onAdded={reload} /></>}
    </section>
  )
}

export function History({ active }) {
  const { data, error, reload } = useFresh('history', () => both('history'), active)
  const open = useOpen(), resume = useResume()
  const { kind, titles } = usePrefs()
  const items = (data ?? []).filter((h) => h.kind === kind).sort((a, b) => b.at - a.at)
  const groups = Map.groupBy(items, (h) => new Date(h.at).toDateString())
  const found = useMatches(items)
  if (error) return <Problem error={error} retry={reload} />
  return (
    <>
      <div className="head"><h1>History</h1></div>
      {data && !items.length && <Empty title="Nothing here yet"><p>What you {kind === 'anime' ? 'watch' : 'read'} shows up here.</p></Empty>}
      {[...groups].map(([d, list]) => (
        <section key={d} className="day">
          <h2 className="row-title">{d === new Date().toDateString() ? 'Today' : new Date(d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
          {list.map((h) => (
            <div key={h.key} className="line">
              <button type="button" className="line-main" onClick={() => open(h)}><Cover src={img(found[h.key]?.cover) ?? h.cover} title="" /><span><strong>{found[h.key] ? nameOf(found[h.key], titles) : h.title}</strong><small>{h.label}</small></span></button>
              <small>{new Date(h.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small>
              <button type="button" className="btn" onClick={() => resume(h)}>{h.done ? 'Next' : 'Resume'}</button>
            </div>
          ))}
        </section>
      ))}
    </>
  )
}
