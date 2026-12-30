package kumo.host

import com.sun.net.httpserver.HttpExchange
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import java.io.File
import java.net.URI
import java.nio.file.Files
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.security.MessageDigest
import java.text.Normalizer
import java.time.LocalDate
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Compares titles the way people do: "2nd Season", "S2" and "II" are the same thing. */
object Titles {
    private val NOISE = Regex("\\((?:tv|dub|sub|dubbed|subbed|uncensored|(?:19|20)\\d\\d)\\)")
    private val ROMAN = mapOf("ii" to 2, "iii" to 3, "iv" to 4, "v" to 5, "vi" to 6)
    class Name(val words: List<String>, val season: Int) { val plain = words.joinToString("") }

    fun read(title: String): Name {
        var t = Normalizer.normalize(title.lowercase(), Normalizer.Form.NFKD).replace(Regex("\\p{M}"), "").replace("×", "x").replace(NOISE, " ")
        var season = 1
        listOf(Regex("\\b(\\d{1,2})(?:st|nd|rd|th) season\\b"), Regex("\\bseason (\\d{1,2})\\b"), Regex("\\bs(\\d{1,2})\\b")).forEach { r -> r.find(t)?.let { season = it.groupValues[1].toInt(); t = t.removeRange(it.range) } }
        val words = t.split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }.toMutableList()
        if (season == 1 && words.size > 1) (ROMAN[words.last()] ?: words.last().takeIf { it.length == 1 }?.toIntOrNull()?.takeIf { it > 1 })?.let { season = it; words.removeLast() }
        return Name(words, season)
    }

    fun score(a: Name, b: Name): Double {
        if (a.words.isEmpty() || b.words.isEmpty()) return 0.0
        val same = if (a.plain == b.plain) 1.0 else { val left = b.words.toMutableList(); 2.0 * a.words.count { left.remove(it) } / (a.words.size + b.words.size) * 0.98 }
        return if (a.season == b.season) same else same * 0.6
    }
}

/**
 * Metadata from AniList. It allows about 30 requests a minute, so everything is kept on disk: an old answer is shown
 * at once and renewed behind the scenes, and when AniList can't be reached the old answer simply stays.
 */
object Anilist {
    private const val DAY = 86_400_000L
    private val root by lazy { File(Env.dataDir, "anilist").also { File(it, "pages").mkdirs(); File(it, "media").mkdirs(); File(it, "images").mkdirs() } }
    private val client = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build()
    private val matches by lazy { JsonStore(File(root, "matches.json")) }
    private fun now() = System.currentTimeMillis()
    private fun sha(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).hex().take(40)

    private const val CARD = "id type format status season seasonYear startDate{year} episodes chapters averageScore genres isAdult bannerImage " +
        "title{romaji english native} synonyms coverImage{extraLarge color} nextAiringEpisode{episode airingAt} description(asHtml:false)"

    // ---- asking AniList, within its limit ----

    private val sent = ArrayDeque<Long>()
    @Volatile private var blockedUntil = 0L

    /** `units` is how many lists a query holds, which is what AniList counts. Work nobody is waiting for leaves room for the rest. */
    private fun turn(units: Int, background: Boolean) {
        val giveUp = now() + if (background) 10 * 60_000 else 25_000
        while (true) {
            synchronized(sent) {
                val t = now()
                while (sent.isNotEmpty() && t - sent.first() > 61_000) sent.removeFirst()
                if (t >= blockedUntil && sent.size + units <= if (background) 14 else 26) { repeat(units) { sent.addLast(t) }; return }
            }
            check(now() < giveUp) { "AniList is busy. Try again in a minute." }
            Thread.sleep(250)
        }
    }

