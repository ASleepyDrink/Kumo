import { useState } from 'react'
import { sides } from '../api.js'
import { Dialog, Empty, IconButton, Problem, SourceIcon, Spinner, appOf, langName } from '../parts.jsx'
import { attempt, forget, toast, useLoad, usePrefs } from '../state.jsx'

export function Extensions() {
  const { kind, nsfw } = usePrefs()
  const side = sides[kind]
  const { data, error, reload } = useLoad('ext-' + kind, () => side.extensions())
  const [find, setFind] = useState('')
  const [lang, setLang] = useState('')
  const [repos, setRepos] = useState(false)
  const [working, setWorking] = useState({})
  const [busy, setBusy] = useState(false)

  const act = async (e, what, done) => {
    setWorking((w) => ({ ...w, [e.pkg]: true }))
    await attempt(what, done)
    forget('sources-'); forget('shelf-sources')
    await reload()
    setWorking((w) => ({ ...w, [e.pkg]: false }))
  }
  const refresh = async () => {
    setBusy(true)
    const r = await attempt(() => side.refreshExtensions())
    r?.errors?.forEach((x) => toast(x, true))
    await reload()
    setBusy(false)
  }
  const list = (data?.extensions ?? []).filter((e) => (nsfw || !e.nsfw || e.installed) && e.name.toLowerCase().includes(find.trim().toLowerCase()) && (!lang || e.lang === lang))
  const groups = [['Updates', list.filter((e) => e.hasUpdate)], ['Installed', list.filter((e) => e.installed && !e.hasUpdate)], ['Available', list.filter((e) => !e.installed)]]
  const langs = [...new Set((data?.extensions ?? []).map((e) => e.lang))].sort((a, b) => langName(a).localeCompare(langName(b)))

  return (
    <>
      <div className="head"><h1>{appOf(kind)} extensions</h1><span className="gap" />
        {data?.extensions.length > 0 && <>
          <input className="field" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find an extension" aria-label="Find an extension" />
          <select className="field" aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value)}><option value="">All languages</option>{langs.map((l) => <option key={l} value={l}>{langName(l)}</option>)}</select>
        </>}
        {data?.repos.length > 0 && <><button type="button" className="btn" onClick={() => setRepos(true)}>Repositories</button><IconButton icon="refresh" label="Check for updates" className={busy ? 'spin' : ''} disabled={busy} onClick={refresh} /></>}
      </div>
      {error && <Problem error={error} retry={reload} />}
      {!data && !error && <Spinner />}
      {data && !data.repos.length && !data.extensions.some((e) => e.installed) && (
        <div className="empty"><h2>Add {kind === 'manga' ? 'a Mihon' : 'an Aniyomi'} repository</h2>
          <p>Kumo comes with no sources. Paste the address of a repository index to see its extensions.</p>
          <AddRepo side={side} onAdded={reload} />
        </div>
      )}
      {data?.extensions.length > 0 && !list.length && <Empty title="Nothing matches" />}
      {data?.extensions.length > 0 && <p className="note lead">{data.extensions.filter((e) => e.installed).length} installed from {data.repos.length} {data.repos.length === 1 ? 'repository' : 'repositories'}. {kind === 'anime' ? 'Switch to Read for Mihon extensions.' : 'Switch to Watch for Aniyomi extensions.'}</p>}
      {groups.map(([name, items]) => items.length > 0 && (
        <section key={name}>
          <h2 className="row-title">{name} <small>{items.length}</small></h2>
          <div className="exts">
            {items.map((e) => (
              <div key={e.pkg} className="ext">
                <SourceIcon src={e.icon} name={e.name} />
                <span><strong>{e.name}</strong><small>{langName(e.lang)} · {e.version}{e.nsfw && ' · 18+'}{e.torrent && ' · Torrent, not supported'}</small>{e.error && <small className="bad">{e.error}</small>}</span>
                {working[e.pkg] ? <Spinner /> : <>
                  {e.hasUpdate && <button type="button" className="btn primary" onClick={() => act(e, () => side.install(e.pkg, true), `${e.name} updated`)}>Update</button>}
                  {e.installed ? <button type="button" className="btn" onClick={() => act(e, () => side.uninstall(e.pkg), `${e.name} removed`)}>Remove</button>
                    : <button type="button" className="btn" onClick={() => act(e, () => side.install(e.pkg), `${e.name} installed`)}>Install</button>}
                </>}
              </div>
            ))}
          </div>
        </section>
      ))}
      {repos && (
        <Dialog title={`${kind === 'manga' ? 'Mihon' : 'Aniyomi'} repositories`} onClose={() => setRepos(false)}>
          {data.repos.map((r) => (
            <div key={r.url} className="ext"><span><strong>{r.name}</strong><small>{r.url}</small></span>
              <button type="button" className="btn" onClick={async () => { await attempt(() => side.removeRepo(r.url), `${r.name} removed`); reload() }}>Remove</button></div>
          ))}
          <AddRepo side={side} onAdded={reload} />
          <p className="note">Extensions run code on this computer. Only add repositories you trust.</p>
        </Dialog>
      )}
    </>
  )
}

export function AddRepo({ side, onAdded }) {
  const [url, set] = useState('')
  const [state, setState] = useState({})
  const add = async (e) => {
    e.preventDefault()
    setState({ busy: true })
    try {
      const r = await side.addRepo(url)
      toast(`${r.name} added`)
      set(''); setState({}); onAdded()
    } catch (error) { setState({ error }) }
  }
  return (
    <form className="add" onSubmit={add}>
      <input className="field" required value={url} onChange={(e) => set(e.target.value)} placeholder={side.kind === 'manga' ? 'https://…/index.pb' : 'https://…/index.min.json'} aria-label="Repository address" spellCheck="false" />
      <button type="submit" className="btn primary" disabled={state.busy}>{state.busy ? 'Adding…' : 'Add'}</button>
      {state.error && <p className="bad">{state.error.message}</p>}
    </form>
  )
}
