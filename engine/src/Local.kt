package kumo.host

import com.sun.net.httpserver.HttpExchange
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Semaphore
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** What a file name says about a video. */
data class Parsed(val title: String, val season: Int?, val episode: Double?)

object Names {
    private val BRACKETS = Regex("\\[[^\\]]*]|\\{[^}]*}|\\((?=[^)]*(?:\\d{3,4}p|x26|hevc|av1|bd|web|dvd|flac|aac|10.?bit|\\d{4}x\\d{3,4}))[^)]*\\)", RegexOption.IGNORE_CASE)
    private val JUNK = Regex("(?i)\\b(\\d{3,4}p|4k|uhd|blu-?ray|bdrip|bd|web-?dl|web-?rip|web|hdtv|dvdrip|x26[45]|h ?26[45]|hevc|av1|avc|10-?bit|8-?bit|aac.*|flac.*|opus.*|ddp?\\d?.*|dual[ -]?audio|multi[ -]?subs?|remux|uncensored)\\b.*$")
    private val SXE = Regex("(?i)\\bS(\\d{1,2})[ ._-]*E(\\d{1,4}(?:\\.5)?)\\b|\\b(\\d{1,2})x(\\d{2,3})\\b")
    private val EP = listOf(
        Regex("(?i)\\s+-\\s+(?:episode|ep\\.?|e)?\\s*(\\d{1,4}(?:\\.5)?)(?:v\\d)?(?=\\s|$)"),
        Regex("(?i)\\b(?:episode|ep\\.?|e)\\s*(\\d{1,4}(?:\\.5)?)(?:v\\d)?(?=\\s|$)"),
        Regex("\\s(\\d{2,3}(?:\\.5)?)(?:v\\d)?\\s*$"),
        Regex("^(\\d{1,3})(?=\\s*(?:-|\\.|$|\\s))"),
    )
    private val SEASON = Regex("(?i)[\\s-]*\\b(?:season\\s*(\\d{1,2})|s(\\d{1,2}))\\s*$")
    private val SEASON_DIR = Regex("(?i)^(?:season|s)\\s*(\\d{1,2})$")
    val EXTRA = Regex("(?i)(?:^|[\\s._\\[-])(?:NC ?(?:OP|ED)\\d*|creditless|menu\\d*|sample|trailer|PV\\d*|CM\\d*|preview)(?:$|[\\s._\\]-])")

    private fun tidy(s: String): String {
        var t = s.replace('_', ' ')
        if (' ' !in t.trim()) t = t.replace('.', ' ')
        return t.replace(BRACKETS, " ").replace(Regex("\\s+"), " ").trim(' ', '-', '.')
    }

    fun parse(path: Path): Parsed {
        val name = tidy(path.fileName.toString().substringBeforeLast('.'))
        var season: Int? = null
        var episode: Double? = null
        var title = name
        val sxe = SXE.find(name)
        if (sxe != null) {
            val g = sxe.groupValues
            season = (g[1].ifEmpty { g[3] }).toInt(); episode = (g[2].ifEmpty { g[4] }).toDouble()
            title = name.substring(0, sxe.range.first)
        } else {
            val clean = name.replace(JUNK, "").trim(' ', '-')
            title = clean
            EP.firstNotNullOfOrNull { it.find(clean) }?.let { m -> episode = m.groupValues[1].toDouble(); title = clean.substring(0, m.range.first) }
        }
        title = title.replace(JUNK, "").trim(' ', '-', '.')
        // "Show/Season 2/03.mkv": the folders say what the file doesn't.
        var dir = path.parent
        val inSeason = dir?.fileName?.let { SEASON_DIR.find(tidy(it.toString())) }
        if (inSeason != null) { season = season ?: inSeason.groupValues[1].toInt(); dir = dir.parent }
        if (title.none { it.isLetter() }) title = dir?.fileName?.let { tidy(it.toString()).replace(JUNK, "").trim(' ', '-') }.orEmpty().ifEmpty { name }
        SEASON.find(title)?.let { m -> season = season ?: (m.groupValues[1].ifEmpty { m.groupValues[2] }).toInt(); title = title.substring(0, m.range.first).trim(' ', '-') }
        return Parsed(title.ifEmpty { name }, season, episode)
    }
}

