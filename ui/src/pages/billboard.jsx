import { useEffect, useState } from 'react'
import { Icon, IconButton, Score } from '../parts.jsx'
import { airs, formatName, img, when } from '../meta.jsx'

const still = matchMedia('(prefers-reduced-motion: reduce)')

/** The full-width feature at the top of a page. It moves on by itself unless you're pointing at it. */
export function Billboard({ slides, active }) {
  const [at, setAt] = useState(0)
  const [hold, setHold] = useState(false)
  const n = at % slides.length, s = slides[n], m = s.media
  useEffect(() => {
    if (hold || !active || still.matches || slides.length < 2) return
    const t = setInterval(() => !document.hidden && setAt((x) => (x + 1) % slides.length), 9000)
    return () => clearInterval(t)
  }, [at, hold, active, slides.length])
  const wide = img(m?.banner)
  return (
    <section className="billboard" aria-label="Featured" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      <div className="scene" aria-hidden="true"><img key={s.key} className={wide ? '' : 'soft'} src={wide ?? img(m?.cover) ?? s.cover} alt="" /></div>
      <div className="billboard-text" key={'t' + s.key}>
        <small>{s.eyebrow}</small>
        <h1>{s.title}</h1>
        {m && <p className="meta-line"><Score value={m.score} /><span>{when(m)}</span><span>{formatName(m)}</span><span>{m.genres?.slice(0, 2).join(', ')}</span>{m.next && <span className="airing">Episode {m.next.episode} · {airs(m.next.at)}</span>}</p>}
        {s.progress > 0 && <p className="so-far"><span className="bar"><i style={{ width: `${Math.max(3, s.progress * 100)}%` }} /></span>{s.note}</p>}
        {!(s.progress > 0) && s.note && <p>{s.note}</p>}
        {m?.description && <p className="blurb">{m.description}</p>}
        <div className="actions">
          <button type="button" className="btn big primary" onClick={s.play}><Icon name={s.kind === 'manga' ? 'book' : 'play'} fill={s.kind !== 'manga'} />{s.playLabel}</button>
          {s.details && <button type="button" className="btn big" onClick={s.details}>Details</button>}
        </div>
      </div>
      {slides.length > 1 && <div className="billboard-nav" role="group" aria-label="Featured titles">
        <IconButton icon="back" label="Previous" onClick={() => setAt((n + slides.length - 1) % slides.length)} />
        {slides.map((x, i) => <button key={x.key} type="button" className="pip" aria-label={x.title} aria-pressed={i === n} onClick={() => setAt(i)} />)}
        <IconButton icon="next" label="Next" onClick={() => setAt((n + 1) % slides.length)} />
      </div>}
    </section>
  )
}
