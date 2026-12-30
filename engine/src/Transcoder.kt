package kumo.host

import com.sun.net.httpserver.HttpExchange
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.ceil

/** Reads and converts video files with the ffmpeg already on the computer. */
object Transcoder {
    class Sub(val index: Int, val label: String, val picture: Boolean)
    class Probe(val duration: Double, val direct: Boolean, val summary: String, val height: Int, val audio: List<String>, val subtitles: List<Sub>, val chapters: List<JsonObject>)

    private const val STEP = 4
    private fun find(name: String): String? {
        val exe = System.getenv("PATH").orEmpty().split(File.pathSeparator).filter { it.isNotBlank() }
            .flatMap { listOf(File(it, "$name.exe"), File(it, name)) }.firstOrNull { it.isFile } ?: return null
        // Scoop puts a launcher on the path; stopping that would leave the real program running.
        val shim = File(exe.parentFile, "$name.shim").takeIf { it.isFile } ?: return exe.path
        return Regex("path\\s*=\\s*\"?([^\"\\r\\n]+)").find(shim.readText())?.groupValues?.get(1)?.trim()?.takeIf { File(it).isFile } ?: exe.path
    }
    val ffmpeg: String? by lazy { find("ffmpeg") }
    private val ffprobe: String? by lazy { find("ffprobe") }

    private fun run(seconds: Long, vararg cmd: String): String? = bytes(seconds, *cmd)?.decodeToString()

    private fun bytes(seconds: Long, vararg cmd: String): ByteArray? {
        val p = ProcessBuilder(*cmd).redirectError(ProcessBuilder.Redirect.DISCARD).start()
        p.outputStream.close()
        val killer = thread(isDaemon = true) { if (!p.waitFor(seconds, TimeUnit.SECONDS)) p.destroyForcibly() }
        val out = p.inputStream.readBytes()
        p.waitFor(); killer.interrupt()
        return out.takeIf { p.exitValue() == 0 }
    }

    // ---- looking inside a file ----

    private val probes = ConcurrentHashMap<String, Probe>()

    fun probe(f: File): Probe? {
        val tool = ffprobe ?: return null
        val key = "${f.path}|${f.lastModified()}|${f.length()}"
        probes[key]?.let { return it }
        val text = run(30, tool, "-v", "error", "-of", "json", "-show_streams", "-show_format", "-show_chapters", f.path) ?: error("This file is damaged or isn't a video")
        val o = json.parseToJsonElement(text).jsonObject
        val streams = o.arr("streams").map { it.jsonObject }
        fun of(type: String) = streams.filter { it.str("codec_type") == type }
        fun name(s: JsonObject, n: Int): String {
            val tags = s.obj("tags")
            val lang = tags?.str("language")?.takeIf { it != "und" }?.let { java.util.Locale.forLanguageTag(it).displayLanguage }
            return listOfNotNull(tags?.str("title"), lang).distinct().joinToString(" · ").ifEmpty { "Track $n" }
        }
        val v = of("video").firstOrNull { it.obj("disposition")?.str("attached_pic") != "1" } ?: error("This file has no picture")
        val audio = of("audio")
        val codec = v.str("codec_name").orEmpty()
        val deep = v.str("pix_fmt").orEmpty().let { "10" in it || "12" in it }
        val direct = (codec == "h264" && v.str("pix_fmt") in setOf("yuv420p", "yuvj420p") || codec in setOf("vp8", "vp9", "av1")) &&
            f.extension.lowercase() in setOf("mkv", "mp4", "m4v", "webm", "mov") &&
            (audio.isEmpty() || audio.first().str("codec_name") in setOf("aac", "mp3", "opus", "vorbis", "flac"))
        val unreadable = setOf("dvd_subtitle", "dvb_subtitle", "xsub")
        val p = Probe(
            o.obj("format")?.str("duration")?.toDoubleOrNull() ?: 0.0, direct,
            "${v.str("height")}p ${codec.uppercase()}${if (deep) " 10-bit" else ""}", v.str("height")?.toIntOrNull() ?: 1080,
            audio.mapIndexed { i, s -> name(s, i + 1) },
            subtitleTracks(of("subtitle"), ::name).filter { of("subtitle")[it.index].str("codec_name") !in unreadable },
            o.arr("chapters").map { it.jsonObject }.mapNotNull { c ->
                val title = c.obj("tags")?.str("title").orEmpty()
                val type = when { Regex("(?i)^(op|opening|intro)\\b").containsMatchIn(title) -> "Opening"; Regex("(?i)^(ed|ending|credits|outro)\\b").containsMatchIn(title) -> "Ending"; else -> return@mapNotNull null }
                jsonOf("start" to c.str("start_time")?.toDoubleOrNull(), "end" to c.str("end_time")?.toDoubleOrNull(), "name" to title, "type" to type)
            },
        )
        probes[key] = p
        return p
    }

