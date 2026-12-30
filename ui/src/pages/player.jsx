import Hls from 'hls.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { anime } from '../api.js'
import { Cover, Icon, IconButton, Score, Spinner, clock } from '../parts.jsx'
import { episodeNumber, formatName, img, latin, nameOf, useEpisodes, useMedia, when } from '../meta.jsx'
import { EpisodeCards } from './entry.jsx'
import { PictureSubtitles } from './pgs.jsx'
import { setPref, toast, useNav, usePrefs } from '../state.jsx'

const SEEN = 0.9

/** The full English track if there is one, rather than one that only covers signs. */
const bestSub = (list) => {
  const en = list.map((s, i) => [s.label ?? '', i]).filter(([l]) => /eng|\ben\b/i.test(l))
  return (en.find(([l]) => !/sign|song|forced/i.test(l)) ?? en[0])?.[1] ?? (list.length ? 0 : -1)
}

export function Player({ show, media: given, episodeUrl, active }) {
  const { media } = useMedia('anime', show.title, given)
  const known = useEpisodes(media)
  const nav = useNav()
  const prefs = usePrefs()
  const [url, setUrl] = useState(episodeUrl)
  const [groups, setGroups] = useState(null)
  const [choice, setChoice] = useState(null)
  const [video, setVideo] = useState(null)
  const [error, setError] = useState(null)
  const [t, setT] = useState({ now: 0, end: 0, buffered: 0, paused: true, waiting: true })
  const [ui, setUi] = useState(true)
  const [menu, setMenu] = useState(false)
  const [sub, setSub] = useState(-1)
  const [inner, setInner] = useState([])
  const [levels, setLevels] = useState(null)
  const [external, setExternal] = useState(false)
  const [tracks, setTracks] = useState(null)
  const [side, setSide] = useState(0)
  const [silent, setSilent] = useState(false)
  const sideEl = useRef()
  const el = useRef(), root = useRef(), hls = useRef(), hide = useRef(), resume = useRef(0), run = useRef(0), progress = useRef({ ...show.progress }), lastSave = useRef(0), spot = useRef({ now: 0, end: 0 })

  const episodes = show.episodes
  const index = episodes.findIndex((e) => e.url === url)
  const episode = episodes[index], next = episodes[index - 1]
  const labelOf = (e) => { const n = episodeNumber(episodes, e), t = known.title(e, n); return media?.format === 'MOVIE' && episodes.length === 1 ? 'Movie' : `Episode ${n}${t ? ': ' + t : ''}` }
  const label = episode ? labelOf(episode) : ''
  // Tracks the source lists, then any the stream itself carries.
  const subs = [...(video?.subtitles ?? []), ...inner]
  const labelNow = useRef(label); labelNow.current = label

  // ---- finding something to play ----

  const pick = useCallback(async (v, mine = ++run.current) => {
    setError(null); setVideo(null); setChoice(v.id)
    try {
      const r = await anime.resolve(v.id)
      if (mine === run.current) setVideo(r)
      return true
    } catch (e) { if (mine === run.current) setError(e.message); return false }
  }, [])

  const expand = useCallback(async (g) => {
    const videos = await anime.hoster(g.id)
    setGroups((all) => all?.map((x) => (x.id === g.id ? { ...x, videos } : x)))
    return videos
  }, [])

  const find = useCallback(async () => {
    const mine = ++run.current
    setGroups(null); setVideo(null); setError(null); setChoice(null); setSub(-1); setLevels(null); setTracks(null); setInner([]); setSide(0); setMenu(false)
    spot.current = { now: 0, end: 0 }
    setT({ now: 0, end: 0, buffered: 0, paused: true, waiting: true })
    const saved = progress.current[url]
    resume.current = saved && !saved.seen ? saved.position : 0
    try {
      const list = await anime.videos(show.source, episode)
      if (mine !== run.current) return
      setGroups(list)
      let why = 'The source has no videos for this episode.'
      // Go down the source's own order until one opens.
      for (const g of list) {
        let videos = g.videos
        if (!videos) try { videos = await expand(g) } catch (e) { why = e.message; continue }
        if (mine !== run.current) return
        const order = [...videos.filter((v) => v.preferred), ...videos.filter((v) => !v.preferred)]
        for (const v of order.slice(0, 3)) {
          if (await pick(v, mine)) return
          if (mine !== run.current) return
        }
        if (videos.length) why = 'None of this server’s videos opened.'
      }
      setError(why)
    } catch (e) { if (mine === run.current) setError(e.message) }
  }, [url]) // eslint-disable-line
  useEffect(() => { find(); return () => { run.current++ } }, [find])

  // ---- progress ----

  const save = useCallback((position, duration) => {
    if (!(duration > 0) || position < 1) return
    const seen = position / duration >= SEEN || !!progress.current[url]?.seen
    progress.current[url] = { position, duration, seen }
    lastSave.current = position
    anime.saveProgress(show, [{ url, name: labelNow.current, position, duration, seen }]).catch((e) => toast(e.message, true))
  }, [url]) // eslint-disable-line
  // The element is already gone when cleanup runs, so this uses the last position it reported.
  const saveNow = useCallback(() => save(spot.current.now, spot.current.end), [save])
  useEffect(() => saveNow, [saveNow])

  // ---- playback ----

  /** Your own files have a converted version to fall back on; everything else can only say so. */
  const converted = groups?.flatMap((g) => g.videos ?? []).find((v) => v.fallback && v.id !== choice)
  const cantPlay = () => {
    if (!converted) return setError('The built-in player can’t play this format.')
    if (spot.current.now > 1) resume.current = spot.current.now
    pick(converted)
  }

  useEffect(() => {
    const v = el.current
    if (!v || !video || external) return
    setSilent(false); setInner([])
    const fail = () => cantPlay()
    if (video.kind === 'dash') return fail()
    if (video.kind === 'hls') {
      // iPhones play this kind themselves.
      if (!Hls.isSupported() && v.canPlayType('application/vnd.apple.mpegurl')) v.src = video.url + (resume.current ? '#t=' + resume.current : '')
      else {
      const h = new Hls({ startPosition: resume.current || -1, maxBufferLength: 60 })
      let recovered = false
      h.on(Hls.Events.MANIFEST_PARSED, (_e, d) => setLevels(d.levels.length > 1 ? { list: d.levels.map((l) => (l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps`)), at: -1 } : null))
      h.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, d) => setTracks(d.audioTracks.length > 1 ? { list: d.audioTracks.map((a, i) => a.name || a.lang || `Track ${i + 1}`), at: Math.max(0, h.audioTrack) } : null))
      h.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_e, d) => {
        const list = d.subtitleTracks.map((s, hls) => ({ label: s.name || s.lang || `Track ${hls + 1}`, hls }))
        setInner(list)
        if (list.length && !video.subtitles.length && prefs.subtitles) setSub(bestSub(list))
      })
      h.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; return h.recoverMediaError() }
        d.type === Hls.ErrorTypes.NETWORK_ERROR ? setError('The video stopped loading. Try another server.') : fail()
      })
      h.loadSource(video.url); h.attachMedia(v); hls.current = h
      }
    } else {
      v.src = video.url
      if (resume.current) v.addEventListener('loadedmetadata', () => { v.currentTime = resume.current }, { once: true })
    }
    v.volume = prefs.volume; v.playbackRate = prefs.speed
    v.play().catch(() => {})
    setSub(prefs.subtitles ? bestSub(video.subtitles) : -1)
    return () => { hls.current?.destroy(); hls.current = null }
  }, [video, external]) // eslint-disable-line

  useEffect(() => {
    el.current?.querySelectorAll('track').forEach((x) => { x.track.mode = +x.dataset.at === sub ? 'showing' : 'disabled' })
    if (hls.current) { hls.current.subtitleTrack = subs[sub]?.hls ?? -1; hls.current.subtitleDisplay = true }
  }, [sub, video, external, inner]) // eslint-disable-line
  useEffect(() => { if (!active) el.current?.pause() }, [active])

  // Sound that comes as its own file plays in a second element that follows the video.
  const extra = video?.audio[side]
  useEffect(() => {
    const v = el.current, a = sideEl.current
    if (!v || !a || !extra) return
    let h
    if (extra.kind === 'hls') { h = new Hls(); h.loadSource(extra.url); h.attachMedia(a) } else a.src = extra.url
    const follow = () => {
      a.volume = v.volume; a.muted = v.muted; a.playbackRate = v.playbackRate
      if (Math.abs(a.currentTime - v.currentTime) > 0.25) a.currentTime = v.currentTime
      if (v.paused || v.seeking || v.readyState < 3) a.pause()
      else if (a.paused) a.play().catch(() => {})
    }
    const on = ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'timeupdate', 'volumechange', 'ratechange', 'ended']
    on.forEach((n) => v.addEventListener(n, follow))
    follow()
    return () => { on.forEach((n) => v.removeEventListener(n, follow)); h?.destroy(); a.pause(); a.removeAttribute('src'); a.load() }
  }, [extra, video, external])

  const tick = () => {
    const v = el.current
    if (!v) return
    if (v.duration) spot.current = { now: v.currentTime, end: v.duration }
    const b = v.buffered
    setT({ now: v.currentTime, end: v.duration || 0, buffered: b.length ? b.end(b.length - 1) : 0, paused: v.paused, waiting: v.readyState < 3 && !v.ended })
    // Chromium drops sound it can't decode (AC-3, DTS) without any error.
    if (!v.paused && !video.audio.length && v.played.length && v.played.end(v.played.length - 1) - v.played.start(v.played.length - 1) > 4) setSilent(v.webkitAudioDecodedByteCount === 0)
    if (Math.abs(v.currentTime - lastSave.current) > 10) saveNow()
  }
  const toggle = () => { const v = el.current; if (v) v.paused ? v.play().catch(() => {}) : v.pause() }
  const seek = (by) => { const v = el.current; if (v?.duration) v.currentTime = Math.min(v.duration - 0.1, Math.max(0, v.currentTime + by)) }
  const go = (ep) => { if (ep) { saveNow(); setUrl(ep.url) } }
  // iPhones only let the video itself fill the screen.
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : root.current.requestFullscreen ? root.current.requestFullscreen() : el.current?.webkitEnterFullscreen?.())
  const leave = () => { if (document.fullscreenElement) document.exitFullscreen(); nav.back() }
  const volume = (x) => { const v = Math.min(1, Math.max(0, x)); setPref({ volume: v }); if (el.current) { el.current.volume = v; el.current.muted = false } }
  const reselect = (v) => { const now = el.current?.currentTime; if (now > 1) resume.current = now; setMenu(false); pick(v) }

  const stir = () => {
    setUi(true)
    clearTimeout(hide.current)
    hide.current = setTimeout(() => setUi(false), 2800)
  }
  useEffect(() => () => clearTimeout(hide.current), [])

  useEffect(() => {
    if (!active) return
    const key = (e) => {
      if (e.target.closest?.('select, input:not([type=range]), textarea, dialog, .pop') || document.querySelector('dialog[open], .pop-panel') || e.ctrlKey || e.altKey || e.metaKey) return
      const run = {
        ' ': toggle, k: toggle, ArrowLeft: () => seek(-5), ArrowRight: () => seek(5), j: () => seek(-10), l: () => seek(10),
        ArrowUp: () => volume(prefs.volume + 0.05), ArrowDown: () => volume(prefs.volume - 0.05), f: full, n: () => go(next),
        m: () => volume(prefs.volume ? 0 : 1), c: () => subs.length && setSub(sub < 0 ? bestSub(subs) : -1),
        Escape: () => (document.fullscreenElement ? document.exitFullscreen() : setMenu(false)),
      }[e.key]
      if (!run || (e.key === ' ' && e.target.closest?.('button'))) return
      e.preventDefault(); stir(); run()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  // ---- mpv ----

  const inMpv = async () => {
    const now = el.current?.currentTime || resume.current
    el.current?.pause()
    try {
      // mpv plays everything, so your own files go to it unconverted.
      const original = groups?.flatMap((g) => g.videos ?? []).find((v) => v.id.startsWith?.('local:file:'))
      const url = original && original.id !== choice ? (await anime.resolve(original.id)).url : video.url
      await window.desktop.playMpv({ url, title: `${title} – ${label}`, start: now, subtitles: video.subtitles.filter((s) => s.kind !== 'pictures').map((s) => s.url), audio: video.audio.map((a) => a.url) })
      setExternal(true)
    } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']*': Error: /, ''), true) }
  }
  useEffect(() => {
    if (!external) return
    return window.desktop.onMpv((s) => {
      save(s.position, s.duration)
      if (s.done) { if (s.position) resume.current = s.position; setExternal(false) }
    })
  }, [external, save])

  const mark = video?.timestamps.find((x) => t.now >= x.start && t.now < x.end - 1 && /Opening|Ending|Recap|MixedOp/.test(x.type))
  const busy = !error && !external && (!video || t.waiting)

  const title = media ? nameOf(media, prefs.titles) : show.title
  const servers = groups?.some((g) => g.name || g.videos?.length || !g.videos)
  return (
    <div className="watch">
    <div className="watch-main">
    <div className="stage">
    <div ref={root} className={'player' + (ui || t.paused || menu || error ? '' : ' quiet')} onMouseMove={stir} style={{ '--sub': prefs.subtitleSize / 100 }}>
      {video && !external && (
        <video key={video.url} ref={el} playsInline onClick={toggle} onDoubleClick={full} onTimeUpdate={tick} onPlay={tick} onPause={() => { tick(); saveNow() }} onWaiting={tick} onCanPlay={tick} onSeeked={tick} onDurationChange={tick} onProgress={tick}
          onError={() => (video.kind !== 'hls' || !hls.current) && cantPlay()}
          onEnded={() => { saveNow(); if (prefs.autoplay && next) go(next); else tick() }}>
          {video.subtitles.map((s, i) => s.kind !== 'pictures' && <track key={s.url} data-at={i} kind="subtitles" label={s.label} src={s.url + '?vtt'} />)}
        </video>
      )}
      {!external && subs[sub]?.kind === 'pictures' && <PictureSubtitles key={subs[sub].url} url={subs[sub].url} video={el} onError={() => toast('These subtitles couldn’t be read. Try another track.', true)} />}
      {video?.audio.length > 0 && !external && <audio ref={sideEl} />}
      {busy && <Spinner label={!groups ? 'Finding videos' : !video ? 'Opening video' : ''} />}
      {external && <div className="notice"><p>Playing in mpv. Your progress is being saved.</p></div>}
      {error && (
        <div className="notice">
          <p>{error}</p>
          <div className="actions">
            {video && window.desktop && <button type="button" className="btn primary" onClick={inMpv}>Open in mpv</button>}
            {groups && <button type="button" className="btn" onClick={() => setMenu(true)}>Choose another</button>}
            <button type="button" className="btn" onClick={find}>Try again</button>
          </div>
        </div>
      )}
      <div className="bar-top">
        <IconButton icon="back" label="Back" onClick={leave} />
        <span><strong>{title}</strong><small>{label}</small></span>
      </div>
      {mark && <button type="button" className="btn primary skip" onClick={() => { el.current.currentTime = mark.end }}>Skip {mark.type === 'Ending' ? 'ending' : mark.type === 'Recap' ? 'recap' : 'opening'}</button>}
      {!mark && next && !external && t.end > 300 && t.end - t.now < 45 && t.end - t.now > 0 && <button type="button" className="btn primary skip" onClick={() => go(next)}>Next episode<Icon name="next" /></button>}
      {silent && converted && !external && <button type="button" className="btn primary skip" onClick={cantPlay}>No sound? Convert it</button>}
      {silent && !converted && !(t.end - t.now < 45) && !mark && !external && window.desktop && <button type="button" className="btn primary skip" onClick={inMpv}>No sound? Open in mpv</button>}
      <div className="bar-bottom">
        <input className="seek" type="range" min="0" max={t.end || 1} step="0.1" value={t.now} aria-label="Position" aria-valuetext={clock(t.now)} disabled={!t.end}
          style={{ '--at': `${(t.now / (t.end || 1)) * 100}%`, '--buf': `${(t.buffered / (t.end || 1)) * 100}%` }}
          onChange={(e) => { el.current.currentTime = +e.target.value; setT({ ...t, now: +e.target.value }) }} />
        <div className="controls">
          <IconButton icon={t.paused ? 'play' : 'pause'} fill={t.paused} label={t.paused ? 'Play (Space)' : 'Pause (Space)'} disabled={!video || external} onClick={toggle} />
          <IconButton icon="skip" fill label="Next episode (N)" disabled={!next} onClick={() => go(next)} />
          <IconButton icon={prefs.volume ? 'volume' : 'mute'} label="Mute" onClick={() => volume(prefs.volume ? 0 : 1)} />
          <input className="volume" type="range" min="0" max="1" step="0.05" value={prefs.volume} aria-label="Volume" onChange={(e) => volume(+e.target.value)} />
          <output>{clock(t.now)} / {clock(t.end)}</output>
          <span className="gap" />
          <IconButton icon="cc" label="Subtitles (C)" aria-pressed={sub >= 0} disabled={!subs.length} onClick={() => setSub(sub < 0 ? bestSub(subs) : -1)} />
          <IconButton icon="gear" label="Servers and playback" aria-pressed={menu} onClick={() => setMenu(!menu)} />
          {document.pictureInPictureEnabled && <IconButton icon="pip" label="Picture in picture" disabled={!t.end} onClick={() => (document.pictureInPictureElement ? document.exitPictureInPicture() : el.current.requestPictureInPicture().catch((e) => toast(e.message, true)))} />}
          <IconButton icon="full" label="Full screen (F)" onClick={full} />
        </div>
      </div>
      {menu && (
        <aside className="menu" aria-label="Servers and playback">
          <header><h2>Playback</h2><IconButton icon="close" label="Close" onClick={() => setMenu(false)} /></header>
          <label className="stack">Speed<select className="field" value={prefs.speed} onChange={(e) => { setPref({ speed: +e.target.value }); if (el.current) el.current.playbackRate = +e.target.value }}>{[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((x) => <option key={x} value={x}>{x}×</option>)}</select></label>
          {subs.length > 0 && <label className="stack">Subtitles<select className="field" value={sub} onChange={(e) => setSub(+e.target.value)}><option value={-1}>Off</option>{subs.map((s, i) => <option key={i} value={i}>{s.label || `Track ${i + 1}`}</option>)}</select></label>}
          {tracks && <label className="stack">Audio<select className="field" value={tracks.at} onChange={(e) => { hls.current.audioTrack = +e.target.value; setTracks({ ...tracks, at: +e.target.value }) }}>{tracks.list.map((l, i) => <option key={i} value={i}>{l}</option>)}</select></label>}
          {video?.audio.length > 1 && <label className="stack">Audio<select className="field" value={side} onChange={(e) => setSide(+e.target.value)}>{video.audio.map((a, i) => <option key={i} value={i}>{a.label || `Track ${i + 1}`}</option>)}</select></label>}
          {levels && <label className="stack">Quality<select className="field" value={levels.at} onChange={(e) => { hls.current.currentLevel = +e.target.value; setLevels({ ...levels, at: +e.target.value }) }}><option value={-1}>Automatic</option>{levels.list.map((l, i) => <option key={i} value={i}>{l}</option>)}</select></label>}
          {video && window.desktop && <button type="button" className="btn wide" onClick={() => { setMenu(false); inMpv() }}>Open in mpv</button>}
          {groups?.map((g, i) => (
            <section key={g.id ?? i}>
              <h3>{g.name || 'Videos'}</h3>
              {g.videos ? g.videos.map((v) => <button key={v.id} type="button" className="option" aria-pressed={v.id === choice} onClick={() => reselect(v)}>{v.title}</button>)
                : <button type="button" className="option" onClick={() => expand(g).catch((e) => toast(e.message, true))}>Load videos</button>}
              {g.videos && !g.videos.length && <p className="note">Nothing here</p>}
            </section>
          ))}
        </aside>
      )}
    </div>
    </div>
    <div className="now"><p>{title}<strong>{label}</strong></p><span className="gap" />
      <button type="button" className="btn" disabled={!episodes[index + 1]} onClick={() => go(episodes[index + 1])}><Icon name="back" />Previous</button>
      <button type="button" className="btn" disabled={!next} onClick={() => go(next)}>Next<Icon name="next" /></button>
      <button type="button" className="btn" aria-pressed={prefs.autoplay} onClick={() => setPref({ autoplay: !prefs.autoplay })}>Auto next</button>
    </div>
    {servers && <div className="servers">{groups.map((g, i) => (
      <div key={g.id ?? i}><h3>{g.name || 'Server'}</h3><div>
        {g.videos ? g.videos.map((v) => <button key={v.id} type="button" className="btn" aria-pressed={v.id === choice} title={v.title} onClick={() => reselect(v)}><span>{g.name && v.title.startsWith(g.name) ? v.title.slice(g.name.length).replace(/^[\s:|–-]+/, '') || v.title : v.title}</span></button>)
          : <button type="button" className="btn" onClick={() => expand(g).catch((e) => toast(e.message, true))}>Load videos</button>}
        {g.videos && !g.videos.length && <small>Nothing here</small>}
      </div></div>
    ))}</div>}
    <div className="about"><Cover src={img(media?.cover) ?? show.cover} title={title} /><div><h2>{title}</h2><p className="meta-line"><Score value={media?.score} />{media ? <><span>{when(media)}</span><span>{formatName(media)}</span></> : <span>{show.status}</span>}<span>{show.sourceName}</span></p><p className="desc cut">{media?.description || (latin(show.description?.slice(0, 200)) ? show.description : '')}</p></div></div>
    </div>
    <aside><EpisodeCards narrow show={{ ...show, progress: progress.current }} media={media} current={url} onOpen={(u) => u !== url && go(episodes.find((e) => e.url === u))} /></aside>
    </div>
  )
}
