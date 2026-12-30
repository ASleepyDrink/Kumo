import { useCallback, useEffect, useRef, useState } from 'react'
import { manga as api } from '../api.js'
import { IconButton, Problem, Spinner, Tabs } from '../parts.jsx'
import { nameOf, tidy, useMedia } from '../meta.jsx'
import { attempt, setPref, useNav, usePrefs } from '../state.jsx'
import { MODES } from './settings.jsx'

export function Reader({ manga, chapterId, active }) {
  const nav = useNav()
  const { readerMode: mode, readerFit: fit, titles } = usePrefs()
  const { media } = useMedia('manga', manga.title)
  const [id, setId] = useState(chapterId)
  const [pages, setPages] = useState(null)
  const [error, setError] = useState(null)
  const [at, setAt] = useState(0)
  const [ui, setUi] = useState(true)
  const start = useRef(0), toEnd = useRef(false), pending = useRef(null), timer = useRef(), read = useRef(new Map()), root = useRef()

  const chapters = manga.chapters
  const index = chapters.findIndex((c) => c.id === id)
  const chapter = chapters[index], newer = chapters[index - 1], older = chapters[index + 1]

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    const p = pending.current
    pending.current = null
    if (p) attempt(() => api.setChapters([p.id], p.patch))
  }, [])
  useEffect(() => flush, [flush])

  const load = useCallback(async () => {
    setPages(null); setError(null)
    try {
      const list = await api.pages(id)
      if (!list.length) throw new Error('This chapter has no pages.')
      const saved = read.current.get(id) ?? (chapter.isRead ? 0 : chapter.lastPageRead)
      start.current = toEnd.current ? list.length - 1 : Math.min(saved, list.length - 1)
      toEnd.current = false
      setAt(start.current); setPages(list)
    } catch (e) { setError(e) }
  }, [id]) // eslint-disable-line
  useEffect(() => { load() }, [load])

  // Saved shortly after the page settles, and at once when leaving the chapter.
  useEffect(() => {
    if (!pages) return
    read.current.set(id, at)
    const last = at >= pages.length - 1
    pending.current = { id, patch: last ? { isRead: true, lastPageRead: at } : { lastPageRead: at } }
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, last ? 100 : 800)
  }, [pages, at, id, flush])

  const jump = useCallback((c, end) => { if (!c) return nav.back(); flush(); toEnd.current = !!end; setPages(null); setId(c.id) }, [flush, nav])
  const forward = useCallback(() => { setUi(false); if (pages) at < pages.length - 1 ? setAt(at + 1) : jump(newer) }, [pages, at, newer, jump])
  const backward = useCallback(() => { setUi(false); if (pages) at > 0 ? setAt(at - 1) : older && jump(older, true) }, [pages, at, older, jump])

  useEffect(() => {
    if (!active) return
    const key = (e) => {
      if (e.target.closest?.('input,select')) return
      const strip = mode === 'strip'
      const el = root.current.querySelector('.strip-pages')
      if (e.key === 'Escape') document.fullscreenElement ? document.exitFullscreen() : nav.back()
      else if (e.key === 'f') toggleFull()
      else if (e.key === 'm') setUi((u) => !u)
      else if (e.key === ']') newer && jump(newer)
      else if (e.key === '[') older && jump(older)
      else if (strip) {
        const by = { ' ': e.shiftKey ? -0.85 : 0.85, PageDown: 0.85, PageUp: -0.85, ArrowDown: 0.25, ArrowUp: -0.25 }[e.key]
        if (!by || !el) return
        el.scrollBy({ top: by * el.clientHeight, behavior: 'smooth' })
      } else if (e.key === 'ArrowRight') mode === 'rtl' ? backward() : forward()
      else if (e.key === 'ArrowLeft') mode === 'rtl' ? forward() : backward()
      else if (e.key === ' ' || e.key === 'PageDown' || e.key === 'ArrowDown') e.shiftKey ? backward() : forward()
      else if (e.key === 'PageUp' || e.key === 'ArrowUp') backward()
      else return
      e.preventDefault()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [active, mode, forward, backward, newer, older, jump, nav])

  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : root.current.requestFullscreen())
  const click = (e) => {
    const x = e.clientX / innerWidth
    if (x > 0.35 && x < 0.65) return setUi(!ui)
    ;(x >= 0.65) === (mode !== 'rtl') ? forward() : backward()
  }

  return (
    <div ref={root} className={'reader' + (ui ? '' : ' quiet')}>
      <div className="bar-top">
        <IconButton icon="back" label="Back" onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); nav.back() }} />
        <span><strong>{media ? nameOf(media, titles) : manga.title}</strong><small>{chapter && tidy(chapter.name, 'Chapter', chapter.chapterNumber)}</small></span>
      </div>
      {error && <Problem error={error} retry={load} />}
      {!pages && !error && <Spinner label="Loading chapter" />}
      {pages && mode !== 'strip' && <Paged pages={pages} at={at} fit={fit} onClick={click} onWheel={(d) => (d > 0 ? forward() : backward())} />}
      {pages && mode === 'strip' && <Strip key={id} pages={pages} start={start.current} onAt={setAt} onClick={() => setUi(!ui)} next={newer} onNext={() => jump(newer)} />}
      <div className="bar-bottom">
        <IconButton icon="back" label={mode === 'rtl' ? 'Next chapter' : 'Previous chapter'} disabled={mode === 'rtl' ? !newer : !older} onClick={() => jump(mode === 'rtl' ? newer : older)} />
        {pages && mode !== 'strip' && <input type="range" min="0" max={pages.length - 1} value={at} dir={mode === 'rtl' ? 'rtl' : 'ltr'} aria-label="Page" onChange={(e) => setAt(+e.target.value)} />}
        <output>{pages ? `${at + 1} / ${pages.length}` : '–'}</output>
        <IconButton icon="next" label={mode === 'rtl' ? 'Previous chapter' : 'Next chapter'} disabled={mode === 'rtl' ? !older : !newer} onClick={() => jump(mode === 'rtl' ? older : newer)} />
        <Tabs label="Page direction" value={mode} options={MODES} onChange={(m) => { start.current = at; setPref({ readerMode: m }) }} />
        {mode !== 'strip' && <button type="button" className="btn" onClick={() => setPref({ readerFit: fit === 'height' ? 'width' : 'height' })}>{fit === 'height' ? 'Fit height' : 'Fit width'}</button>}
        <IconButton icon="full" label="Full screen (F)" onClick={toggleFull} />
      </div>
    </div>
  )
}