/** Shows made from the video files in the folders the user picked. It answers like any other source. */
object Local {
    const val ID = "local"
    const val NAME = "My files"
    private val VIDEO = setOf("mkv", "mp4", "m4v", "webm", "avi", "mov", "ts", "m2ts", "wmv", "flv", "ogm")

    class Item(val id: String, val file: File, val number: Double?, val changed: Long)
    class Show(val key: String, val title: String, val items: List<Item>) { val changed = items.maxOf { it.changed } }

    private val store by lazy { JsonStore(File(Env.dataDir, "collection.json")) }
    private val shows = ConcurrentHashMap<String, Show>()
    private val files = ConcurrentHashMap<String, Item>()
    private val scanning = AtomicBoolean()
    @Volatile private var scannedAt = 0L
    @Volatile private var trouble: List<String> = emptyList()

    private fun plain(s: String) = s.lowercase().filter { it.isLetterOrDigit() }
    private fun hash(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).hex().take(24)
    private fun folders() = store.value.arr("folders").map { (it as JsonPrimitive).content }
    fun any() = folders().isNotEmpty()

    fun addFolder(path: String) {
        val dir = File(path).canonicalFile
        require(dir.isDirectory) { "That folder can't be opened" }
        require(dir.path != File(System.getenv("SystemDrive") + "\\").path) { "Choose a folder, not the whole Windows drive" }
        store.update { it.with("folders" to toJson((folders() + dir.path).distinct())) }
        scan(wait = true)
    }

    fun removeFolder(path: String) {
        store.update { it.with("folders" to toJson(folders() - path)) }
        scan(wait = true)
    }

    fun setLookup(on: Boolean) { store.update { it.with("lookup" to toJson(on)) }; if (on) scan() }

    fun status(remote: Boolean): JsonObject {
        if (System.currentTimeMillis() - scannedAt > 60_000) scan()
        return jsonOf(
            "folders" to if (remote) emptyList<Any>() else folders().map { jsonOf("path" to it, "ok" to File(it).isDirectory) },
            "shows" to shows.size, "files" to files.size, "scanning" to scanning.get(), "lookup" to (store.value.str("lookup") != "false"),
            "convert" to (Transcoder.ffmpeg != null), "trouble" to if (remote) emptyList<Any>() else trouble,
        )
    }

    fun scan(wait: Boolean = false) {
        if (!scanning.compareAndSet(false, true)) return
        val job = {
            try { index() } catch (e: Throwable) { e.printStackTrace() } finally { scannedAt = System.currentTimeMillis(); scanning.set(false) }
        }
        if (wait) job() else thread(isDaemon = true, name = "collection-scan") { job() }
        thread(isDaemon = true, name = "collection-lookup") { while (scanning.get()) Thread.sleep(100); lookup() }
    }

    private fun index() {
        val found = LinkedHashMap<String, MutableList<Pair<Parsed, Item>>>()
        val bad = mutableListOf<String>()
        for (root in folders()) {
            if (!File(root).isDirectory) { bad += "$root isn't available right now"; continue }
            Files.walkFileTree(File(root).toPath(), object : SimpleFileVisitor<Path>() {
                override fun visitFile(p: Path, a: BasicFileAttributes): FileVisitResult {
                    val name = p.fileName.toString()
                    if (name.substringAfterLast('.', "").lowercase() !in VIDEO || name.startsWith(".") || Names.EXTRA.containsMatchIn(name.substringBeforeLast('.'))) return FileVisitResult.CONTINUE
                    val n = Names.parse(p)
                    val title = n.title + if ((n.season ?: 1) > 1) " Season ${n.season}" else ""
                    found.getOrPut(plain(title).ifEmpty { title }) { mutableListOf() } += n.copy(title = title) to Item(hash(p.toString()), p.toFile(), n.episode, a.lastModifiedTime().toMillis())
                    return FileVisitResult.CONTINUE
                }
                override fun visitFileFailed(p: Path, e: java.io.IOException) = FileVisitResult.CONTINUE
            })
        }
        val next = found.mapValues { (k, l) ->
            Show(k, l.first().first.title, l.map { it.second }.distinctBy { it.id }.sortedWith(compareBy({ it.number ?: 9999.0 }, { it.file.name.lowercase() })))
        }
        // A drive that is unplugged for a moment shouldn't lose its shows' progress, which is stored apart from this index.
        shows.keys.retainAll(next.keys); shows.putAll(next)
        val all = next.values.flatMap { it.items }.associateBy { it.id }
        files.keys.retainAll(all.keys); files.putAll(all)
        trouble = bad
    }

