import { useEffect, useRef, useState } from 'react'
import { get, post } from './api.js'
import { once, useLoad } from './state.jsx'

// AniList metadata. The engine keeps every answer on disk; this side only avoids asking it twice in a row.

export const img = (url) => (url ? '/thumb?' + new URLSearchParams({ source: 'anilist', url }) : null)
export const ask = (path, params) => { const q = path + '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')); return once('meta' + q, () => get('/meta' + q)) }

/** Written in the Latin alphabet, so readable even where nobody has translated it. */
export const latin = (s) => !!s && !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(s)
const ENGLISH = /\b(the|of|and|my|a|an|is|in|to|with|for|from|who|i|i'm|you|your|are|was|that|this|it|at|on|by|into|as)\b/gi
const OTHER = /[^\x20-\x7e’–—×★☆]|\b(el|la|los|las|le|les|der|die|das|und|il|lo|gli|uma?|una|des?|del|du|di|da|do|dos|et|em|ein|eine|no|wa|ga|wo|ni)\b/i
/** AniList's English title or, failing that, another name it lists that is clearly English. */
export const englishOf = (m) => m.english || (m.synonyms ?? []).find((s) => s.length > 5 && (s.match(ENGLISH) ?? []).length > 0 && !OTHER.test(s))
export const nameOf = (m, lang) => (lang === 'romaji' ? m.romaji || m.english : englishOf(m) || m.romaji) || m.native || ''
/** A chapter's or episode's own name, or just its number when it isn't in readable letters. */
export const tidy = (name, noun, n) => (latin(name) ? name : `${noun}${n > 0 ? ' ' + n : /\d+(?:\.\d+)?/.exec(name ?? '')?.[0] ? ' ' + /\d+(?:\.\d+)?/.exec(name)[0] : ''}`)

const PREFIX = /^(?:episode|ep\.?)\s*[\d.]+\s*[-–—:.]*\s*/i
export const episodeNumber = (episodes, e) => (e.number > 0 ? e.number : episodes.length - episodes.indexOf(e))
/** Episode names (AniList first, then the source) and pictures (ani.zip first) by number. */
export function useEpisodes(media, active = true) {
  const ok = active && media?.kind === 'anime'
  const { data } = useLoad(ok ? 'pictures-' + media.id : 'pictures-none', () => (ok ? ask('/episodes', { id: media.id }).catch(() => []) : Promise.resolve([])))
  const own = new Map((data ?? []).map((x) => [x.n, x.image])), running = new Map((data ?? []).filter((x) => x.abs).map((x) => [x.abs, x.image]))
  const stills = new Map((media?.stills ?? []).map((s) => [+(/(?:episode|ep\.?)\s*(\d+)/i.exec(s.title ?? '')?.[1] ?? NaN), s]))
  return {
    picture: (n) => img(own.get(n) ?? running.get(n) ?? stills.get(n)?.image),
    title: (e, n) => { const t = stills.get(n)?.title?.replace(PREFIX, ''); if (latin(t)) return t; const s = e.name.replace(PREFIX, ''); return latin(s) && !/^\d*$/.test(s) ? s : '' },
  }
}
/** AniList's full entry for a title, found by name when the page wasn't given one. */
export function useMedia(kind, title, early) {
  const match = useLoad(early ? 'match-none' : `match-${kind}-${title}`, () => (early ? Promise.resolve(null) : post('/meta/match', { wait: true, items: [{ kind, title }] }).then((r) => r.found[0] ?? null)))
  const light = early ?? match.data
  const full = useLoad(light ? 'media-' + light.id : 'media-none', () => (light ? ask('/media', { id: light.id }) : Promise.resolve(null)))
  return { media: full.data ?? light, busy: match.busy }
}
/** A source's card dressed with AniList's title, cover, score and season. */
export const dress = (x, m) => (m ? { ...x, media: m, cover: img(m.cover) ?? x.cover } : x)
const FORMAT = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'ONA', MUSIC: 'Music', MANGA: 'Manga', NOVEL: 'Novel', ONE_SHOT: 'One shot' }
const STATUS = { RELEASING: 'Releasing', FINISHED: 'Finished', NOT_YET_RELEASED: 'Not yet released', CANCELLED: 'Cancelled', HIATUS: 'On hiatus' }
export const word = (s) => (s ? s[0] + s.slice(1).toLowerCase().replaceAll('_', ' ') : '')
export const formatName = (m) => FORMAT[m.format] ?? word(m.format)
export const statusName = (m) => STATUS[m.status] ?? ''
export const when = (m) => [word(m.season), m.year].filter(Boolean).join(' ')
/** "Sunday" for the coming week, a date for anything later. */
export const airs = (at) => new Date(at * 1000).toLocaleDateString(undefined, at * 1000 - Date.now() < 6 * 864e5 ? { weekday: 'long' } : { month: 'short', day: 'numeric' })
export const mediaCard = (m, lang) => ({ kind: m.kind, key: 'al' + m.id, media: m, title: nameOf(m, lang), cover: img(m.cover) })

/** AniList entries for titles that came from sources. Unknown ones are looked up slowly and appear as they are found. */
export function useMatches(items) {
  const [found, set] = useState({})
  const ids = items?.map((i) => i.key).join()
  const now = useRef(items); now.current = items
  useEffect(() => {
    if (!ids) return
    let stop = false, timer, tries = 0
    const run = async () => {
      const list = now.current
      const r = await post('/meta/match', { items: list.map(({ kind, title }) => ({ kind, title })) }).catch(() => null)
      if (stop || !r) return
      set((o) => ({ ...o, ...Object.fromEntries(list.map((i, n) => [i.key, r.found[n]]).filter(([, m]) => m)) }))
      if (r.pending && tries++ < 30) timer = setTimeout(run, tries < 4 ? 2000 : 8000)
    }
    run()
    return () => { stop = true; clearTimeout(timer) }
  }, [ids])
  return found
}

// ---- finding an AniList title in the user's sources ----

const ROMAN = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6 }
function read(title) {
  let t = title.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('×', 'x').replace(/\((?:tv|dub|sub|dubbed|subbed|uncensored|(?:19|20)\d\d)\)/g, ' ')
  let season = 1
  for (const r of [/\b(\d{1,2})(?:st|nd|rd|th) season\b/, /\bseason (\d{1,2})\b/, /\bs(\d{1,2})\b/]) t = t.replace(r, (_, n) => { season = +n; return ' ' })
  const words = t.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const last = words.at(-1)
  if (season === 1 && words.length > 1 && (ROMAN[last] || /^[2-9]$/.test(last))) { season = ROMAN[last] ?? +last; words.pop() }
  return { words, season, plain: words.join('') }
}
function score(a, b) {
  if (!a.words.length || !b.words.length) return 0
  const left = [...b.words]
  const same = a.plain === b.plain ? 1 : (2 * a.words.filter((w) => { const i = left.indexOf(w); if (i >= 0) left.splice(i, 1); return i >= 0 }).length / (a.words.length + b.words.length)) * 0.98
  return a.season === b.season ? same : same * 0.6
}
/** The best of a source's results for this title, with how sure the match is. */
export function best(media, results) {
  const names = [media.romaji, media.english, media.native, ...(media.synonyms ?? [])].filter(Boolean).map(read)
  let top = null
  for (const item of results) { const n = read(item.title); const s = Math.max(...names.map((x) => score(x, n))); if (!top || s > top.score) top = { item, score: s } }
  return top
}
