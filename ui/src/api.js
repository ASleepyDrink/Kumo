import { tidy } from './meta.jsx'
// One shape for both halves of the app: Suwayomi speaks GraphQL for manga, Kumo's host speaks JSON for anime.

const explain = (m) => (/CEF is disabled/.test(m) ? 'This site checks for a real browser. Turn on Browser helper in Settings to use it.' : m)

async function read(res) {
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { throw new Error(text.slice(0, 200) || `Error ${res.status}`) }
  if (!res.ok) throw new Error(explain(data.error) || `Error ${res.status}`)
  return data
}
export const get = (path) => fetch('/api' + path).then(read)
export const post = (path, body = {}) => fetch('/api' + path, { method: 'POST', body: JSON.stringify(body) }).then(read)

export async function gql(query, variables) {
  const res = await fetch('/suwayomi/api/graphql', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }),
  })
  const { data, errors } = await read(res)
  if (errors?.length) {
    const raw = errors[0].message.replace(/^Exception while fetching data \([^)]*\) : /, '')
    throw new Error(explain(raw) || 'Something went wrong')
  }
  return data
}

/** The status you gave each title in your library, by card key. */
export const statuses = () => get('/library/status')
export const setStatus = (keys, status) => post('/library/status', { keys, status })

/** Titles taken out of Continue watching: `{ at, reset }` by card key. */
const away = () => get('/library/away')
export const putAway = (keys, reset = false) => post('/library/away', { keys, reset })
const wasReset = (gone, key, at) => !!gone[key]?.reset && gone[key].at >= at
/** Clears everything watched or read in a title, along with a status that no longer fits. */
export async function resetProgress(item) {
  await sides[item.kind].reset(item)
  await putAway([item.key], true)
  if (['now', 'again', 'done'].includes((await statuses())[item.key]?.s)) await setStatus([item.key], null)
}

const asset = (url) => (url?.startsWith('/') ? '/suwayomi' + url : url)
const thumb = (source, url) => url && `/thumb?${new URLSearchParams({ source, url })}`

const MANGA = 'id title thumbnailUrl inLibrary sourceId genre'
const CHAPTER = 'id name chapterNumber scanlator uploadDate isRead lastPageRead pageCount sourceOrder lastReadAt isBookmarked'
const mangaCard = (m) => ({ kind: 'manga', key: 'm' + m.id, id: m.id, title: m.title, cover: asset(m.thumbnailUrl), inLibrary: m.inLibrary, genres: m.genre })
const animeCard = (source, a) => ({ kind: 'anime', key: `${source}|${a.url}`, source, anime: a, title: a.title, cover: thumb(source, a.thumbnail), genres: a.genres })

const STATUS = { ONGOING: 'Ongoing', COMPLETED: 'Completed', LICENSED: 'Licensed', PUBLISHING_FINISHED: 'Finished', CANCELLED: 'Cancelled', ON_HIATUS: 'On hiatus' }
const ANIME_STATUS = [null, 'Ongoing', 'Completed', 'Licensed', 'Finished', 'Cancelled', 'On hiatus', 'Upcoming']
const EXT = 'pkgName name lang versionName iconUrl isInstalled hasUpdate isObsolete contentWarning'

// GraphQL unions need an alias wherever two members type the same field differently.
const FILTER = `__typename
  ... on HeaderFilter { name } ... on SeparatorFilter { name }
  ... on SelectFilter { name values selectState: default } ... on TextFilter { name textState: default }
  ... on CheckBoxFilter { name checkState: default } ... on TriStateFilter { name triState: default }
  ... on SortFilter { name values sortState: default { index ascending } }`
const PREF_COMMON = 'title summary enabled visible'
const PREF = `__typename
  ... on SwitchPreference { ${PREF_COMMON} boolValue: currentValue boolDefault: default }
  ... on CheckBoxPreference { ${PREF_COMMON} boolValue: currentValue boolDefault: default }
  ... on EditTextPreference { ${PREF_COMMON} textValue: currentValue textDefault: default }
  ... on ListPreference { ${PREF_COMMON} entries entryValues textValue: currentValue textDefault: default }
  ... on MultiSelectListPreference { ${PREF_COMMON} entries entryValues setValue: currentValue setDefault: default }`
const TRI = ['IGNORE', 'INCLUDE', 'EXCLUDE']

function fromGqlFilter(f) {
  const type = { HeaderFilter: 'header', SeparatorFilter: 'separator', SelectFilter: 'select', TextFilter: 'text', CheckBoxFilter: 'check', TriStateFilter: 'tri', SortFilter: 'sort', GroupFilter: 'group' }[f.__typename]
  const state = { select: f.selectState, text: f.textState, check: f.checkState, tri: TRI.indexOf(f.triState), sort: f.sortState }[type]
  return { type, name: f.name, values: f.values, state, filters: type === 'group' ? (f.filters ?? []).filter((g) => g.__typename).map(fromGqlFilter) : undefined }
}

