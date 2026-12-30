package kumo.host

import android.app.Application
import androidx.preference.EditTextPreference
import androidx.preference.ListPreference
import androidx.preference.MultiSelectListPreference
import androidx.preference.PreferenceScreen
import androidx.preference.TwoStatePreference
import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.AnimeSource
import eu.kanade.tachiyomi.animesource.ConfigurableAnimeSource
import eu.kanade.tachiyomi.animesource.model.AnimeFilter
import eu.kanade.tachiyomi.animesource.model.AnimeFilterList
import eu.kanade.tachiyomi.animesource.model.AnimesPage
import eu.kanade.tachiyomi.animesource.model.FetchType
import eu.kanade.tachiyomi.animesource.model.Hoster
import eu.kanade.tachiyomi.animesource.model.HttpServer
import eu.kanade.tachiyomi.animesource.model.SAnime
import eu.kanade.tachiyomi.animesource.model.SEpisode
import eu.kanade.tachiyomi.animesource.model.Video
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import eu.kanade.tachiyomi.animesource.online.ParsedAnimeHttpSource
import eu.kanade.tachiyomi.animesource.sourcePreferences
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

fun toJson(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is String -> JsonPrimitive(v)
    is Number -> if ((v is Double && !v.isFinite()) || (v is Float && !v.isFinite())) JsonNull else JsonPrimitive(v)
    is Boolean -> JsonPrimitive(v)
    is Iterable<*> -> JsonArray(v.map(::toJson))
    is Array<*> -> JsonArray(v.map(::toJson))
    else -> JsonPrimitive(v.toString())
}

fun jsonOf(vararg pairs: Pair<String, Any?>) = JsonObject(pairs.associate { (k, v) -> k to toJson(v) })

/** Extension errors are often bare exceptions, so fall back to something a person can act on. */
fun describe(e: Throwable): String {
    val root = generateSequence(e) { it.cause }.take(8).last()
    val msg = e.message ?: root.message
    return when {
        root is java.net.UnknownHostException -> "Can't reach ${root.message}. Check your connection, or the site may be down."
        root is java.net.SocketTimeoutException -> "The site took too long to answer."
        e is LinkageError || root is LinkageError -> "This extension needs something Kumo doesn't provide (${root.javaClass.simpleName}: ${root.message})"
        msg.isNullOrBlank() -> root.javaClass.simpleName
        else -> msg
    }
}

/** Turns requests from the interface into calls on Aniyomi sources. */
object AnimeApi {
    private class Pending(val source: AnimeCatalogueSource, val video: Video)
    private class PendingHoster(val source: AnimeCatalogueSource, val hoster: Hoster)