    private fun ask(query: String, vars: JsonObject, units: Int = 1, background: Boolean = false): JsonObject {
        repeat(3) { attempt ->
            turn(units, background)
            val body = jsonOf("query" to query, "variables" to vars).toString().toRequestBody("application/json".toMediaType())
            client.newCall(Request.Builder().url("https://graphql.anilist.co").header("Accept", "application/json").header("User-Agent", "Kumo").post(body).build()).execute().use { r ->
                if (r.code == 429) { blockedUntil = now() + (r.header("Retry-After")?.toLongOrNull() ?: 60) * 1000; return@repeat }
                if (r.code >= 500 && attempt < 1) { Thread.sleep(800); return@repeat }
                check(r.isSuccessful) { "AniList answered with an error (${r.code})." }
                return json.parseToJsonElement(r.body.string()).jsonObject.obj("data") ?: error("AniList sent an empty answer.")
            }
        }
        error("AniList is busy. Try again in a minute.")
    }

    // ---- the cache ----

    private class Kept(val at: Long, val data: JsonElement)
    private val memory = ConcurrentHashMap<String, Kept>()
    private val running = ConcurrentHashMap<String, CompletableFuture<JsonElement>>()

    private fun write(file: File, bytes: ByteArray) {
        val tmp = File(file.path + "." + randomToken().take(8) + ".tmp")
        tmp.writeBytes(bytes)
        try { Files.move(tmp.toPath(), file.toPath(), REPLACE_EXISTING) } catch (_: java.io.IOException) { tmp.delete() }
    }
    private fun read(file: File): Kept? = runCatching {
        if (!file.exists()) null else json.parseToJsonElement(file.readText()).jsonObject.let { Kept(it.need("at").toLong(), it.getValue("data")) }
    }.getOrNull()
    private fun keep(file: File, key: String, data: JsonElement): Kept {
        if (memory.size > 4000) memory.clear()
        return Kept(now(), data).also { memory[key] = it; write(file, jsonOf("at" to it.at, "data" to data).toString().toByteArray()) }
    }

    /** One request at a time per question, however many pages ask it. */
    private fun once(key: String, load: () -> JsonElement): JsonElement {
        val mine = CompletableFuture<JsonElement>()
        val other = running.putIfAbsent(key, mine)
        if (other != null) return try { other.get() } catch (e: java.util.concurrent.ExecutionException) { throw e.cause ?: e }
        try { return load().also { mine.complete(it) } } catch (e: Throwable) { mine.completeExceptionally(e); throw e } finally { running.remove(key) }
    }

    private fun cached(key: String, life: (JsonElement) -> Long, load: (background: Boolean) -> JsonElement): JsonElement {
        val file = File(root, "pages/${sha(key)}.json")
        val old = memory[key] ?: read(file)?.also { memory[key] = it }
        if (old == null) return once(key) { load(false).also { keep(file, key, it) } }
        if (now() - old.at > life(old.data) && !running.containsKey(key)) {
            thread(isDaemon = true, name = "anilist-renew") { runCatching { once(key) { load(true).also { keep(file, key, it) } } } }
        }
        return old.data
    }

    // ---- titles ----

    private val TAG = Regex("<[^>]+>")
    private fun clean(s: String?) = s?.replace(Regex("(?i)<br\\s*/?>\\s*"), "\n")?.replace(TAG, "")?.replace(Regex("\\n{3,}"), "\n\n")
        ?.replace("&amp;", "&")?.replace("&quot;", "\"")?.replace("&#039;", "'")?.replace("&mdash;", "—")?.replace("&lt;", "<")?.replace("&gt;", ">")?.trim()

    private fun card(m: JsonObject): JsonObject {
        val t = m.obj("title")
        val next = m.obj("nextAiringEpisode")
        return jsonOf(
            "id" to m["id"], "kind" to if (m.str("type") == "MANGA") "manga" else "anime", "romaji" to t?.str("romaji"), "english" to t?.str("english"), "native" to t?.str("native"),
            "synonyms" to m["synonyms"], "format" to m.str("format"), "status" to m.str("status"), "season" to m.str("season"),
            "year" to (m["seasonYear"]?.takeIf { it !is JsonNull } ?: m.obj("startDate")?.get("year")), "episodes" to m["episodes"], "chapters" to m["chapters"],
            "score" to m["averageScore"], "genres" to m["genres"], "adult" to m["isAdult"], "banner" to m.str("bannerImage"),
            "cover" to m.obj("coverImage")?.str("extraLarge"), "color" to m.obj("coverImage")?.str("color"),
            "next" to next?.let { jsonOf("episode" to it["episode"], "at" to it["airingAt"]) }, "description" to clean(m.str("description")),
        )
    }

