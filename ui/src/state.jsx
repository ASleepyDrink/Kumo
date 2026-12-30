import { post } from './api.js'
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'

// ---- navigation: a stack of pages, so going back restores what was there ----

export const Nav = createContext(null)
export const useNav = () => useContext(Nav)

/** What this window can do; `remote` means it is a browser on another device. */
export const env = { remote: false, app: navigator.userAgent.includes('KumoAndroid') }

// ---- preferences, kept by the engine because this page's origin changes on every start ----

const DEFAULTS = { kind: 'anime', pins: null, nsfw: false, langs: null, sourceLangs: null, titles: 'english', links: {}, readerMode: 'rtl', readerFit: 'height', autoplay: true, volume: 1, speed: 1, subtitles: true, subtitleSize: 100, librarySort: 'recent', episodeView: 'grid' }
const listeners = new Set()
let prefs = DEFAULTS, saving
export const loadPrefs = (saved) => { try { prefs = { ...DEFAULTS, ...JSON.parse(saved || '{}') } } catch {} }
export const setPref = (patch) => {
  prefs = { ...prefs, ...patch }
  clearTimeout(saving)
  saving = setTimeout(() => post('/settings', { key: 'ui', value: JSON.stringify(prefs) }).catch(() => {}), 300)
  listeners.forEach((l) => l())
}
export const usePrefs = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => prefs)

// ---- loading data, with the last answer shown while a new one is fetched ----

const cache = new Map()
export const forget = (prefix) => { for (const m of [cache, held]) for (const k of m.keys()) if (k.startsWith(prefix)) m.delete(k) }
const held = new Map()
/** Runs `load` once and shares the answer for half an hour, so moving between pages doesn't ask a site again. */
export const once = (key, load) => {
  const h = held.get(key)
  if (h && Date.now() - h.at < 1800e3) return h.value
  const value = load()
  held.set(key, { value, at: Date.now() })
  value.catch(() => held.get(key)?.value === value && held.delete(key))
  return value
}

export function useLoad(key, load) {
  const [, bump] = useState(0)
  const [state, set] = useState({ key, error: null, busy: true })
  const latest = useRef(load); latest.current = load
  const current = useRef(key); current.current = key
  const reload = useCallback(async (arg) => {
    set({ key, error: null, busy: true })
    try {
      const value = await latest.current(arg)
      cache.set(key, value)
      if (current.current === key) set({ key, error: null, busy: false })
      return value
    } catch (error) {
      if (current.current === key) set({ key, error, busy: false })
    }
  }, [key])
  useEffect(() => { reload() }, [reload])
  const mutate = useCallback((fn) => { if (cache.has(key)) { cache.set(key, fn(cache.get(key))); bump((n) => n + 1) } }, [key])
  const fresh = state.key === key
  return { data: cache.get(key), error: fresh ? state.error : null, busy: fresh ? state.busy : true, reload, mutate }
}

// ---- short messages in the corner ----

let toastId = 0
const toastListeners = new Set()
export const toast = (text, bad = false) => toastListeners.forEach((l) => l({ id: ++toastId, text, bad }))
export const useToasts = () => {
  const [list, set] = useState([])
  useEffect(() => {
    const add = (t) => { set((l) => [...l.slice(-3), t]); setTimeout(() => set((l) => l.filter((x) => x !== t)), t.bad ? 7000 : 3500) }
    toastListeners.add(add)
    return () => toastListeners.delete(add)
  }, [])
  return list
}
/** Runs an action and says so if it fails. */
export const attempt = async (fn, done) => {
  try { const r = await fn(); if (done) toast(done); return r ?? true } catch (e) { toast(e.message, true); return undefined }
}