    // ---- details from AniList ----

    private val looking = AtomicBoolean()

    private fun lookup() {
        if (store.value.str("lookup") == "false" || !looking.compareAndSet(false, true)) return
        try {
            for (s in shows.values.sortedByDescending { it.changed }) try { Anilist.look(s.title) } catch (_: Exception) { return }
        } finally { looking.set(false) }
    }

    private val STATUS = mapOf("RELEASING" to 1, "FINISHED" to 2, "CANCELLED" to 5, "HIATUS" to 6, "NOT_YET_RELEASED" to 7)

    // ---- answering like a source ----

    fun listing() = jsonOf("id" to ID, "name" to NAME, "lang" to "all", "latest" to true, "icon" to null, "nsfw" to false, "configurable" to false)

    private fun showJson(s: Show): JsonObject {
        val m = if (store.value.str("lookup") == "false") null else Anilist.forTitle(s.title)
        return jsonOf(
            "url" to s.key, "title" to s.title, "thumbnail" to (m?.str("cover") ?: "cover:${s.key}"), "background" to m?.str("banner"),
            "status" to (STATUS[m?.str("status")] ?: 0), "description" to m?.str("description"), "genres" to (m?.get("genres") ?: emptyList<String>()),
            "seasons" to false, "seasonNumber" to -1,
        )
    }

    fun browse(kind: String, page: Int, query: String): JsonObject {
        // Asked right after starting, the first look through the folders may still be running.
        val until = System.currentTimeMillis() + 20_000
        while (scannedAt == 0L && scanning.get() && System.currentTimeMillis() < until) Thread.sleep(50)
        val want = plain(query)
        val list = shows.values.filter { kind != "search" || plain(it.title).contains(want) }
            .sortedWith(if (kind == "latest") compareByDescending { it.changed } else compareBy { it.title.lowercase() })
        val size = 60
        return jsonOf("items" to list.drop((page - 1) * size).take(size).map(::showJson), "hasNext" to (list.size > page * size))
    }

    private fun label(n: Double) = if (n % 1.0 == 0.0) n.toInt().toString() else n.toString()

    fun details(known: JsonObject): JsonObject {
        val s = shows[known.need("url")] ?: throw IllegalArgumentException("This show's files aren't in your folders any more")
        val episodes = s.items.asReversed().map { i ->
            jsonOf(
                "url" to i.id, "name" to (i.number?.let { "Episode ${label(it)}" } ?: if (s.items.size == 1) "Movie" else i.file.nameWithoutExtension),
                "number" to (i.number ?: -1), "date" to i.changed, "preview" to if (Transcoder.ffmpeg != null) "frame:${i.id}" else null, "filler" to false,
            )
        }
        return jsonOf("anime" to showJson(s), "episodes" to episodes, "seasons" to emptyList<Any>())
    }

    private fun item(id: String) = files[id] ?: throw IllegalArgumentException("That file isn't in your folders any more")