    private fun mediaFile(id: Int) = File(root, "media/$id.json")
    private fun learn(cards: List<JsonObject>) = cards.forEach { c -> val id = c.need("id").toInt(); keep(mediaFile(id), "m$id", c) }
    private fun cards(list: JsonArray?) = list.orEmpty().mapNotNull { it as? JsonObject }.map(::card).also(::learn)
    private fun life(m: JsonObject?) = if (m?.str("status") in setOf("RELEASING", "NOT_YET_RELEASED")) DAY else 30 * DAY

    private val stale = ConcurrentHashMap.newKeySet<Int>()
    private fun known(id: Int): JsonObject? {
        val k = memory["m$id"] ?: read(mediaFile(id))?.also { memory["m$id"] = it }
        val m = k?.data as? JsonObject
        if (k == null || now() - k.at > life(m)) { stale += id; wake() }
        return m
    }

    // ---- finding the AniList entry for a title from a source ----

    private class Wanted(val key: String, val kind: String, val title: String)
    private val queue = ConcurrentLinkedQueue<Wanted>()
    private val queued = ConcurrentHashMap.newKeySet<String>()
    private fun key(kind: String, title: String) = kind + "|" + Titles.read(title).let { it.plain + "|" + it.season }

    /** The saved answer: an id, 0 for "AniList doesn't have it", or null when nobody has asked. */
    private fun saved(key: String): Int? {
        val m = matches.value.obj(key) ?: return null
        val id = m.need("id").toInt()
        return if (now() - m.need("at").toLong() > (if (id == 0) 14 else 365) * DAY) null else id
    }

    private fun search(w: Wanted, background: Boolean): Int = (once("match " + w.key) {
        saved(w.key)?.let { return@once JsonPrimitive(it) }
        val name = Titles.read(w.title)
        val year = Regex("\\(((?:19|20)\\d\\d)\\)").find(w.title)?.groupValues?.get(1)
        val spoken = w.title.replace(Regex("\\((?:19|20)\\d\\d\\)|\\((?i:tv|dub|sub|uncensored)\\)"), " ").replace(" - ", " ").trim()
        var best: JsonObject? = null
        var top = 0.0
        for (term in linkedSetOf(spoken, name.words.joinToString(" "))) {
            if (term.isBlank()) continue
            val d = ask("query(\$s:String,\$t:MediaType){Page(perPage:8){media(search:\$s,type:\$t){$CARD}}}", jsonOf("s" to term, "t" to w.kind.uppercase()), 1, background)
            for (c in cards(d.obj("Page")?.arr("media"))) {
                fun top(names: List<String>) = names.maxOfOrNull { Titles.score(name, Titles.read(it)) } ?: 0.0
                // A real title beats somebody else's nickname, and a year in the name settles ties.
                val s = maxOf(top(listOfNotNull(c.str("romaji"), c.str("english"), c.str("native"))), top(c.arr("synonyms").map { (it as JsonPrimitive).content }) * 0.95) +
                    if (year != null && year == c.str("year")) 0.02 else 0.0
                if (s > top) { top = s; best = c }
            }
            if (top >= 0.75) break
        }
        val id = if (top >= 0.75) best!!.need("id").toInt() else 0
        matches.update { it.with(w.key to jsonOf("id" to id, "at" to now())) }
        JsonPrimitive(id)
    } as JsonPrimitive).content.toInt()