function toGqlChanges(filters, states) {
  const one = (f, st, position) => {
    if (st == null) return []
    switch (f.type) {
      case 'select': return [{ position, selectState: st }]
      case 'text': return [{ position, textState: st }]
      case 'check': return [{ position, checkBoxState: st }]
      case 'tri': return [{ position, triState: TRI[st] }]
      case 'sort': return [{ position, sortState: { index: st.index, ascending: st.ascending } }]
      case 'group': return f.filters.flatMap((g, i) => one(g, st[i], i)).map((groupChange) => ({ position, groupChange }))
      default: return []
    }
  }
  return filters.flatMap((f, i) => one(f, states[i], i))
}

/** The state tree a filter list starts from; the same shape is sent back when it is applied. */
export const defaultStates = (filters) => filters.map((f) => (f.type === 'group' ? defaultStates(f.filters) : f.state ?? null))

export const manga = {
  kind: 'manga',

  async sources() {
    const d = await gql(`{ sources { nodes { id name displayName lang iconUrl supportsLatest isConfigurable contentWarning } } }`)
    return d.sources.nodes.map((s) => ({
      kind: 'manga', id: s.id, name: s.name, lang: s.lang === 'localsourcelang' ? 'local' : s.lang, icon: asset(s.iconUrl),
      latest: s.supportsLatest, configurable: s.isConfigurable, nsfw: s.contentWarning === 'NSFW',
    })).sort((a, b) => a.name.localeCompare(b.name))
  },
  async browse(source, mode, page, query, filters, states) {
    const d = await gql(
      `mutation($i: FetchSourceMangaInput!) { fetchSourceManga(input: $i) { hasNextPage mangas { ${MANGA} } } }`,
      { i: { source, type: mode.toUpperCase(), page, ...(mode === 'search' ? { query, filters: states ? toGqlChanges(filters, states) : [] } : {}) } },
    )
    return { items: d.fetchSourceManga.mangas.map(mangaCard), hasNext: d.fetchSourceManga.hasNextPage }
  },
  async filters(source) {
    const d = await gql(`query($id: LongString!) { source(id: $id) { filters { ${FILTER} ... on GroupFilter { name filters { ${FILTER} ... on GroupFilter { name filters { ${FILTER} ... on GroupFilter { name } } } } } } } }`, { id: source })
    return d.source.filters.map(fromGqlFilter)
  },
  async prefs(source) {
    const d = await gql(`query($id: LongString!) { source(id: $id) { preferences { ${PREF} } } }`, { id: source })
    return d.source.preferences.map((p, position) => {
      const type = { SwitchPreference: 'switch', CheckBoxPreference: 'check', EditTextPreference: 'text', ListPreference: 'list', MultiSelectListPreference: 'multi' }[p.__typename]
      const value = p.boolValue ?? p.textValue ?? p.setValue ?? p.boolDefault ?? p.textDefault ?? p.setDefault
      const label = type === 'list' ? p.entries[p.entryValues.indexOf(value)] ?? '' : ''
      return { position, type, title: p.title, summary: p.summary?.replace('%s', label), enabled: p.enabled, visible: p.visible, entries: p.entries, values: p.entryValues, value }
    })
  },
  setPref(source, pref, value) {
    const field = { switch: 'switchState', check: 'checkBoxState', text: 'editTextState', list: 'listState', multi: 'multiSelectState' }[pref.type]
    return gql(`mutation($i: UpdateSourcePreferenceInput!) { updateSourcePreference(input: $i) { clientMutationId } }`, { i: { source, change: { position: pref.position, [field]: value } } })
  },

  async library() {
    const [st, gone, d] = await Promise.all([statuses(), away(), gql(`{ mangas(condition: { inLibrary: true }) { nodes { ${MANGA} inLibraryAt unreadCount latestReadChapter { lastReadAt } latestFetchedChapter { fetchedAt } chapters { totalCount } } } }`)])
    return d.mangas.nodes.map((m) => ({
      ...mangaCard(m), status: st['m' + m.id], left: m.unreadCount, total: m.chapters.totalCount, addedAt: +m.inLibraryAt * 1000,
      lastAt: +(m.latestReadChapter?.lastReadAt ?? 0) * 1000,
    })).map((m) => (wasReset(gone, m.key, m.lastAt) ? { ...m, lastAt: 0 } : m))
  },
  async history() {
    const [gone, d] = await Promise.all([away(), gql(`{ chapters(filter: { lastReadAt: { greaterThan: "0" } }, order: [{ by: LAST_READ_AT, byType: DESC }], first: 300) { nodes { ${CHAPTER} manga { ${MANGA} unreadCount chapters { totalCount } highestNumberedChapter { id } } } } }`)])
    const seen = new Set()
    return d.chapters.nodes.filter((c) => !seen.has(c.manga.id) && seen.add(c.manga.id)).map((c) => ({
      ...mangaCard(c.manga), at: +c.lastReadAt * 1000, label: tidy(c.name, 'Chapter', c.chapterNumber), chapterId: c.id, done: c.isRead,
      progress: c.isRead ? 1 : c.pageCount > 0 ? (c.lastPageRead + 1) / c.pageCount : 0,
      away: gone['m' + c.manga.id]?.at >= +c.lastReadAt * 1000 || (c.isRead && (c.manga.unreadCount === 0 || c.manga.highestNumberedChapter?.id === c.id)) || (c.manga.unreadCount === c.manga.chapters.totalCount && !(c.lastPageRead > 0)),
    })).filter((h) => !wasReset(gone, h.key, h.at))
  },
  /** Suwayomi remembers details and chapters; the site is only asked the first time or on refresh. */
  async open(id, refresh) {
    const query = () => gql(
      `query($id: Int!) { manga(id: $id) { ${MANGA} author artist description status realUrl initialized chaptersLastFetchedAt source { displayName }
        chapters { nodes { ${CHAPTER} } } } }`, { id })
    let m = (await query()).manga
    const stale = !m.initialized || !+(m.chaptersLastFetchedAt ?? 0)
    if (refresh || stale) {
      await gql(`mutation($i: FetchMangaAndChaptersInput!) { fetchMangaAndChapters(input: $i) { clientMutationId } }`, { i: { id, fetchManga: true, fetchChapters: true } })
      m = (await query()).manga
    }
    return {
      ...mangaCard(m), sourceId: m.sourceId, author: [...new Set([m.author, m.artist].filter(Boolean))].join(', '), description: m.description, genres: m.genre,
      status: STATUS[m.status], webUrl: m.realUrl, sourceName: m.source?.displayName ?? 'Source not installed',
      chapters: m.chapters.nodes.sort((a, b) => b.sourceOrder - a.sourceOrder),
    }
  },
  async reset(item) { const m = await this.open(item.id), ids = m.chapters.filter((c) => c.isRead || c.lastPageRead > 0).map((c) => c.id); if (ids.length) await this.setChapters(ids, { isRead: false, lastPageRead: 0 }) },
  async markAll(item, on) { const m = await this.open(item.id); if (m.chapters.length) await this.setChapters(m.chapters.map((c) => c.id), { isRead: on, lastPageRead: 0 }) },
  setInLibrary: (id, inLibrary) => gql(`mutation($i: UpdateMangaInput!) { updateManga(input: $i) { clientMutationId } }`, { i: { id, patch: { inLibrary } } }),
  setChapters: (ids, patch) => gql(`mutation($i: UpdateChaptersInput!) { updateChapters(input: $i) { clientMutationId } }`, { i: { ids, patch } }),
  async pages(chapterId) {
    const d = await gql(`mutation($i: FetchChapterPagesInput!) { fetchChapterPages(input: $i) { pages } }`, { i: { chapterId } })
    return d.fetchChapterPages.pages.map(asset)
  },
  async refreshLibrary() {
    await gql(`mutation { updateLibrary(input: {}) { clientMutationId } }`)
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000))
      const { libraryUpdateStatus: s } = await gql(`{ libraryUpdateStatus { jobsInfo { isRunning finishedJobs totalJobs } } }`)
      if (!s.jobsInfo.isRunning) return
    }
  },

  async extensions() {
    const d = await gql(`{ extensions { nodes { ${EXT} } } extensionStores { nodes { indexUrl name } } }`)
    return {
      repos: d.extensionStores.nodes.map((r) => ({ url: r.indexUrl, name: r.name })),
      extensions: d.extensions.nodes.filter((e) => e.pkgName !== 'eu.kanade.tachiyomi.source.local').map((e) => ({
        pkg: e.pkgName, name: e.name, lang: e.lang, version: e.versionName, icon: asset(e.iconUrl), installed: e.isInstalled,
        hasUpdate: e.hasUpdate, nsfw: e.contentWarning === 'NSFW', error: e.isObsolete ? 'No longer in any repository' : null,
      })).sort((a, b) => a.name.localeCompare(b.name)),
    }
  },
  async refreshExtensions() { await gql(`mutation { fetchExtensions(input: {}) { clientMutationId } }`); return { errors: [] } },
  async addRepo(url) {
    const d = await gql(`mutation($i: AddExtensionStoreInput!) { addExtensionStore(input: $i) { extensionStore { name } } }`, { i: { indexUrl: url.trim() } })
    await this.refreshExtensions()
    return d.addExtensionStore.extensionStore
  },
  removeRepo: (indexUrl) => gql(`mutation($i: RemoveExtensionStoreInput!) { removeExtensionStore(input: $i) { clientMutationId } }`, { i: { indexUrl } }),
  setExtension: (id, patch) => gql(`mutation($i: UpdateExtensionInput!) { updateExtension(input: $i) { clientMutationId } }`, { i: { id, patch } }),
  install(pkg, update) { return this.setExtension(pkg, update ? { update: true } : { install: true }) },
  uninstall(pkg) { return this.setExtension(pkg, { uninstall: true }) },
}