    /** Discs often hold several tracks with one name. The one with far fewer lines only covers signs and songs. */
    private fun subtitleTracks(streams: List<JsonObject>, name: (JsonObject, Int) -> String): List<Sub> {
        fun lines(s: JsonObject) = s.obj("tags")?.entries?.firstOrNull { it.key.startsWith("NUMBER_OF_FRAMES") }?.let { (it.value as? kotlinx.serialization.json.JsonPrimitive)?.content?.toIntOrNull() } ?: 0
        val names = streams.mapIndexed { i, s -> name(s, i + 1) }
        val used = HashMap<String, Int>()
        return streams.mapIndexed { i, s ->
            val most = streams.indices.filter { names[it] == names[i] }.maxOf { lines(streams[it]) }
            val base = if (lines(s) in 1 until most / 4) "${names[i]} · Signs and songs" else names[i]
            val n = used.merge(base, 1, Int::plus)!!
            Sub(i, if (n > 1) "$base $n" else base, s.str("codec_name") == "hdmv_pgs_subtitle")
        }
    }

    /** 20 seconds of picture subtitles from `?at=`: about what the converter has just read, so the drive isn't asked twice. */
    fun pictures(ex: HttpExchange, f: File, index: Int) {
        val at = ex.requestURI.query.orEmpty().substringAfter("at=", "0").substringBefore('&').toIntOrNull()?.coerceIn(0, 360_000) ?: 0
        // Starts a little early to catch lines already on screen.
        val out = bytes(60, ffmpeg!!, "-v", "error", "-nostdin", "-ss", "${maxOf(0, at - 8)}", "-to", "${at + 20}", "-copyts", "-i", f.path, "-map", "0:s:$index", "-c", "copy", "-f", "sup", "pipe:1")
            ?: return Server.text(ex, 500, "These subtitles can't be read")
        ex.responseHeaders.set("Cache-Control", "private, max-age=3600")
        Server.bytes(ex, 200, "application/octet-stream", out)
    }

