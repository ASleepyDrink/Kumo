import { Component, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { get } from './api.js'
import { Problem, Spinner } from './parts.jsx'
import { Browse, Source } from './pages/browse.jsx'
import { Discover, Schedule, Search } from './pages/discover.jsx'
import { Entry } from './pages/entry.jsx'
import { Extensions } from './pages/extensions.jsx'
import { Home, Lists } from './pages/home.jsx'
import { History } from './pages/library.jsx'
import { Collection } from './pages/collection.jsx'
import { Player } from './pages/player.jsx'
import { Reader } from './pages/reader.jsx'
import { Updates } from './pages/updates.jsx'
import { Settings } from './pages/settings.jsx'
import { Icon, IconButton } from './parts.jsx'
import { Logo } from './logo.jsx'
import { Sidebar } from './sidebar.jsx'
import { Nav, env, loadPrefs, usePrefs, useToasts } from './state.jsx'
import './style.css'

const PAGES = { home: Home, updates: Updates, schedule: Schedule, discover: Discover, search: Search, library: Lists, collection: Collection, history: History, browse: Browse, source: Source, extensions: Extensions, settings: Settings, entry: Entry, reader: Reader, player: Player }
/** Watching or reading: what decides a page's color. */
const kindOf = (p) => p.kind ?? p.source?.kind ?? (p.show ? 'anime' : p.manga ? 'manga' : undefined)

/** Keeps a fault on one page from taking the whole window with it. */
class Guard extends Component {
  state = {}
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) { console.error(error) }
  render() { return this.state.error ? <Problem error={this.state.error} retry={() => this.setState({ error: null })} /> : this.props.children }
}

function App() {
  const [stack, set] = useState([{ page: 'home', id_: 0 }])
  const { kind } = usePrefs()
  useEffect(() => { document.documentElement.dataset.kind = kind }, [kind])
  const nav = useMemo(() => {
    let n = 1
    if (env.remote) {
      // On phones and tablets the system's Back button and gesture walk the same trail as the app's own.
      const seen = [[{ page: 'home', id_: 0 }]]
      let at = 0
      const put = (next) => { seen.length = at + 1; seen[++at] = next; history.pushState({ at }, ''); set(next) }
      history.replaceState({ at: 0 }, '')
      addEventListener('popstate', (e) => { at = Math.min(e.state?.at ?? 0, seen.length - 1); set(seen[at]) })
      return {
        push: (p) => put([...seen[at], { ...p, id_: n++ }]),
        replace: (p) => { seen[at] = [...seen[at].slice(0, -1), { ...p, id_: n++ }]; set(seen[at]) },
        back: () => { if (seen[at].length > 1) history.back() },
        go: (page, more) => { if (seen[at].length === 1 && seen[at][0].page === page && !more) document.querySelector(".page[data-active='true']")?.scrollTo({ top: 0, behavior: 'smooth' }); else put([{ ...more, page, id_: n++ }]) },
      }
    }
    return {
      push: (p) => set((s) => [...s, { ...p, id_: n++ }]),
      replace: (p) => set((s) => [...s.slice(0, -1), { ...p, id_: n++ }]),
      back: () => set((s) => (s.length > 1 ? s.slice(0, -1) : s)),
      go: (page, more) => set([{ ...more, page, id_: n++ }]),
    }
  }, [])

  useEffect(() => {
    const mouse = (e) => { if (e.button === 3) { e.preventDefault(); nav.back() } }
    const key = (e) => {
      if (e.altKey && e.key === 'ArrowLeft') nav.back()
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); const box = document.querySelector('.page[data-active=true] #search'); box ? box.select() : nav.go('search') }
    }
    addEventListener('mouseup', mouse); addEventListener('keydown', key)
    return () => { removeEventListener('mouseup', mouse); removeEventListener('keydown', key) }
  }, [nav])

  return (
    <Nav.Provider value={nav}>
      <Sidebar nav={nav} stack={stack} />
      <header className="strip" data-deep={stack.length > 1 || undefined}>
        <IconButton icon="back" label="Back" disabled={stack.length < 2} onClick={nav.back} />
        <button type="button" className="search-open" aria-label="Search" onClick={() => nav.go('search')}><Icon name="search" /><span>Search your sources and AniList</span><kbd>Ctrl K</kbd></button>
      </header>
      <main>
        {/* Pages underneath stay mounted, so going back keeps their scroll position and results. */}
        {stack.map((p, i) => {
          const Page = PAGES[p.page]
          const active = i === stack.length - 1
          const full = p.page === 'reader'
          return <section key={p.id_} className={full ? 'page full' : 'page'} data-kind={kindOf(p)} inert={!active} data-active={active}><Guard><Page {...p} active={active} /></Guard></section>
        })}
      </main>
      <Toasts />
    </Nav.Provider>
  )
}

const Toasts = () => <div className="toasts" role="status">{useToasts().map((t) => <div key={t.id} className={t.bad ? 'bad' : ''}>{t.text}</div>)}</div>

function Boot() {
  const [state, set] = useState({})
  useEffect(() => {
    let stop = false
    const poll = async () => {
      try {
        const h = await get('/health')
        if (h.error) return set({ error: new Error(h.error) })
        if (h.ready) { env.remote = !!h.remote; if (env.remote) document.documentElement.classList.add('remote'); loadPrefs((await get('/settings')).ui); return set({ ready: true }) }
      } catch (error) { return set({ error }) }
      if (!stop) setTimeout(poll, 150)
    }
    poll()
    return () => { stop = true }
  }, [])
  if (state.error) return <div className="boot"><Problem error={state.error} /></div>
  return state.ready ? <Guard><App /></Guard> : <div className="boot"><Logo size={84} /><Spinner label="Starting your extensions" /></div>
}

createRoot(document.getElementById('root')).render(<Boot />)