    private val working = java.util.concurrent.atomic.AtomicBoolean()
    private fun wake() {
        if ((queue.isEmpty() && stale.isEmpty()) || !working.compareAndSet(false, true)) return
        thread(isDaemon = true, name = "anilist-worker") {
            try {
                // A short wait lets one request answer for everything a page asks about.
                Thread.sleep(300)
                while (true) {
                    val ids = stale.take(50)
                    if (ids.isNotEmpty()) {
                        val d = ask("query(\$i:[Int]){Page(perPage:50){media(id_in:\$i){$CARD}}}", jsonOf("i" to ids), 1, true)
                        cards(d.obj("Page")?.arr("media")); stale.removeAll(ids.toSet())
                        continue
                    }
                    val w = queue.poll() ?: break
                    try { search(w, true) } finally { queued -= w.key }
                }
            } catch (e: Exception) {
                stale.clear(); queue.clear(); queued.clear()
            } finally { working.set(false) }
        }
    }

    /** With `wait`, the answer is final; otherwise unknown titles are looked up later and `pending` says how many. */
    fun match(items: JsonArray, wait: Boolean): JsonObject {
        var pending = 0
        val found = items.take(300).map { it.jsonObject }.map { i ->
            val w = Wanted(key(i.need("kind"), i.need("title")), if (i.need("kind") == "manga") "manga" else "anime", i.need("title"))
            val id = saved(w.key) ?: if (wait) search(w, false) else { pending++; if (queue.size < 150 && queued.add(w.key)) queue += w; null }
            if (id == null || id == 0) null else known(id) ?: if (wait) media(id) else { pending++; null }
        }
        wake()
        return jsonOf("found" to found, "pending" to pending)
    }

    fun forTitle(title: String): JsonObject? = saved(key("anime", title))?.takeIf { it != 0 }?.let(::known)
    fun look(title: String) { search(Wanted(key("anime", title), "anime", title), true) }

    // ---- pages ----

    fun media(id: Int): JsonObject = cached("full|$id", { life(it as? JsonObject).let { d -> if (d == DAY) 2 * DAY else d } }) { bg ->
        val d = ask(
            "query(\$id:Int){Media(id:\$id){$CARD trailer{id site} studios(isMain:true){nodes{name}} streamingEpisodes{title thumbnail} " +
                "relations{edges{relationType(version:2) node{$CARD}}} recommendations(perPage:14,sort:RATING_DESC){nodes{mediaRecommendation{$CARD}}} " +
                "characters(perPage:14,sort:[ROLE,RELEVANCE]){edges{role node{name{full} image{large}}}}}}", jsonOf("id" to id), 1, bg,
        ).obj("Media") ?: throw IllegalArgumentException("AniList doesn't have this title any more")
        val c = card(d); learn(listOf(c))
        c.with(
            "studios" to toJson(d.obj("studios")?.arr("nodes").orEmpty().map { it.jsonObject.str("name") }),
            "stills" to toJson(d.arr("streamingEpisodes").map { it.jsonObject }.map { jsonOf("title" to it.str("title"), "image" to it.str("thumbnail")) }),
            "relations" to toJson(d.obj("relations")?.arr("edges").orEmpty().map { it.jsonObject }.filter { it.obj("node") != null && it.str("relationType") !in setOf("CHARACTER", "OTHER") }.map { jsonOf("type" to it.str("relationType"), "media" to card(it.obj("node")!!)) }),
            "recommendations" to toJson(d.obj("recommendations")?.arr("nodes").orEmpty().mapNotNull { it.jsonObject.obj("mediaRecommendation") }.map(::card)),
            "characters" to toJson(d.obj("characters")?.arr("edges").orEmpty().map { it.jsonObject }.map { jsonOf("role" to it.str("role"), "name" to it.obj("node")?.obj("name")?.str("full"), "image" to it.obj("node")?.obj("image")?.str("large")) }),
        )
    }.jsonObject