    private fun <T> lru(max: Int): MutableMap<String, T> = Collections.synchronizedMap(object : LinkedHashMap<String, T>(64, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, T>?) = size > max
    })
    private val videos = lru<Pending>(2000)
    private val hosters = lru<PendingHoster>(500)
    private val servers = ConcurrentHashMap<Long, HttpServer>()

    fun forget(id: Long) { servers.remove(id)?.stop() }

    // ---- catalogue ----

    suspend fun browse(id: String, kind: String, page: Int, query: String, filters: JsonArray?): JsonObject {
        if (id == Local.ID) return Local.browse(kind, page, query)
        val s = AnimeExtensions.source(id)
        val result: AnimesPage = when (kind) {
            "popular" -> s.getPopularAnime(page)
            "latest" -> s.getLatestUpdates(page)
            else -> s.getSearchAnime(page, query, s.getFilterList().also { if (filters != null) apply(it, filters) })
        }
        return jsonOf("items" to result.animes.map { animeJson(it) }, "hasNext" to result.hasNextPage)
    }

    fun filters(id: String): JsonArray = if (id == Local.ID) JsonArray(emptyList()) else JsonArray(AnimeExtensions.source(id).getFilterList().map(::filterJson))

    private fun filterJson(f: Any?): JsonObject = when (f) {
        is AnimeFilter.Header -> jsonOf("type" to "header", "name" to f.name)
        is AnimeFilter.Separator -> jsonOf("type" to "separator", "name" to f.name)
        is AnimeFilter.Select<*> -> jsonOf("type" to "select", "name" to f.name, "values" to f.values.map { it.toString() }, "state" to f.state)
        is AnimeFilter.Text -> jsonOf("type" to "text", "name" to f.name, "state" to f.state)
        is AnimeFilter.CheckBox -> jsonOf("type" to "check", "name" to f.name, "state" to f.state)
        is AnimeFilter.TriState -> jsonOf("type" to "tri", "name" to f.name, "state" to f.state)
        is AnimeFilter.Group<*> -> jsonOf("type" to "group", "name" to f.name, "filters" to f.state.map(::filterJson))
        is AnimeFilter.Sort -> jsonOf(
            "type" to "sort", "name" to f.name, "values" to f.values,
            "state" to f.state?.let { jsonOf("index" to it.index, "ascending" to it.ascending) },
        )
        else -> jsonOf("type" to "header", "name" to "")
    }

    /** `states` runs parallel to `filters`; null leaves a filter at its default. */
    private fun apply(filters: List<Any?>, states: JsonArray) {
        filters.zip(states).forEach { (f, st) ->
            val p = st as? JsonPrimitive
            when (f) {
                is AnimeFilter.Select<*> -> p?.intOrNull?.takeIf { it in f.values.indices }?.let { f.state = it }
                is AnimeFilter.Text -> p?.contentOrNull?.let { f.state = it }
                is AnimeFilter.CheckBox -> p?.booleanOrNull?.let { f.state = it }
                is AnimeFilter.TriState -> p?.intOrNull?.takeIf { it in 0..2 }?.let { f.state = it }
                is AnimeFilter.Group<*> -> (st as? JsonArray)?.let { apply(f.state, it) }
                is AnimeFilter.Sort -> (st as? JsonObject)?.let { f.state = AnimeFilter.Sort.Selection(it.need("index").toInt(), it.flag("ascending")) }
                else -> Unit
            }
        }
    }

    // ---- details ----

    fun animeJson(a: SAnime): JsonObject = jsonOf(
        "url" to a.url, "title" to runCatching { a.title }.getOrDefault(""), "thumbnail" to a.thumbnail_url,
        "background" to runCatching { a.background_url }.getOrNull(), "artist" to a.artist, "author" to a.author,
        "status" to a.status, "description" to a.description, "genres" to a.getGenres().orEmpty(),
        "seasons" to (a.fetch_type == FetchType.Seasons), "seasonNumber" to a.season_number, "memo" to a.memo,
    )

    fun animeOf(o: JsonObject): SAnime = SAnime.create().apply {
        url = o.need("url"); title = o.str("title").orEmpty(); thumbnail_url = o.str("thumbnail"); background_url = o.str("background")
        artist = o.str("artist"); author = o.str("author"); status = o.str("status")?.toIntOrNull() ?: 0
        description = o.str("description"); genre = o.arr("genres").joinToString(", ") { (it as JsonPrimitive).content }
        fetch_type = if (o.flag("seasons")) FetchType.Seasons else FetchType.Episodes
        season_number = o.str("seasonNumber")?.toDoubleOrNull() ?: -1.0
        o.obj("memo")?.let { memo = it }
    }

    private fun episodeJson(e: SEpisode): JsonObject = jsonOf(
        "url" to e.url, "name" to e.name, "number" to e.episode_number, "scanlator" to e.scanlator, "date" to e.date_upload,
        "summary" to e.summary, "preview" to e.preview_url, "filler" to e.fillermark, "memo" to e.memo,
    )

    private fun episodeOf(o: JsonObject): SEpisode = SEpisode.create().apply {
        url = o.need("url"); name = o.str("name").orEmpty(); episode_number = o.str("number")?.toFloatOrNull() ?: -1f
        scanlator = o.str("scanlator"); date_upload = o.str("date")?.toLongOrNull() ?: 0; summary = o.str("summary")
        preview_url = o.str("preview"); fillermark = o.flag("filler"); o.obj("memo")?.let { memo = it }
    }

    /** Fetches details with episodes or, for a show that is a list of seasons, the seasons. */
    suspend fun details(id: String, known: JsonObject): JsonObject {
        if (id == Local.ID) return Local.details(known)
        val s = AnimeExtensions.source(id)
        val anime = animeOf(known)
        if (anime.fetch_type == FetchType.Seasons) {
            val r = s.getAnimeSeasonUpdate(anime, emptyList(), true, true)
            return jsonOf("anime" to merge(known, r.anime), "episodes" to emptyList<Any>(), "seasons" to r.seasons.map(::animeJson))
        }
        val r = s.getAnimeEpisodeUpdate(anime, emptyList(), true, true)
        val url = (s as? AnimeHttpSource)?.let { h -> runCatching { h.getAnimeUrl(anime) }.getOrNull() }
        return jsonOf("anime" to merge(known, r.anime).with("webUrl" to url?.let(::JsonPrimitive)), "episodes" to r.episodes.map(::episodeJson), "seasons" to emptyList<Any>())
    }

    /** Sources often leave the url, title or cover out of a details answer, so keep what was known. */
    private fun merge(known: JsonObject, fresh: SAnime): JsonObject {
        runCatching { fresh.url }.onFailure { fresh.url = known.need("url") }
        val f = animeJson(fresh)
        return JsonObject((known.keys + f.keys).associateWith { k ->
            val v = f[k]
            val blank = v == null || v is JsonNull || (v is JsonPrimitive && v.content.isEmpty()) || (v is JsonArray && v.isEmpty())
            if (k == "url" || k == "seasons" || blank) known[k] ?: v ?: JsonNull else v!!
        })
    }

    // ---- video ----

    private val HOSTER_METHODS = setOf("getHosterList", "hosterListRequest", "hosterListParse")
    private val BASES = setOf<Class<*>>(AnimeHttpSource::class.java, ParsedAnimeHttpSource::class.java, Any::class.java)

    private fun usesHosters(s: AnimeSource) =
        generateSequence<Class<*>>(s.javaClass) { it.superclass }.takeWhile { it !in BASES }
            .any { c -> c.declaredMethods.any { it.name in HOSTER_METHODS } }

    private fun sorted(s: AnimeSource, v: List<Video>) = if (s is AnimeHttpSource) with(s) { v.sortVideos() } else v

    private fun offer(s: AnimeCatalogueSource, list: List<Video>): List<JsonObject> = sorted(s, list).map { v ->
        val key = randomToken()
        videos[key] = Pending(s, v)
        jsonOf("id" to key, "title" to v.videoTitle.ifBlank { "Video" }, "resolution" to v.resolution, "preferred" to v.preferred)
    }

    suspend fun videos(id: String, episode: JsonObject): JsonArray {
        if (id == Local.ID) return Local.videos(episode)
        val s = AnimeExtensions.source(id)
        val ep = episodeOf(episode)
        if (!usesHosters(s)) {
            @Suppress("DEPRECATION")
            return JsonArray(listOf(jsonOf("name" to "", "videos" to offer(s, s.getVideoList(ep)))))
        }
        var list = s.getHosterList(ep)
        if (s is AnimeHttpSource) list = with(s) { list.sortHosters() }
        return JsonArray(list.map { h ->
            val key = randomToken()
            hosters[key] = PendingHoster(s, h)
            val name = h.hosterName.takeIf { it != Hoster.NO_HOSTER_LIST }.orEmpty()
            jsonOf("id" to key, "name" to name, "lazy" to h.lazy, "videos" to h.videoList?.let { offer(s, it) })
        })
    }

    suspend fun hoster(key: String): JsonArray {
        val p = hosters[key] ?: throw IllegalArgumentException("That server list expired. Reopen the episode.")
        return JsonArray(offer(p.source, p.hoster.videoList ?: p.source.getVideoList(p.hoster)))
    }

    suspend fun resolve(key: String): JsonObject {
        if (key.startsWith("local:")) return Local.resolve(key)
        val p = videos[key] ?: throw IllegalArgumentException("That video link expired. Reopen the episode.")
        val http = p.source as? AnimeHttpSource
        var v = p.video
        if (http != null && !v.initialized) v = http.resolveVideo(v) ?: error("The source could not open this video")
        if (http != null && (v.videoUrl.isBlank() || v.videoUrl == "null")) v = v.copy(videoUrl = http.getVideoUrl(v))
        check(!v.videoUrl.startsWith("magnet:")) { "Torrent sources are not supported" }
        if (http != null && v.usesHttpServer()) {
            val server = servers.computeIfAbsent(http.id) { http.createHttpServer()?.also { it.start() } ?: error("The source's video server did not start") }
            v = v.copyHttpServer(server.listeningPort)
        }
        val headers = v.headers ?: http?.headers
        val kind = Media.sniff(v.videoUrl, headers)
        val audio = v.audioTracks.map { it.lang to Media.register(it.url, headers) }
        // A broken extra track shouldn't stop the picture.
        val audioKind = v.audioTracks.firstOrNull()?.let { runCatching { Media.sniff(it.url, headers) }.getOrNull() }
        val joined = if (kind == "hls" && audioKind == "hls") Media.join(v.videoUrl, headers, audio) else null
        return jsonOf(
            "url" to (joined ?: Media.register(v.videoUrl, headers)),
            "kind" to kind,
            "title" to v.videoTitle,
            "subtitles" to v.subtitleTracks.map { jsonOf("label" to it.lang, "url" to Media.register(it.url, headers)) },
            // Only tracks the player still has to play alongside; joined ones are part of `url`.
            "audio" to (if (joined != null) emptyList() else audio).map { (label, url) -> jsonOf("label" to label, "url" to url, "kind" to audioKind) },
            "timestamps" to v.timestamps.map { jsonOf("start" to it.start, "end" to it.end, "name" to it.name, "type" to it.type.name) },
        )
    }

    // ---- source settings ----

    private fun screen(id: String): PreferenceScreen {
        val s = AnimeExtensions.source(id) as? ConfigurableAnimeSource ?: throw IllegalArgumentException("This source has no settings")
        val prefs = s.sourcePreferences()
        return PreferenceScreen(Injekt.get<Application>()).also { sc ->
            sc.sharedPreferences = prefs
            s.setupPreferenceScreen(sc)
            sc.preferences.forEach { it.sharedPreferences = prefs }
        }
    }

    fun prefs(id: String): JsonArray = JsonArray(screen(id).preferences.mapIndexed { i, p ->
        val base = jsonOf("position" to i, "title" to p.title, "summary" to p.summary, "enabled" to p.isEnabled, "visible" to p.visible)
        when (p) {
            is ListPreference -> base.with(
                // Android fills %s in a list's summary with the chosen entry.
                "summary" to toJson(p.summary?.toString()?.replace("%s", p.entries?.getOrNull(p.findIndexOfValue(p.currentValue as? String))?.toString().orEmpty())),
                "type" to toJson("list"), "entries" to toJson(p.entries.orEmpty()), "values" to toJson(p.entryValues.orEmpty()), "value" to toJson(p.currentValue))
            is MultiSelectListPreference -> base.with("type" to toJson("multi"), "entries" to toJson(p.entries.orEmpty()), "values" to toJson(p.entryValues.orEmpty()), "value" to toJson(p.currentValue))
            is TwoStatePreference -> base.with("type" to toJson("switch"), "value" to toJson(p.currentValue))
            is EditTextPreference -> base.with("type" to toJson("text"), "value" to toJson(p.currentValue))
            else -> base.with("type" to toJson("info"))
        }
    })

    fun setPref(id: String, position: Int, value: JsonElement) {
        val p = screen(id).preferences[position]
        val v: Any = when (p) {
            is TwoStatePreference -> (value as JsonPrimitive).booleanOrNull ?: false
            is MultiSelectListPreference -> (value as JsonArray).map { (it as JsonPrimitive).content }.toSet()
            else -> (value as JsonPrimitive).content
        }
        if (p.callChangeListener(v)) p.saveNewValue(v)
    }
}
