package kumo.host

import com.sun.net.httpserver.HttpExchange
import eu.kanade.tachiyomi.animesource.online.AnimeHttpSource
import okhttp3.Headers
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Relays video, playlists and subtitles with the headers a source asks for, which a browser may not set itself.
 * Every address is an unguessable token, so mpv can open one without the app's cookie.
 */
object Media {
    private class Item(val url: String, val headers: Headers?, val segment: Boolean, val text: String? = null)

    private val secret = randomToken()
    private val items = Collections.synchronizedMap(object : LinkedHashMap<String, Item>(1024, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Item>?) = size > 60_000
    })
    private val client: OkHttpClient by lazy {
        AnimeExtensions.client.newBuilder().cache(null).callTimeout(0, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()
    }

    private val EXTENSIONS = setOf("ts", "m4s", "mp4", "m4a", "m4v", "aac", "mp3", "mkv", "webm", "vtt", "srt", "ass", "m3u8", "key")

    /** FFmpeg, and so mpv, refuses playlist entries without a known extension, hence `fallback`. */
    fun register(url: String, headers: Headers?, segment: Boolean = false, fallback: String? = null): String {
        val id = MessageDigest.getInstance("SHA-256").digest("$secret|$url|$headers".toByteArray()).hex().take(40)
        items[id] = Item(url, headers, segment)
        val ext = url.toHttpUrlOrNull()?.pathSegments?.last()?.substringAfterLast('.', "")?.lowercase()?.takeIf { it in EXTENSIONS } ?: fallback
        return if (ext == null) "/media/$id" else "/media/$id.$ext"
    }

    /**
     * Some sources give the picture and the sound as separate HLS streams. This ties them together in one
     * master playlist, so any player keeps them in step. `audio` is a list of label to relayed address.
     */
    fun join(url: String, headers: Headers?, audio: List<Pair<String, String>>): String {
        val (body, base) = client.newCall(request(Item(url, headers, false), null)).execute().use { r ->
            check(r.isSuccessful) { "The video server answered HTTP ${r.code}. Try another quality or server." }
            r.body.string() to r.request.url
        }
        val tracks = audio.mapIndexed { i, (label, address) ->
            val name = label.replace(Regex("[\"\r\n]"), "").ifBlank { "Track ${i + 1}" }
            val on = if (i == 0) "YES" else "NO"
            "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"kumo\",NAME=\"$name\",DEFAULT=$on,AUTOSELECT=$on,URI=\"$address\""
        }
        val streams = if ("#EXT-X-STREAM-INF" in body) {
            rewrite(body, base, headers).lines().filterNot { it.startsWith("#EXTM3U") || it.startsWith("#EXT-X-MEDIA:TYPE=AUDIO") }.map {
                if (it.startsWith("#EXT-X-STREAM-INF")) it.trim().replace(Regex(",AUDIO=\"[^\"]*\""), "") + ",AUDIO=\"kumo\"" else it
            }
        } else {
            listOf("#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO=\"kumo\"", register(url, headers, fallback = "m3u8"))
        }
        val text = (listOf("#EXTM3U") + tracks + streams).joinToString("\n", postfix = "\n")
        val id = MessageDigest.getInstance("SHA-256").digest("$secret|$text".toByteArray()).hex().take(40)
        items[id] = Item(url, headers, false, text)
        return "/media/$id.m3u8"
    }

    private val made = ConcurrentHashMap<String, (HttpExchange, Int?) -> Unit>()

    /** Something this computer makes itself. `part` is the number in /media/<id>-<part>.ts, if there is one. */
    fun local(key: String, ext: String, answer: (ex: HttpExchange, part: Int?) -> Unit): String {
        val id = MessageDigest.getInstance("SHA-256").digest("$secret|local|$key".toByteArray()).hex().take(40)
        made[id] = answer
        return "/media/$id.$ext"
    }

    private val TYPES = mapOf("mp4" to "video/mp4", "m4v" to "video/mp4", "mov" to "video/mp4", "webm" to "video/webm", "mkv" to "video/x-matroska")

    fun file(ex: HttpExchange, f: File) {
        val size = f.length()
        val range = ex.requestHeaders.getFirst("Range")?.let { Regex("bytes=(\\d*)-(\\d*)").matchEntire(it.trim()) }
        val a = range?.groupValues?.get(1).orEmpty()
        val b = range?.groupValues?.get(2).orEmpty()
        val from = if (a.isEmpty() && b.isNotEmpty()) maxOf(0, size - b.toLong()) else a.toLongOrNull() ?: 0
        val to = if (a.isEmpty()) size - 1 else minOf(b.toLongOrNull() ?: (size - 1), size - 1)
        ex.responseHeaders.set("Accept-Ranges", "bytes")
        ex.responseHeaders.set("Content-Type", TYPES[f.extension.lowercase()] ?: "application/octet-stream")
        if (range != null && from > to) { ex.responseHeaders.set("Content-Range", "bytes */$size"); return ex.sendResponseHeaders(416, -1) }
        if (range != null) ex.responseHeaders.set("Content-Range", "bytes $from-$to/$size")
        val code = if (range != null) 206 else 200
        if (ex.requestMethod == "HEAD") return ex.sendResponseHeaders(code, -1)
        ex.sendResponseHeaders(code, to - from + 1)
        java.io.RandomAccessFile(f, "r").use { r ->
            r.seek(from)
            val buffer = ByteArray(256 * 1024)
            var left = to - from + 1
            ex.responseBody.use { out ->
                while (left > 0) { val n = r.read(buffer, 0, minOf(left, buffer.size.toLong()).toInt()); if (n < 0) break; out.write(buffer, 0, n); left -= n }
            }
        }
    }

    private fun request(item: Item, range: String?): Request {
        val b = Request.Builder().url(item.url)
        item.headers?.let { b.headers(it) }
        if (range != null) b.header("Range", range)
        // Byte ranges only make sense on the unencoded file.
        return b.header("Accept-Encoding", "identity").build()
    }

    private fun isPlaylist(r: Response): Boolean {
        val src = r.body.source()
        src.request(32)
        val head = src.peek().let { p -> p.readUtf8(minOf(32, src.buffer.size)) }
        return head.removePrefix("\uFEFF").trimStart().startsWith("#EXTM3U")
    }

    fun sniff(url: String, headers: Headers?): String {
        if (url.toHttpUrlOrNull() == null) return "file"
        return try {
            client.newCall(request(Item(url, headers, false), "bytes=0-1023")).execute().use { r ->
                when {
                    !r.isSuccessful -> error("The video server answered HTTP ${r.code}. Try another quality or server.")
                    isPlaylist(r) -> "hls"
                    r.header("Content-Type").orEmpty().contains("dash+xml") || r.request.url.encodedPath.endsWith(".mpd") -> "dash"
                    else -> "file"
                }
            }
        } catch (e: java.io.IOException) {
            throw IllegalStateException("The video server can't be reached: ${describe(e)}", e)
        }
    }

    fun serve(ex: HttpExchange, id: String) {
        val name = id.substringBefore('.')
        made[name.substringBefore('-')]?.let { return it(ex, name.substringAfter('-', "").toIntOrNull()) }
        val item = items[name] ?: return Server.text(ex, 404, "Expired")
        item.text?.let { return Server.bytes(ex, 200, "application/vnd.apple.mpegurl", it.toByteArray()) }
        val vtt = ex.requestURI.query == "vtt"
        client.newCall(request(item, ex.requestHeaders.getFirst("Range").takeUnless { vtt })).execute().use { r ->
            if (vtt && r.isSuccessful) return Server.bytes(ex, 200, "text/vtt; charset=utf-8", Subtitles.toVtt(r.body.bytes()).toByteArray())
            if (r.isSuccessful && isPlaylist(r)) {
                val body = rewrite(r.body.string(), r.request.url, item.headers)
                return Server.bytes(ex, 200, "application/vnd.apple.mpegurl", body.toByteArray())
            }
            val src = r.body.source()
            val skip = if (item.segment && r.code == 200) disguise(src) else 0
            src.skip(skip)
            listOf("Content-Range", "Accept-Ranges").forEach { h -> r.header(h)?.let { ex.responseHeaders.set(h, it) } }
            ex.responseHeaders.set("Content-Type", if (skip > 0) "video/mp2t" else r.header("Content-Type") ?: "application/octet-stream")
            ex.responseHeaders.set("Cache-Control", "no-store")
            val length = r.body.contentLength()
            if (ex.requestMethod == "HEAD") return ex.sendResponseHeaders(r.code, -1)
            ex.sendResponseHeaders(r.code, if (length < 0) 0 else (length - skip).let { if (it == 0L) -1 else it })
            ex.responseBody.use { out -> src.inputStream().copyTo(out, 64 * 1024) }
        }
    }

    /** Some hosts hide MPEG-TS behind a fake image header; returns how many bytes to drop. */
    private fun disguise(src: okio.BufferedSource): Long {
        src.request(64 * 1024)
        val b = src.peek().readByteArray(minOf(64 * 1024, src.buffer.size))
        val image = b.size > 4 && (b[0] == 0x89.toByte() && b[1] == 'P'.code.toByte() || b[0] == 0xff.toByte() && b[1] == 0xd8.toByte() || b[0] == 'G'.code.toByte() && b[1] == 'I'.code.toByte() && b[2] == 'F'.code.toByte())
        if (!image) return 0
        return (0 until b.size - 376).firstOrNull { b[it] == 0x47.toByte() && b[it + 188] == 0x47.toByte() && b[it + 376] == 0x47.toByte() }?.toLong() ?: 0
    }

    private val URI_ATTR = Regex("URI=\"([^\"]+)\"")

    private fun rewrite(body: String, base: okhttp3.HttpUrl, headers: Headers?): String {
        val master = "#EXT-X-STREAM-INF" in body
        fun proxied(ref: String, segment: Boolean, ext: String) = base.resolve(ref)?.let { register(it.toString(), headers, segment, ext) } ?: ref
        return body.lineSequence().joinToString("\n") { line ->
            val t = line.trim()
            when {
                t.isEmpty() -> line
                t.startsWith("#") -> {
                    val ext = if ("-KEY" in t) "key" else if ("-MAP" in t) "mp4" else if ("-MEDIA:" in t || "I-FRAME" in t) "m3u8" else "ts"
                    URI_ATTR.replace(line) { m -> if (m.groupValues[1].startsWith("data:")) m.value else "URI=\"${proxied(m.groupValues[1], false, ext)}\"" }
                }
                else -> proxied(t, !master, if (master) "m3u8" else "ts")
            }
        }
    }

    /** Covers and previews, fetched the way the extension would so its headers and cookies apply. */
    fun image(ex: HttpExchange, source: String, url: String) {
        if (source == "anilist" || (source == Local.ID && url.startsWith("https://"))) return Anilist.image(ex, url)
        if (source == Local.ID) return Local.image(ex, url)
        val s = AnimeExtensions.source(source) as? AnimeHttpSource
        val absolute = if (url.startsWith("//")) "https:$url" else url
        val b = Request.Builder().url(absolute)
        s?.headers?.let { b.headers(it) }
        b.header("Accept", "image/avif,image/webp,image/*,*/*;q=0.8")
        (s?.client ?: AnimeExtensions.client).newCall(b.build()).execute().use { r ->
            val type = r.header("Content-Type").orEmpty()
            if (!r.isSuccessful || type.startsWith("text/")) return Server.text(ex, 502, "HTTP ${r.code}")
            ex.responseHeaders.set("Cache-Control", "private, max-age=604800")
            Server.bytes(ex, 200, type.ifEmpty { "image/jpeg" }, r.body.bytes())
        }
    }
}