    /** Pictures of single episodes, from ani.zip. Nothing else is taken from there. */
    fun episodePictures(id: Int): JsonElement = cached("zip|$id", { if ((it as JsonArray).isEmpty()) 2 * DAY else life(known(id)) }) {
        client.newCall(Request.Builder().url("https://api.ani.zip/mappings?anilist_id=$id").header("User-Agent", "Kumo").build()).execute().use { r ->
            if (r.code == 404) return@cached JsonArray(emptyList())
            check(r.isSuccessful) { "ani.zip answered with an error (${r.code})." }
            val all = (json.parseToJsonElement(r.body.string()) as? JsonObject)?.obj("episodes") ?: JsonObject(emptyMap())
            JsonArray(all.mapNotNull { (n, e) ->
                val number = n.toIntOrNull() ?: return@mapNotNull null
                val image = (e as? JsonObject)?.str("image")?.takeIf(::owns) ?: return@mapNotNull null
                jsonOf("n" to number, "abs" to e.str("absoluteEpisodeNumber")?.toIntOrNull(), "image" to image)
            })
        }
    }

    private val SEASONS = listOf("WINTER", "SPRING", "SUMMER", "FALL")
    private fun season(shift: Int): Pair<String, Int> {
        val d = LocalDate.now().plusMonths(3L * shift)
        return SEASONS[(d.monthValue - 1) / 3] to d.year
    }

    private fun page(vars: JsonObject, args: String, types: String, bg: Boolean): JsonObject {
        val d = ask("query(\$p:Int,$types){Page(page:\$p,perPage:30){pageInfo{hasNextPage} media(isAdult:false,$args){$CARD}}}", vars, 1, bg).obj("Page")!!
        return jsonOf("items" to cards(d.arr("media")), "hasNext" to d.obj("pageInfo")?.get("hasNextPage"))
    }

    fun discover(kind: String, list: String, genre: String?): JsonElement {
        val anime = kind != "manga"
        val v = mutableMapOf<String, Any?>("p" to 1, "t" to if (anime) "ANIME" else "MANGA")
        var types = "\$t:MediaType"; var args = "type:\$t"
        fun add(name: String, type: String, arg: String, value: Any?) { types += ",\$$name:$type"; args += ",$arg:\$$name"; v[name] = value }
        val s = when (list) { "season" -> season(0); "last" -> season(-1); "upcoming" -> season(1); else -> null }
        if (s != null && anime) { add("s", "MediaSeason", "season", s.first); add("y", "Int", "seasonYear", s.second) }
        if (list == "movies") add("f", "MediaFormat", "format", "MOVIE")
        if (list == "manhwa") add("c", "CountryCode", "countryOfOrigin", "KR")
        if (!genre.isNullOrEmpty()) add("g", "String", "genre", genre)
        add("o", "[MediaSort]", "sort", listOf(when (list) { "last", "best" -> "SCORE_DESC"; "season", "upcoming", "popular" -> "POPULARITY_DESC"; else -> "TRENDING_DESC" }))
        val vars = jsonOf(*v.toList().toTypedArray())
        return cached("discover|$vars", { DAY / 2 }) { bg -> page(vars, args, types, bg) }
    }

    fun find(q: Map<String, String>): JsonElement {
        val v = mutableMapOf<String, Any?>("p" to (q["page"]?.toIntOrNull() ?: 1).coerceIn(1, 100), "t" to if (q["kind"] == "manga") "MANGA" else "ANIME")
        var types = "\$t:MediaType"; var args = "type:\$t"
        fun add(name: String, type: String, arg: String, value: Any?) { if (value == null || value == "") return; types += ",\$$name:$type"; args += ",$arg:\$$name"; v[name] = value }
        fun word(k: String) = q[k]?.takeIf { Regex("[A-Z_]{2,30}").matches(it) }
        val text = q["query"]?.trim()?.lowercase()?.take(120)
        add("q", "String", "search", text); add("g", "String", "genre", q["genre"]); add("f", "MediaFormat", "format", word("format")); add("st", "MediaStatus", "status", word("status"))
        val year = q["year"]?.toIntOrNull()
        if (q["kind"] == "manga") { if (year != null) { add("a", "FuzzyDateInt", "startDate_greater", year * 10000 - 1); add("b", "FuzzyDateInt", "startDate_lesser", (year + 1) * 10000) } } else { add("s", "MediaSeason", "season", word("season")); add("y", "Int", "seasonYear", year) }
        add("o", "[MediaSort]", "sort", listOf(word("sort") ?: if (text.isNullOrEmpty()) "TRENDING_DESC" else "SEARCH_MATCH"))
        val vars = jsonOf(*v.toList().toTypedArray())
        return cached("find|$vars", { 3 * DAY }) { bg -> page(vars, args, types, bg) }
    }

