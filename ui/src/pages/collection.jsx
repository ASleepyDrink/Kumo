import { useEffect, useState } from 'react'
import { anime, get, post } from '../api.js'
import { Card, Dialog, Empty, IconButton, Problem, Skeletons, Toggle } from '../parts.jsx'
import { attempt, env, forget, toast, useLoad, useNav } from '../state.jsx'
import { dress, useMatches } from '../meta.jsx'
import { useFresh } from './library.jsx'

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
const changed = () => { forget('shelf-'); forget('home'); forget('sources'); forget('collection') }

/** The folders Kumo looks in, and what it does with them. */
function useFolders() {
  const status = useLoad('local', () => get('/local'))
  const [busy, setBusy] = useState(false)
  const run = async (fn) => { setBusy(true); const r = await attempt(fn); setBusy(false); changed(); await status.reload(); return r }
  const add = async () => {
    const path = await attempt(() => window.desktop.pickFolder().then((p) => p ?? ''))
    if (typeof path !== 'string' || !path) return
    const r = await run(() => post('/local/add', { path }))
    if (r) toast(r.files ? `Found ${count(r.shows, 'show')} in ${count(r.files, 'video')}` : 'No videos found in that folder')
    return r
  }
  return { status, busy, add, remove: (path) => run(() => post('/local/remove', { path })), rescan: () => run(() => post('/local/refresh')), lookup: (on) => run(() => post('/local/lookup', { on })) }
}

export function Folders() {
  const { status: { data }, busy, add, remove, rescan, lookup } = useFolders()
  return (
    <>
      {data?.folders.map((f) => <div key={f.path} className="setting"><span>{f.path}{!f.ok && <small>Not available right now. Is the drive connected?</small>}</span><button type="button" className="btn" disabled={busy} onClick={() => remove(f.path)}>Remove</button></div>)}
      <div className="setting"><span>{data?.folders.length ? `${count(data.shows, 'show')}, ${count(data.files, 'video')}` : 'Video folders'}<small>Kumo only reads these folders. It never moves, renames or deletes your files.</small></span>
        {data?.folders.length > 0 && <button type="button" className="btn" disabled={busy} onClick={rescan}>Scan again</button>}
        <button type="button" className="btn" disabled={busy || !window.desktop} onClick={add}>Add folder…</button></div>
      <Toggle checked={!!data?.lookup} disabled={!data || busy} note="Sends the names of your shows, as read from the files, to AniList to get posters and descriptions." onChange={lookup}>Look up artwork for your files</Toggle>
      {data && !data.convert && <p className="note">ffmpeg wasn’t found, so videos a device can’t play won’t be converted.</p>}
    </>
  )
}