function PageImage({ src, n, onLoad, lazy }) {
  const [state, set] = useState({ status: 'loading', attempt: 0 })
  return (
    <div className={'page-image ' + state.status}>
      {state.status === 'loading' && <Spinner />}
      {state.status === 'failed'
        ? <button type="button" className="btn" onClick={(e) => { e.stopPropagation(); set({ status: 'loading', attempt: state.attempt + 1 }) }}>Page {n} didn’t load. Try again</button>
        : <img key={state.attempt} src={state.attempt ? `${src}?retry=${state.attempt}` : src} alt={`Page ${n}`} loading={lazy ? 'lazy' : 'eager'} draggable="false" onLoad={() => { set({ ...state, status: 'ready' }); onLoad?.() }} onError={() => set({ ...state, status: 'failed' })} />}
    </div>
  )
}

function Paged({ pages, at, fit, onClick, onWheel }) {
  const box = useRef(), wheel = useRef(0)
  useEffect(() => { box.current.scrollTop = 0 }, [at])
  useEffect(() => { for (const p of pages.slice(at + 1, at + 4)) new Image().src = p }, [pages, at])
  const turn = (e) => {
    const el = box.current
    const room = e.deltaY > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop > 2 : el.scrollTop > 2
    if (room || e.timeStamp - wheel.current < 250) return
    wheel.current = e.timeStamp
    onWheel(e.deltaY)
  }
  return <div ref={box} className={'paged fit-' + fit} onClick={onClick} onWheel={turn}><PageImage key={pages[at]} src={pages[at]} n={at + 1} /></div>
}

function Strip({ pages, start, onAt, onClick, next, onNext }) {
  const box = useRef(), moved = useRef(false)
  // Heights are unknown until images load, so hold the starting page in place until the reader moves.
  const hold = () => { if (!moved.current) box.current?.children[start]?.scrollIntoView() }
  useEffect(hold, []) // eslint-disable-line
  const scroll = () => {
    const el = box.current, line = el.scrollTop + el.clientHeight / 2
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4 && moved.current) return onAt(pages.length - 1)
    let i = 0
    while (i < pages.length - 1 && el.children[i + 1].offsetTop <= line) i++
    if (moved.current) onAt(i)
  }
  const user = () => { moved.current = true }
  return (
    <div ref={box} className="strip-pages" tabIndex="-1" onScroll={scroll} onWheel={user} onPointerDown={user} onKeyDownCapture={user} onClick={onClick}>
      {pages.map((p, i) => <PageImage key={p} src={p} n={i + 1} lazy={i > start + 2} onLoad={hold} />)}
      <div className="strip-end">{next ? <button type="button" className="btn primary" onClick={(e) => { e.stopPropagation(); onNext() }}>Next: {tidy(next.name, 'Chapter', next.chapterNumber)}</button> : <p>You’re up to date.</p>}</div>
    </div>
  )
}