export const anime = {
  kind: 'anime',

  sources: async () => (await get('/anime/sources')).map((s) => ({ kind: 'anime', ...s })),
  async browse(source, mode, page, query, _filters, states) {
    const d = await post('/anime/browse', { source, kind: mode, page, query, filters: states ?? undefined })
    return { items: d.items.map((a) => animeCard(source, a)), hasNext: d.hasNext }
  },
  filters: (source) => get('/anime/filters?source=' + source),
  prefs: (source) => get('/anime/prefs?source=' + source),
  setPref: (source, pref, value) => post('/anime/prefs', { source, position: pref.position, value }),

  library: async () => {
    const [st, list] = await Promise.all([statuses(), get('/anime/library')])
    return list.map((e) => ({
    ...animeCard(e.source, e.anime), status: st[`${e.source}|${e.anime.url}`], inLibrary: true, left: e.unseen, total: e.total, addedAt: e.addedAt, lastAt: e.last?.at ?? 0,
    }))
  },
  /** Marks everything in a title. */
  async markAll(item, on) { const s = await this.open(item.source, item.anime); if (s.episodes.length) await this.saveProgress(s, s.episodes.map((e) => ({ url: e.url, seen: on }))) },
  reset: (item) => post('/anime/progress/reset', { source: item.source, url: item.anime.url }),
  history: async () => { const [gone, list] = await Promise.all([away(), get('/anime/history')]); return list.map((e) => ({
    ...animeCard(e.source, e.anime), at: e.last.at, label: tidy(e.last.name, 'Episode'), episodeUrl: e.last.url, done: e.lastProgress?.seen,
    progress: e.lastProgress?.seen ? 1 : e.lastProgress?.duration > 0 ? e.lastProgress.position / e.lastProgress.duration : 0,
    // Taken out by hand, finished, or marked unwatched again: nothing to carry on with.
    away: gone[`${e.source}|${e.anime.url}`]?.at >= e.last.at || !!e.finished || (e.unseen === e.total && !(e.lastProgress?.position > 0)),
  })) },
  async open(source, known, refresh) {
    const e = await post('/anime/open', { source, anime: known, refresh: !!refresh })
    const a = e.anime
    return {
      ...animeCard(source, a), entry: e, inLibrary: e.inLibrary, author: [...new Set([a.author, a.artist].filter(Boolean))].join(', '),
      background: thumb(source, a.background), description: a.description, genres: a.genres ?? [], status: ANIME_STATUS[a.status],
      webUrl: a.webUrl, sourceName: e.sourceName ?? 'Source not installed', episodes: e.episodes ?? [], progress: e.progress ?? {},
      seasons: (e.seasons ?? []).map((s) => animeCard(source, s)),
    }
  },
  /** Only what the host stores is sent back; progress and flags stay its own. */
  slim: ({ entry: { anime: a, episodes, seasons } }) => ({ anime: a, episodes, seasons }),
  setInLibrary(show, inLibrary) { return post('/anime/library', { source: show.source, entry: this.slim(show), inLibrary }) },
  saveProgress(show, episodes) { return post('/anime/progress', { source: show.source, entry: this.slim(show), episodes }) },
  videos: (source, episode) => post('/anime/videos', { source, episode }),
  hoster: (id) => post('/anime/hoster', { id }),
  resolve: (id) => post('/anime/resolve', { id }),
  refreshLibrary: () => post('/anime/library/refresh'),

  extensions: () => get('/anime/extensions'),
  refreshExtensions: () => post('/anime/extensions/refresh'),
  addRepo: (url) => post('/anime/repos/add', { url }),
  removeRepo: (url) => post('/anime/repos/remove', { url }),
  install: (pkg) => post('/anime/extensions/install', { pkg }),
  uninstall: (pkg) => post('/anime/extensions/uninstall', { pkg }),
  preview: thumb,
}

export const sides = { manga, anime }