export function Collection({ active }) {
  const nav = useNav()
  const { status, busy, add, rescan } = useFolders()
  const { data: items, error, reload } = useFresh('collection', async () => {
    const all = []
    for (let page = 1; ; page++) { const r = await anime.browse('local', 'popular', page); all.push(...r.items); if (!r.hasNext) return all }
  }, active)
  const [find, setFind] = useState('')
  const s = status.data
  const found = useMatches(s?.lookup ? items : null)
  // Posters arrive a little after the scan.
  useEffect(() => { if (!active || !items?.length || !s?.lookup) return; const t = setInterval(reload, 8000); return () => clearInterval(t) }, [active, items?.length, s?.lookup, reload])
  useEffect(() => { reload() }, [s?.files, reload])
  const shown = items?.filter((x) => x.title.toLowerCase().includes(find.toLowerCase()))
  return (
    <>
      <div className="head"><h1>My files</h1><span className="gap" />
        {items?.length > 0 && <input className="field" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Filter by title" aria-label="Filter by title" />}
        {!env.remote && items?.length > 0 && <><IconButton icon="refresh" label="Scan again" className={busy ? 'spin' : ''} disabled={busy} onClick={rescan} /><button type="button" className="btn" disabled={busy} onClick={add}>Add folder…</button></>}
      </div>
      {error && <Problem error={error} retry={reload} />}
      {s?.trouble.map((t) => <p key={t} className="note">{t}</p>)}
      {!items && !error && <div className="grid"><Skeletons /></div>}
      {items && !items.length && s && (env.remote
        ? <Empty title="No videos yet"><p>Add a video folder in Kumo on the computer that runs it.</p></Empty>
        : <Empty title={s.folders.length ? 'No videos found in your folders' : 'Your own videos, all in one place'}><p>Choose the folder where you keep your anime. Kumo sorts the files into shows and episodes and leaves the files as they are.</p><button type="button" className="btn primary" disabled={busy || !window.desktop} onClick={add}>{busy ? 'Scanning…' : 'Choose a folder'}</button></Empty>)}
      {shown?.length > 0 && <div className="grid">{shown.map((x) => <Card key={x.key} item={dress(x, found[x.key])} />)}</div>}
      {items?.length > 0 && !shown.length && <Empty title="Nothing matches that title" />}
      {!env.remote && items?.length > 0 && <p className="note"><button type="button" className="link-btn" onClick={() => nav.go('settings')}>Manage folders in Settings</button></p>}
    </>
  )
}

/** Turning on access from other devices, and what to type into them. */
export function Sharing() {
  const { data, reload } = useLoad('share', () => get('/share'))
  const [ask, setAsk] = useState(false)
  const [help, setHelp] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = async (on) => { setBusy(true); await attempt(() => post('/share', { on })); await reload(); setBusy(false) }
  const copy = (text) => attempt(() => navigator.clipboard.writeText(text), 'Copied')
  return (
    <>
      <Toggle checked={!!data?.on} disabled={!data || busy} note="Phones, tablets and TVs on your home network can watch and read here in their browser while Kumo is open." onChange={(on) => (on ? setAsk(true) : set(false))}>Use Kumo on other devices</Toggle>
      {data?.on && <>
        <div className="setting"><span>Address<small className="big-text">{data.url}</small></span><button type="button" className="btn" onClick={() => copy(data.url)}>Copy</button></div>
        <div className="setting"><span>Password<small className="big-text">{data.password}</small></span><button type="button" className="btn" onClick={() => copy(data.password)}>Copy</button></div>
        <div className="setting"><span>{count(data.devices.length, 'device')} signed in<small>{data.devices.map((d) => d.name).join(', ') || 'None yet'}</small></span><button type="button" className="btn" disabled={busy} onClick={() => attempt(async () => { await post('/share/reset'); await reload() }, 'New password set. Every device was signed out.')}>New password</button></div>
      </>}
      {data?.on && <div className="setting"><span>Get the app<small>There’s a Kumo app for Android. iPhones and iPads can add it to the home screen.</small></span><button type="button" className="btn" onClick={() => setHelp(true)}>Show me how</button></div>}
      {help && (
        <Dialog title="Kumo on your phone or tablet" onClose={() => setHelp(false)}>
          <div className="steps">
            <h3>Android</h3>
            <ol><li>On the phone or tablet, open <code>{data.url}/kumo.apk</code> in any browser to download the Kumo app.</li><li>Open the download and allow your browser to install apps if Android asks.</li><li>Open Kumo, then enter the address <code>{data.url}</code> and the password shown here.</li></ol>
            <button type="button" className="btn" onClick={() => copy(data.url + '/kumo.apk')}>Copy download link</button>
            <h3>iPhone and iPad</h3>
            <ol><li>Open {data.url} in Safari and sign in.</li><li>Tap Share, then Add to Home Screen.</li><li>Open Kumo from its icon and sign in once more.</li></ol>
          </div>
        </Dialog>
      )}
      {ask && (
        <Dialog title="Open Kumo to your home network?" onClose={() => setAsk(false)}>
          <p>Devices on your network can sign in with a password Kumo makes for you. They share this computer’s list and progress, but can’t change extensions or folders.</p>
          <p>Windows may ask about Java. Allow private networks only. The connection isn’t encrypted, so don’t use this on public Wi-Fi.</p>
          <footer><button type="button" className="btn" onClick={(e) => e.currentTarget.closest('dialog').close()}>Cancel</button><button type="button" className="btn primary" onClick={(e) => { e.currentTarget.closest('dialog').close(); set(true) }}>Turn on</button></footer>
        </Dialog>
      )}
    </>
  )
}