object Subtitles {
    private val SRT_TIME = Regex("(\\d{1,2}:\\d{2}:\\d{2}),(\\d{3})")
    private val ASS_TAG = Regex("\\{[^}]*\\}")

    fun toVtt(data: ByteArray): String {
        val text = decode(data).removePrefix("\uFEFF").replace("\r\n", "\n").replace('\r', '\n')
        return when {
            text.startsWith("WEBVTT") -> text
            "[Script Info]" in text || "\nDialogue:" in text -> ass(text)
            else -> "WEBVTT\n\n" + SRT_TIME.replace(text, "$1.$2")
        }
    }

    private fun decode(b: ByteArray): String = when {
        b.size > 1 && b[0] == 0xff.toByte() && b[1] == 0xfe.toByte() -> String(b, Charsets.UTF_16LE)
        b.size > 1 && b[0] == 0xfe.toByte() && b[1] == 0xff.toByte() -> String(b, Charsets.UTF_16BE)
        else -> String(b)
    }

    private fun ass(text: String): String {
        fun time(t: String): String {
            val (h, m, s) = t.trim().split(":")
            return "%02d:%02d:%s0".format(h.toInt(), m.toInt(), s.padStart(5, '0'))
        }
        val cues = text.lineSequence().filter { it.startsWith("Dialogue:") }.mapNotNull { l ->
            val p = l.removePrefix("Dialogue:").split(",", limit = 10)
            // Lines with drawing commands are shapes, not text.
            if (p.size < 10 || "\\p1" in p[9]) return@mapNotNull null
            val body = ASS_TAG.replace(p[9], "").replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
                .replace("&", "&amp;").replace("<", "&lt;").trim()
            if (body.isEmpty()) null else runCatching { "${time(p[1])} --> ${time(p[2])}\n$body\n" }.getOrNull()
        }.sorted()
        return "WEBVTT\n\n" + cues.joinToString("\n")
    }
}