    fun frame(f: File, out: File) {
        val tool = ffmpeg ?: return
        val at = (runCatching { probe(f)?.duration }.getOrNull() ?: 0.0) * 0.3
        out.parentFile.mkdirs()
        val tmp = File(out.path + ".tmp.jpg")
        run(30, tool, "-v", "error", "-nostdin", "-y", "-ss", at.toString(), "-i", f.path, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", tmp.path)
        if (tmp.length() > 0) tmp.renameTo(out) else tmp.delete()
    }

    // ---- subtitles inside a file ----

    private val temp by lazy {
        // Left over from a run that didn't end cleanly.
        File(Env.dataDir, "converted").also { it.deleteRecursively(); it.mkdirs() }
    }
    private val locks = ConcurrentHashMap<String, Any>()

    fun subtitle(ex: HttpExchange, f: File, index: Int) {
        val dir = File(temp, "subs-" + (f.path + f.lastModified()).hashCode().toUInt())
        synchronized(locks.computeIfAbsent(dir.path) { Any() }) {
            if (!File(dir, "done").exists()) {
                dir.mkdirs()
                val tracks = probe(f)?.subtitles.orEmpty().filter { !it.picture }
                val args = tracks.flatMap { listOf("-map", "0:s:${it.index}", "-c:s", "ass", File(dir, "${it.index}.ass").path) }
                run(180, ffmpeg!!, "-v", "error", "-nostdin", "-y", "-i", f.path, *args.toTypedArray())
                File(dir, "done").createNewFile()
            }
        }
        val out = File(dir, "$index.ass")
        if (!out.isFile) return Server.text(ex, 404, "These subtitles can't be read")
        Local.subtitleFile(ex, out)
    }

    /** Reads quickly at first, then only somewhat faster than playback, so one conversion doesn't keep a hard drive to itself. */
    private val pace: List<String> by lazy {
        if (run(15, ffmpeg!!, "-hide_banner", "-h", "full")?.contains("readrate_initial_burst") == true) listOf("-readrate", "6", "-readrate_initial_burst", "24") else emptyList()
    }

    // ---- conversion, a few seconds at a time and only near where someone is watching ----

    private val encoder: List<String> by lazy {
        val hardware = listOf(
            listOf("-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "23", "-forced-idr", "1"),
            listOf("-c:v", "h264_qsv", "-global_quality", "23", "-forced_idr", "1"),
            listOf("-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "22", "-qp_p", "24"),
        )
        hardware.firstOrNull { run(10, ffmpeg!!, "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=s=640x360:d=0.2", "-pix_fmt", "yuv420p", *it.toTypedArray(), "-f", "null", "-") != null }
            ?: listOf("-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-sc_threshold", "0")
    }

    private class Stream(val file: File, val dir: File, val count: Int, val codec: List<String>) {
        private var process: Process? = null
        private var from = 0
        @Volatile var asked = 0
        @Volatile var used = System.currentTimeMillis()

        /** The first piece the running conversion hasn't reached yet. */
        private var reached = 0
        @Synchronized private fun made(): Int { while (File(dir, "$reached.ts").exists()) reached++; return reached }

        @Synchronized private fun ensure(n: Int) {
            if (File(dir, "$n.ts").exists()) return
            val busy = process?.isAlive == true
            if (busy && n >= from && n <= made() + 4) return
            stop()
            dir.mkdirs()
            from = n; reached = n
            val at = (n * STEP).toString()
            process = ProcessBuilder(
                listOf(ffmpeg!!, "-v", "error", "-nostdin", "-y") + pace + listOf("-ss", at, "-i", file.path) + codec +
                    listOf(
                        "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-output_ts_offset", at, "-muxdelay", "0", "-muxpreload", "0", "-max_muxing_queue_size", "2048",
                        "-f", "hls", "-hls_time", "$STEP", "-hls_list_size", "0", "-hls_flags", "temp_file", "-start_number", "$n",
                        "-hls_segment_filename", File(dir, "%d.ts").path, File(dir, "list.m3u8").path,
                    ),
            ).redirectErrorStream(true).redirectOutput(File(dir, "log.txt")).start().also { it.outputStream.close() }
        }

        fun segment(n: Int): File? {
            used = System.currentTimeMillis(); asked = n
            val f = File(dir, "$n.ts")
            val begun = System.currentTimeMillis()
            val end = begun + 45_000
            var tries = 0
            while (!f.exists()) {
                if (process?.isAlive != true && !f.exists() && tries++ > 1) return null
                ensure(n)
                while (!f.exists() && process?.isAlive == true && System.currentTimeMillis() < end) {
                    Thread.sleep(40)
                    // Someone skipped elsewhere: only the newest request may move the converter, or the two would keep restarting it.
                    if (asked == n) ensure(n) else if (System.currentTimeMillis() - begun > 8_000) return null
                }
                if (!f.exists() && asked != n) return null
                if (System.currentTimeMillis() > end) return null
            }
            return f
        }

        @Synchronized fun stop() { process?.let { p -> p.descendants().forEach { it.destroyForcibly() }; p.destroyForcibly(); p.waitFor(5, TimeUnit.SECONDS) }; process = null }

        /** Stops working once far enough ahead or nobody is watching; true when it can be thrown away. */
        fun rest(): Boolean {
            val idle = System.currentTimeMillis() - used
            if (process?.isAlive == true && (made() - asked > 20 || idle > 90_000)) stop()
            return idle > 20 * 60_000L
        }
    }

    private val streams = ConcurrentHashMap<String, Stream>()
    init {
        Runtime.getRuntime().addShutdownHook(Thread { streams.values.forEach { it.stop() } })
        thread(isDaemon = true, name = "converter-watch") {
            while (true) {
                Thread.sleep(2000)
                streams.entries.toList().forEach { (k, s) -> if (s.rest()) { streams.remove(k); s.stop(); s.dir.deleteRecursively() } }
            }
        }
    }

    private fun track(f: File, name: String, duration: Double, codec: () -> List<String>): String {
        val key = "${f.path}|${f.lastModified()}|$name"
        val count = maxOf(1, ceil(duration / STEP).toInt())
        fun stream() = streams.computeIfAbsent(key) { Stream(f, File(temp, key.hashCode().toUInt().toString() + "-" + name), count, codec()) }
        return Media.local("track|$key", "m3u8") { ex, part ->
            if (part == null) {
                val self = ex.requestURI.path.substringBeforeLast('.')
                val lines = (0 until count).flatMap { n -> listOf("#EXTINF:${if (n == count - 1) "%.3f".format(java.util.Locale.ROOT, duration - n * STEP) else "$STEP.000"},", "$self-$n.ts") }
                val text = listOf("#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-TARGETDURATION:$STEP", "#EXT-X-PLAYLIST-TYPE:VOD", "#EXT-X-MEDIA-SEQUENCE:0") + lines + "#EXT-X-ENDLIST"
                Server.bytes(ex, 200, "application/vnd.apple.mpegurl", text.joinToString("\n").toByteArray())
            } else if (part !in 0 until count) {
                Server.text(ex, 404, "Past the end")
            } else {
                val made = stream().segment(part)
                if (made == null) Server.text(ex, 502, "Converting failed") else Server.bytes(ex, 200, "video/mp2t", made.readBytes())
            }
        }
    }

    fun playlist(f: File, p: Probe): String {
        checkNotNull(ffmpeg) { "Converting needs ffmpeg" }
        val video = track(f, "v", p.duration) {
            listOf("-map", "0:v:0", "-an", "-vf", "scale=-2:'min(1080,ih)'", "-pix_fmt", "yuv420p") + encoder + listOf("-bf", "0", "-force_key_frames", "expr:gte(t,n_forced*$STEP)")
        }
        val audio = p.audio.mapIndexed { i, label ->
            val url = track(f, "a$i", p.duration) { listOf("-map", "0:a:$i", "-vn", "-c:a", "aac", "-ac", "2", "-b:a", "192k") }
            val on = if (i == 0) "YES" else "NO"
            "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",NAME=\"${label.replace(Regex("[\"\\r\\n]"), "")}\",DEFAULT=$on,AUTOSELECT=$on,URI=\"$url\""
        }
        val text = listOf("#EXTM3U") + audio + "#EXT-X-STREAM-INF:BANDWIDTH=6000000${if (audio.isEmpty()) "" else ",AUDIO=\"a\""}" + video
        return Media.local("master|${f.path}|${f.lastModified()}", "m3u8") { ex, _ -> Server.bytes(ex, 200, "application/vnd.apple.mpegurl", text.joinToString("\n", postfix = "\n").toByteArray()) }
    }
}
