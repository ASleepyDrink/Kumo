import { useEffect, useState } from 'react'
import { sides } from './api.js'
import { Logo } from './logo.jsx'
import { Dialog, Icon, SourceIcon, appOf } from './parts.jsx'
import { settled } from './standing.js'
import { both } from './pages/library.jsx'
import { useShelfSources } from './pages/shelves.jsx'
import { env, setPref, useLoad, usePrefs } from './state.jsx'

const NAV = [['home', 'Home', 'home'], ['updates', 'Updates', 'bell'], ['library', 'Library', 'library'], ['discover', 'Discover', 'browse'], ['schedule', 'Schedule', 'calendar', 'anime'], ['collection', 'My files', 'folder', 'anime'], ['history', 'History', 'history']]
/** What a phone keeps in reach; the rest is under More. */
const TABS = ['home', 'discover', 'library', 'updates']
/** Pages that show either side, so switching keeps you where you are. */
const SHARED = ['home', 'updates', 'library', 'discover', 'history', 'browse', 'extensions']

/** The sources kept in the sidebar: the ones you pinned, or the first few until you pin some. */
export function usePins(kind) {
  const { pins } = usePrefs()
  const { order } = useShelfSources(kind)
  const all = (order ?? []).filter((s) => s.id !== 'local')
  const mine = pins?.[kind]
  const list = mine ? mine.map((id) => all.find((s) => s.id === id)).filter(Boolean) : all.slice(0, 5)
  const toggle = (id) => { const now = list.map((s) => s.id); setPref({ pins: { ...pins, [kind]: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] } }) }
  return { list, toggle, has: (id) => list.some((s) => s.id === id) }
}

export function Sidebar({ nav, stack }) {
  const { kind } = usePrefs()
  const root = stack[0]
  const { data, reload } = useLoad('home-library', () => both('library'))
  useEffect(() => { reload() }, [stack.length, reload])
  const waiting = (data ?? []).filter((x) => x.kind === kind && x.left > 0 && !settled(x)).length
  const ext = useLoad('ext-' + kind, () => (env.remote ? Promise.resolve(null) : sides[kind].extensions()))
  const newer = (ext.data?.extensions ?? []).filter((e) => e.hasUpdate).length
  const { list } = usePins(kind)
  const swap = (k) => { if (k === kind) return; setPref({ kind: k }); document.querySelector(".page[data-active='true']")?.scrollTo(0, 0); if (stack.length > 1 || !SHARED.includes(root.page)) nav.go('home') }
  const [more, setMore] = useState(false)
  useEffect(() => setMore(false), [root.id_])
  const pages = NAV.filter(([, , , only]) => !only || only === kind)
  const item = (id, label, icon, count, className = '') => (
    <button key={id} type="button" className={'side-item ' + className} aria-current={root.page === id ? 'page' : undefined} onClick={() => nav.go(id)}><Icon name={icon} /><span>{label}</span>{count > 0 && <b className="count">{count > 99 ? '99+' : count}</b>}</button>
  )
  return (
    <div className="sidebar">
      <div className="side-top">
        <button type="button" className="wordmark" aria-label="Kumo home" onClick={() => nav.go('home')}><Logo /><span>kumo</span></button>
        <div className="mode" role="group" aria-label="Watch or read" data-at={kind}>
          <button type="button" aria-pressed={kind === 'anime'} title="Anime, from Aniyomi extensions" onClick={() => swap('anime')}><Icon name="play" fill />Watch</button>
          <button type="button" aria-pressed={kind === 'manga'} title="Manga, from Mihon extensions" onClick={() => swap('manga')}><Icon name="book" />Read</button>
        </div>
      </div>
      <nav className="side-nav" aria-label="Main">
        {pages.map(([id, label, icon]) => item(id, label, icon, id === 'updates' ? waiting : 0))}
      </nav>
      <section className="side-sources" aria-label={`${appOf(kind)} sources`}>
        <button type="button" className="side-title" aria-current={root.page === 'browse' ? 'page' : undefined} onClick={() => nav.go('browse')}>Sources<Icon name="next" /></button>
        {list.map((s) => <button key={s.id} type="button" className="side-item" aria-current={root.page === 'source' && root.source.id === s.id ? 'page' : undefined} onClick={() => nav.go('source', { source: s })}><SourceIcon src={s.icon} name={s.name} /><span>{s.name}</span></button>)}
        {ext.data && !list.length && <p>{appOf(kind)} sources you install show up here.</p>}
      </section>
      <div className="side-end">
        {!env.remote && item('extensions', 'Extensions', 'extensions', newer)}
        {item('settings', 'Settings', 'settings')}
      </div>
      <nav className="tab-bar" aria-label="Main">
        {TABS.map((id) => { const [, label, icon] = NAV.find(([x]) => x === id); return item(id, label, icon, id === 'updates' ? waiting : 0) })}
        <button type="button" className="side-item" aria-haspopup="dialog" aria-current={TABS.includes(root.page) || root.page === 'search' ? undefined : 'page'} onClick={() => setMore(true)}><Icon name="menu" /><span>More</span></button>
      </nav>
      {more && (
        <Dialog title="More" side="sheet" onClose={() => setMore(false)}>
          <div className="more-grid">
            {pages.filter(([id]) => !TABS.includes(id)).map(([id, label, icon]) => item(id, label, icon))}
            {item('browse', 'Sources', 'web2')}
            {!env.remote && item('extensions', 'Extensions', 'extensions', newer)}
            {item('settings', 'Settings', 'settings')}
          </div>
          {list.length > 0 && <><h3>Your {appOf(kind)} sources</h3>
            <div className="more-sources">{list.map((s) => <button key={s.id} type="button" className="side-item" onClick={() => nav.go('source', { source: s })}><SourceIcon src={s.icon} name={s.name} /><span>{s.name}</span><Icon name="next" /></button>)}</div></>}
        </Dialog>
      )}
    </div>
  )
}