    /** Everything airing in the seven days from `start`, a unix time. */
    fun schedule(start: Long): JsonElement {
        val from = start - start % 3600
        return cached("week|$from", { DAY / 2 }) { bg ->
            val all = mutableListOf<JsonObject>()
            for (p in 1..6) {
                val d = ask("query(\$p:Int,\$a:Int,\$b:Int){Page(page:\$p,perPage:50){pageInfo{hasNextPage} airingSchedules(airingAt_greater:\$a,airingAt_lesser:\$b,sort:TIME){airingAt episode media{$CARD}}}}", jsonOf("p" to p, "a" to from - 1, "b" to from + 7 * 86_400), 1, bg).obj("Page")!!
                all += d.arr("airingSchedules").map { it.jsonObject }.filter { it.obj("media")?.flag("isAdult") == false }
                if (d.obj("pageInfo")?.flag("hasNextPage") != true) break
            }
            learn(all.map { card(it.obj("media")!!) })
            toJson(all.map { jsonOf("at" to it["airingAt"], "episode" to it["episode"], "media" to card(it.obj("media")!!).with("description" to null, "synonyms" to null)) })
        }
    }

    // ---- pictures, downloaded once ----

    private const val ROOM = 600L shl 20
    fun owns(url: String): Boolean {
        val u = runCatching { URI(url) }.getOrNull() ?: return false
        return u.scheme == "https" && u.userInfo == null && u.port == -1 && (u.host == "s4.anilist.co" || u.host?.endsWith(".crunchyroll.com") == true || u.host == "artworks.thetvdb.com")
    }

    fun image(ex: HttpExchange, url: String) {
        if (!owns(url)) return Server.text(ex, 403, "Forbidden")
        val name = sha(url)
        val file = File(root, "images/$name")
        if (!file.exists()) {
            once("image $name") {
                if (!file.exists()) client.newCall(Request.Builder().url(url).header("User-Agent", "Kumo").build()).execute().use { r ->
                    check(r.isSuccessful && r.header("Content-Type").orEmpty().startsWith("image/")) { "HTTP ${r.code}" }
                    write(file, r.body.bytes())
                }
                JsonNull
            }
        }
        val data = file.readBytes()
        if (now() - file.lastModified() > DAY) file.setLastModified(now())
        val type = when { data.size > 3 && data[0] == 0x89.toByte() -> "image/png"; data.size > 11 && String(data, 8, 4, Charsets.ISO_8859_1) == "WEBP" -> "image/webp"; data.size > 3 && data[0] == 'G'.code.toByte() -> "image/gif"; else -> "image/jpeg" }
        ex.responseHeaders.set("Cache-Control", "private, max-age=31536000, immutable")
        Server.bytes(ex, 200, type, data)
    }

    private fun files(dir: String) = File(root, dir).listFiles().orEmpty().toList()

    /** Pictures nobody has looked at for the longest go first once they take up too much room. */
    fun tidy() = thread(isDaemon = true, name = "anilist-tidy") {
        val list = files("images").sortedBy { it.lastModified() }
        var size = list.sumOf { it.length() }
        for (f in list) { if (size <= ROOM) break; size -= f.length(); f.delete() }
        files("pages").filter { now() - it.lastModified() > 120 * DAY }.forEach { it.delete() }
    }

    fun status() = jsonOf("bytes" to listOf("pages", "media", "images").sumOf { d -> files(d).sumOf { it.length() } }, "titles" to files("media").size, "waiting" to queue.size + stale.size)
    fun clear() { memory.clear(); listOf("pages", "media", "images").forEach { d -> files(d).forEach { it.delete() } }; matches.update { JsonObject(emptyMap()) } }
}
