import { get, gql, post } from '../api.js'
import { Dialog, Tabs, Toggle, langName } from '../parts.jsx'
import { attempt, env, forget, setPref, toast, useLoad, usePrefs } from '../state.jsx'
import { useState } from 'react'
import { sides } from '../api.js'
import { chosenLangs } from './shelves.jsx'
import { Folders, Sharing } from './collection.jsx'

export const MODES = [['rtl', 'Right to left'], ['ltr', 'Left to right'], ['strip', 'Vertical strip']]

function Languages() {
  const prefs = usePrefs()
  const { data } = useLoad('shelf-sources-all', () => Promise.all([sides.anime.sources(), sides.manga.sources()]))
  const on = chosenLangs(prefs)
  const all = [...new Set([...(data ?? []).flat().map((s) => s.lang), ...on])].filter((l) => l !== 'local').sort((a, b) => langName(a).localeCompare(langName(b)))
  return <div className="langs">{all.map((l) => <label key={l} className="tick"><input type="checkbox" checked={on.includes(l)} onChange={(e) => setPref({ sourceLangs: e.target.checked ? [...on, l] : on.filter((x) => x !== l) })} />{langName(l)}</label>)}</div>
}

export function Settings() {
  const p = usePrefs()
  const engine = useLoad('settings', () => get('/settings'))
  const info = useLoad('info', () => window.desktop?.info() ?? Promise.resolve({}))
  const cache = useLoad('anilist-status', () => (env.remote ? Promise.resolve(null) : get('/meta/status')))
  const [ask, setAsk] = useState(false)
  const webview = String(engine.data?.webview) === 'true'
  const setWebview = (on) => attempt(async () => {
    await post('/settings', { key: 'webview', value: on })
    await gql(`mutation($i: SetSettingsInput!) { setSettings(input: $i) { clientMutationId } }`, { i: { settings: { kcefEnabled: on } } })
    engine.reload()
    toast(on ? 'Downloading the browser helper in the background' : 'Browser helper turned off')
  })
  return (
    <div className="narrow">
      <div className="head"><h1>Settings</h1></div>
      {!env.remote && <>
        <h2 className="row-title">Your files</h2>
        <Folders />
        <h2 className="row-title">Other devices</h2>
        <Sharing />
      </>}
      <h2 className="row-title">Reading</h2>
      <div className="setting"><span>Page direction<small>For new chapters. You can change it while reading.</small></span><Tabs label="Page direction" value={p.readerMode} options={MODES} onChange={(readerMode) => setPref({ readerMode })} /></div>
      <h2 className="row-title">Watching</h2>
      <Toggle checked={p.autoplay} onChange={(autoplay) => setPref({ autoplay })}>Play the next episode automatically</Toggle>
      <Toggle checked={p.subtitles} onChange={(subtitles) => setPref({ subtitles })}>Turn on subtitles when a video has them</Toggle>
      <div className="setting"><span>Subtitle size</span><input type="range" min="60" max="180" step="10" value={p.subtitleSize} aria-label="Subtitle size" onChange={(e) => setPref({ subtitleSize: +e.target.value })} /><output>{p.subtitleSize}%</output></div>
      {window.desktop && <div className="setting"><span>mpv<small>{info.data?.mpv ?? 'Not found. mpv plays formats the built-in player can’t.'}</small></span><button type="button" className="btn" onClick={() => attempt(async () => { await window.desktop.pickMpv(); info.reload() })}>Choose…</button></div>}
      <h2 className="row-title">Sources</h2>
      <Toggle checked={p.nsfw} onChange={(nsfw) => setPref({ nsfw })}>Show 18+ extensions and sources</Toggle>
      {!env.remote && <Toggle checked={webview} disabled={!engine.data} note="Some sites check that you’re using a browser. This runs a hidden Chromium to pass those checks. Turning it on downloads about 270 MB." onChange={(on) => (on ? setAsk(true) : setWebview(false))}>Browser helper</Toggle>}
      <div className="setting"><span>Languages<small>Which sources to search and show.</small></span></div>
      <Languages />
      <h2 className="row-title">AniList</h2>
      <div className="setting"><span>Titles<small>Used wherever AniList knows a title.</small></span><Tabs label="Titles" value={p.titles} options={[['english', 'English'], ['romaji', 'Romaji']]} onChange={(titles) => setPref({ titles })} /></div>
      {!env.remote && <div className="setting"><span>Saved details and pictures<small>{cache.data ? `${cache.data.titles} titles, ${Math.max(1, Math.round(cache.data.bytes / 1048576))} MB. ` : ''}Kumo keeps what AniList sends, so it rarely has to ask twice. Titles from your sources are sent to AniList to find them.</small></span><button type="button" className="btn" onClick={() => attempt(async () => { await post('/meta/clear'); forget('meta'); cache.reload() }, 'Cleared. Details will be downloaded again as needed.')}>Clear</button></div>}
      {env.app && <><h2 className="row-title">This device</h2><div className="setting"><span>Connected to<small>{location.host}</small></span><a className="btn" href="kumo://server">Disconnect</a></div></>}
      <h2 className="row-title">About</h2>
      {!env.remote && <div className="setting"><span>Kumo {info.data?.version}<small>Library, progress and extensions are stored in {info.data?.dataDir}</small></span><button type="button" className="btn" onClick={() => window.desktop?.openData()}>Open folder</button></div>}
      <p className="note">Kumo is a desktop client for Aniyomi and Mihon extensions. It isn’t affiliated with either project. Details and artwork come from AniList, and episode pictures from ani.zip. Mihon extensions run on Suwayomi-Server (MPL-2.0). Aniyomi extensions run on Aniyomi’s source API (Apache-2.0).</p>
      {ask && (
        <Dialog title="Download the browser helper?" onClose={() => setAsk(false)}>
          <p>About 270 MB of Chromium is downloaded from JetBrains’ GitHub releases and kept in Kumo’s data folder.</p>
          <footer><button type="button" className="btn" onClick={(e) => e.currentTarget.closest('dialog').close()}>Cancel</button><button type="button" className="btn primary" onClick={(e) => { e.currentTarget.closest('dialog').close(); setWebview(true) }}>Download</button></footer>
        </Dialog>
      )}
    </div>
  )
}
