package kumo.host

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.File

/** Library, watch progress and history for anime. Suwayomi keeps the same things for manga. */
object AnimeLibrary {
    private val store by lazy { JsonStore(File(Env.dataDir, "anime/library.json")) }

    private fun key(source: String, url: String) = "$source|$url"
    private fun entry(source: String, url: String) = store.value[key(source, url)] as? JsonObject
    private fun now() = System.currentTimeMillis()

    private fun edit(source: String, anime: JsonObject, change: (JsonObject) -> JsonObject) = store.update { all ->
        val k = key(source, anime.need("url"))
        val e = all[k] as? JsonObject ?: jsonOf("source" to source, "sourceName" to AnimeExtensions.sourceName(source), "anime" to anime, "inLibrary" to false)
        all.with(k to change(e))
    }

    suspend fun open(source: String, anime: JsonObject, refresh: Boolean): JsonObject {
        val saved = entry(source, anime.need("url"))
        if (saved != null && !refresh && source != Local.ID && (saved.arr("episodes").isNotEmpty() || saved.arr("seasons").isNotEmpty())) return saved
        val d = AnimeApi.details(source, saved?.obj("anime") ?: anime)
        val fresh = arrayOf("anime" to d.getValue("anime"), "episodes" to d.getValue("episodes"), "seasons" to d.getValue("seasons"), "checkedAt" to toJson(now()))
        if (saved != null) edit(source, anime) { it.with(*fresh) }
        return entry(source, anime.need("url"))
            ?: jsonOf("source" to source, "sourceName" to AnimeExtensions.sourceName(source), "inLibrary" to false).with(*fresh)
    }

    /** `known` is what the interface has loaded, kept so a new library entry opens instantly. */
    fun setInLibrary(source: String, known: JsonObject, wanted: Boolean) = edit(source, known.obj("anime")!!) { e ->
        e.with(
            "anime" to known["anime"], "episodes" to known["episodes"], "seasons" to known["seasons"],
            "inLibrary" to toJson(wanted), "addedAt" to toJson(now()),
        )
    }

    fun progress(source: String, known: JsonObject, updates: JsonArray) = edit(source, known.obj("anime")!!) { e ->
        val progress = (e.obj("progress") ?: JsonObject(emptyMap())).toMutableMap()
        var last = e["last"]
        updates.map { it.jsonObject }.forEach { u ->
            val url = u.need("url")
            val old = progress[url] as? JsonObject
            // Marking something unwatched also forgets where it was stopped.
            val cleared = if (u.str("seen") == "false") JsonPrimitive(0) else null
            progress[url] = jsonOf(
                "position" to (u["position"] ?: cleared ?: old?.get("position") ?: JsonPrimitive(0)),
                "duration" to (u["duration"] ?: old?.get("duration") ?: JsonPrimitive(0)),
                "seen" to (u["seen"] ?: old?.get("seen") ?: JsonPrimitive(false)), "at" to now(),
            )
            if (u.containsKey("position")) last = jsonOf("url" to url, "name" to u.str("name"), "at" to now())
        }
        val eps = e["episodes"] ?: known["episodes"]
        e.with("progress" to JsonObject(progress), "last" to last, "episodes" to eps)
    }

    fun reset(source: String, url: String) = store.update { all ->
        val e = all[key(source, url)] as? JsonObject ?: return@update all
        all.with(key(source, url) to e.with("progress" to JsonObject(emptyMap()), "last" to null))
    }

    fun list(): JsonArray = JsonArray(store.value.values.map { it.jsonObject }.filter { it.flag("inLibrary") }.map(::summary))

    fun history(): JsonArray = JsonArray(
        store.value.values.map { it.jsonObject }.filter { it.obj("last") != null }
            .sortedByDescending { it.obj("last")!!.need("at").toLong() }.take(200).map(::summary),
    )

    fun clearHistory() = store.update { all ->
        JsonObject(all.filterValues { it.jsonObject.flag("inLibrary") }.mapValues { it.value.jsonObject.with("last" to null) })
    }

    private fun summary(e: JsonObject): JsonObject {
        val eps = e.arr("episodes")
        val progress = e.obj("progress")
        val seen = eps.count { (progress?.get(it.jsonObject.need("url")) as? JsonObject)?.flag("seen") == true }
        val last = e.obj("last")
        val latest = last?.let { progress?.get(it.need("url")) as? JsonObject }
        return jsonOf(
            "source" to e.need("source"), "sourceName" to e.str("sourceName"), "anime" to e["anime"], "inLibrary" to e.flag("inLibrary"),
            "addedAt" to e["addedAt"], "total" to eps.size, "unseen" to eps.size - seen, "last" to last,
            "lastProgress" to latest,
            // Nothing to carry on with: the newest episode is watched. A new one changes that by itself.
            "finished" to (latest?.flag("seen") == true && (seen == eps.size || eps.firstOrNull()?.jsonObject?.str("url") == last.str("url"))),
        )
    }

    suspend fun refreshAll(): JsonObject = coroutineScope {
        val gate = Semaphore(4)
        val results = store.value.values.map { it.jsonObject }.filter { it.flag("inLibrary") }.map { e ->
            async {
                gate.withPermit {
                    try {
                        val before = e.arr("episodes").size
                        val after = open(e.need("source"), e.obj("anime")!!, true).arr("episodes").size
                        maxOf(0, after - before)
                    } catch (_: Exception) { -1 }
                }
            }
        }.awaitAll()
        jsonOf("new" to results.filter { it > 0 }.sum(), "failed" to results.count { it < 0 })
    }
}