    /** The original comes first; the player moves to the converted one by itself if a device can't play it. */
    fun videos(episode: JsonObject): JsonArray {
        val i = item(episode.need("url"))
        val p = Transcoder.probe(i.file)
        val original = jsonOf("id" to "local:file:${i.id}", "title" to listOfNotNull("Original", p?.summary).joinToString(" · "), "preferred" to (p?.direct ?: true))
        val converted = p?.let { jsonOf("id" to "local:hls:${i.id}", "title" to if (it.audio.size > 1) "Converted, with a choice of ${it.audio.size} audio tracks" else "Converted for this device", "preferred" to !it.direct, "fallback" to true) }
        return JsonArray(listOf(jsonOf("name" to "Your files", "videos" to listOfNotNull(original, converted))))
    }

    fun resolve(key: String): JsonObject {
        val (_, how, id) = key.split(":")
        val i = item(id)
        val p = Transcoder.probe(i.file)
        val subs = p?.subtitles.orEmpty().filter { !it.picture || Transcoder.ffmpeg != null }.map { t -> if (t.picture) jsonOf("label" to t.label, "kind" to "pictures", "url" to Media.local("pictures|$id|${t.index}", "sup") { ex, _ -> Transcoder.pictures(ex, i.file, t.index) }) else jsonOf("label" to t.label, "url" to Media.local("sub|$id|${t.index}", "ass") { ex, _ -> Transcoder.subtitle(ex, i.file, t.index) }) } +
            sidecars(i.file).map { f -> jsonOf("label" to f.nameWithoutExtension.removePrefix(i.file.nameWithoutExtension).trim('.', ' ', '_').ifEmpty { "Subtitles" }, "url" to Media.local("side|${f.path}", f.extension.lowercase()) { ex, _ -> subtitleFile(ex, f) }) }
        val url = if (how == "hls") Transcoder.playlist(i.file, p ?: error("Converting needs ffmpeg")) else Media.local("file|$id", i.file.extension.lowercase()) { ex, _ -> Media.file(ex, i.file) }
        return jsonOf("url" to url, "kind" to if (how == "hls") "hls" else "file", "title" to i.file.name, "subtitles" to subs, "audio" to emptyList<Any>(), "timestamps" to p?.chapters.orEmpty())
    }

    private fun sidecars(video: File): List<File> = video.parentFile.listFiles { f ->
        f.isFile && f.extension.lowercase() in setOf("srt", "ass", "ssa", "vtt") && f.name.startsWith(video.nameWithoutExtension, ignoreCase = true)
    }.orEmpty().sorted()

    fun subtitleFile(ex: HttpExchange, f: File) {
        val data = f.readBytes()
        if (ex.requestURI.query == "vtt") Server.bytes(ex, 200, "text/vtt; charset=utf-8", Subtitles.toVtt(data).toByteArray()) else Server.bytes(ex, 200, "text/plain", data)
    }

    // ---- pictures ----

    private val drawing = Semaphore(2)

    /** `cover:` is the folder's own picture or a frame of the first episode; `frame:` is a still from one episode. */
    fun image(ex: HttpExchange, url: String) {
        val (kind, id) = url.split(":", limit = 2)
        val i = if (kind == "cover") shows[id]?.items?.firstOrNull() else files[id]
        if (i == null) return Server.text(ex, 404, "Not found")
        if (kind == "cover") {
            i.file.parentFile.listFiles { f -> f.nameWithoutExtension.lowercase() in setOf("cover", "poster", "folder") && f.extension.lowercase() in setOf("jpg", "jpeg", "png", "webp") }
                ?.firstOrNull()?.let { return Server.bytes(ex, 200, if (it.extension.lowercase() == "png") "image/png" else if (it.extension.lowercase() == "webp") "image/webp" else "image/jpeg", it.readBytes()) }
        }
        val out = File(Env.dataDir, "frames/${i.id}-${i.changed}.jpg")
        if (!out.exists()) {
            drawing.acquire()
            try { if (!out.exists()) Transcoder.frame(i.file, out) } finally { drawing.release() }
        }
        if (!out.exists()) return Server.text(ex, 404, "No picture")
        ex.responseHeaders.set("Cache-Control", "private, max-age=604800")
        Server.bytes(ex, 200, "image/jpeg", out.readBytes())
    }
}
