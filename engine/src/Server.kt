package kumo.host

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Serves the interface and the API on loopback. Everything but /media needs the app's cookie. */
object Server {
    private const val COOKIE = "kumo"
    private val PUBLIC = setOf("/manifest.webmanifest", "/icons/192.png", "/icons/512.png", "/icons/mask.png", "/icons/apple.png", "/kumo.apk")
    private val suwayomi = OkHttpClient.Builder().readTimeout(3, TimeUnit.MINUTES).build()
    private val suwayomiAuth by lazy { "Basic " + Base64.getEncoder().encodeToString("kumo:${Env.suwayomiPassword}".toByteArray()) }

    fun start(port: Int): Int {
        return listen(InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), remote = false).address.port
    }

    fun listen(address: InetSocketAddress, remote: Boolean): HttpServer {
        val server = HttpServer.create(address, 0)
        // Extensions run on these threads, and their regexes recurse far deeper on the JVM than on Android.
        server.executor = Executors.newCachedThreadPool { Thread(null, it, "http", 64L shl 20).apply { isDaemon = true } }
        server.createContext("/") { ex -> handle(ex, remote) }
        server.start()
        return server
    }

    private fun handle(ex: HttpExchange, remote: Boolean) {
        try {
            route(ex, remote)
        } catch (e: Throwable) {
            val gone = e is java.io.IOException && ex.responseCode != -1
            if (!gone) {
                if (e !is IllegalArgumentException) e.printStackTrace()
                val msg = if (e is TimeoutCancellationException) "The source took too long to answer." else describe(e)
                runCatching { json(ex, if (e is IllegalArgumentException) 400 else 502, jsonOf("error" to msg)) }
            }
        } finally {
            ex.close()
        }
    }

    private fun route(ex: HttpExchange, remote: Boolean) {
        val path = ex.requestURI.path
        if (path.startsWith("/media/")) return Media.serve(ex, path.removePrefix("/media/"))
        val query = query(ex)
        if (remote) {
            // The Android app itself, and what browsers ask for when Kumo is added to a home screen. None of it is private.
            if (path in PUBLIC) return static(ex, path)
            if (path == "/signin" || !Share.allowed(ex)) return Share.signIn(ex)
        } else if (path == "/login") {
            if (!same(query["token"])) return text(ex, 403, "Forbidden")
            ex.responseHeaders.set("Set-Cookie", "$COOKIE=${Env.token}; Path=/; HttpOnly; SameSite=Strict")
            ex.responseHeaders.set("Location", "/")
            return ex.sendResponseHeaders(302, -1)
        }
        val cookie = if (remote) null else ex.requestHeaders["Cookie"].orEmpty().flatMap { it.split(";") }.map { it.trim() }
            .firstOrNull { it.startsWith("$COOKIE=") }?.substringAfter('=')
        if (!remote && !same(cookie)) return text(ex, 403, "Forbidden")
        when {
            path.startsWith("/suwayomi/") -> proxy(ex, remote)
            path == "/thumb" && remote && query.getValue("source") != Local.ID && !Share.outside(query.getValue("url")) -> text(ex, 403, "Forbidden")
            path == "/thumb" -> Media.image(ex, query.getValue("source"), query.getValue("url"))
            path.startsWith("/api/") -> {
                val body = if (ex.requestMethod == "POST") {
                    val text = ex.requestBody.readBytes().decodeToString()
                    if (text.isBlank()) JsonObject(emptyMap()) else json.parseToJsonElement(text).jsonObject
                } else {
                    JsonObject(emptyMap())
                }
                val name = ex.requestMethod + " " + path.removePrefix("/api")
                if (remote && !Share.route(name)) return json(ex, 403, jsonOf("error" to "That can only be done on the computer running Kumo."))
                val limit = if (path.endsWith("/refresh")) 15L else 2L
                json(ex, 200, runBlocking { withTimeout(TimeUnit.MINUTES.toMillis(limit)) { api(name, query, body, remote) } })
            }
            else -> static(ex, path)
        }
    }

    private suspend fun api(route: String, q: Map<String, String>, b: JsonObject, remote: Boolean): JsonElement {
        val ok = jsonOf("ok" to true)
        if (route == "GET /health") return jsonOf("ready" to Env.ready, "error" to Env.failure, "remote" to remote)
        check(Env.ready) { "Kumo is still starting" }
        return when (route) {
            "GET /settings" -> Settings.all(remote)
            "POST /settings" -> ok.also {
                require(!remote || b.need("key") == "ui") { "That can only be changed on the computer running Kumo." }
                Settings.set(if (remote) "ui-devices" else b.need("key"), b["value"] as JsonPrimitive)
            }

            "GET /local" -> Local.status(remote)
            "POST /local/add" -> Local.addFolder(b.need("path")).let { Local.status(false) }
            "POST /local/remove" -> Local.removeFolder(b.need("path")).let { Local.status(false) }
            "POST /local/refresh" -> Local.scan(wait = true).let { Local.status(false) }
            "POST /local/lookup" -> ok.also { Local.setLookup(b.flag("on")) }
            "GET /share" -> Share.status()
            "POST /share" -> Share.set(b.flag("on")).let { Share.status() }
            "POST /share/reset" -> Share.reset().let { Share.status() }

            "GET /meta/discover" -> Anilist.discover(q["kind"].orEmpty(), q["list"].orEmpty(), q["genre"])
            "GET /meta/search" -> Anilist.find(q)
            "GET /meta/schedule" -> Anilist.schedule(q.getValue("from").toLong())
            "GET /meta/episodes" -> Anilist.episodePictures(q.getValue("id").toInt())
            "GET /library/away" -> PutAway.all()
            "POST /library/away" -> ok.also { PutAway.add(b.arr("keys").map { (it as JsonPrimitive).content }, b.flag("reset")) }
            "GET /library/status" -> LibraryStatus.all()
            "POST /library/status" -> ok.also { LibraryStatus.set(b.arr("keys").map { (it as JsonPrimitive).content }, b.str("status")) }
            "GET /meta/media" -> Anilist.media(q.getValue("id").toInt())
            "POST /meta/match" -> Anilist.match(b.arr("items"), b.flag("wait"))
            "GET /meta/status" -> Anilist.status()
            "POST /meta/clear" -> Anilist.clear().let { Anilist.status() }

            "GET /anime/extensions" -> AnimeExtensions.listing()
            "POST /anime/repos/add" -> jsonOf("name" to AnimeExtensions.addRepo(b.need("url")).name)
            "POST /anime/repos/remove" -> ok.also { AnimeExtensions.removeRepo(b.need("url")) }
            "POST /anime/extensions/refresh" -> jsonOf("errors" to AnimeExtensions.refresh())
            "POST /anime/extensions/install" -> ok.also { AnimeExtensions.install(b.need("pkg")) }
            "POST /anime/extensions/uninstall" -> ok.also { AnimeExtensions.uninstall(b.need("pkg")) }

            "GET /anime/sources" -> AnimeExtensions.sourceList()
            "POST /anime/browse" -> AnimeApi.browse(b.need("source"), b.need("kind"), b.str("page")?.toInt() ?: 1, b.str("query").orEmpty(), b["filters"] as? kotlinx.serialization.json.JsonArray)
            "GET /anime/filters" -> AnimeApi.filters(q.getValue("source"))
            "GET /anime/prefs" -> AnimeApi.prefs(q.getValue("source"))
            "POST /anime/prefs" -> ok.also { AnimeApi.setPref(b.need("source"), b.need("position").toInt(), b.getValue("value")) }

            "POST /anime/open" -> AnimeLibrary.open(b.need("source"), b.obj("anime")!!, b.flag("refresh"))
            "POST /anime/videos" -> AnimeApi.videos(b.need("source"), b.obj("episode")!!)
            "POST /anime/hoster" -> AnimeApi.hoster(b.need("id"))
            "POST /anime/resolve" -> AnimeApi.resolve(b.need("id"))

            "GET /anime/library" -> AnimeLibrary.list()
            "POST /anime/library" -> ok.also { AnimeLibrary.setInLibrary(b.need("source"), b.obj("entry")!!, b.flag("inLibrary")) }
            "POST /anime/library/refresh" -> AnimeLibrary.refreshAll()
            "POST /anime/progress" -> ok.also { AnimeLibrary.progress(b.need("source"), b.obj("entry")!!, b.arr("episodes")) }
            "POST /anime/progress/reset" -> ok.also { AnimeLibrary.reset(b.need("source"), b.need("url")) }
            "GET /anime/history" -> AnimeLibrary.history()
            "POST /anime/history/clear" -> ok.also { AnimeLibrary.clearHistory() }
            else -> throw IllegalArgumentException("Unknown request: $route")
        }
    }

    private fun proxy(ex: HttpExchange, remote: Boolean) {
        val target = ex.requestURI.toString().removePrefix("/suwayomi")
        val sent = if (ex.requestMethod in setOf("POST", "PUT", "PATCH")) ex.requestBody.readBytes() else null
        if (remote) {
            val place = ex.requestURI.path.removePrefix("/suwayomi")
            val fine = if (sent != null) ex.requestMethod == "POST" && place == "/api/graphql" && Share.graphql(sent.decodeToString(), ::askSuwayomi) else ex.requestMethod == "GET" && Share.picture(place)
            if (!fine) return json(ex, 403, jsonOf("error" to "That can only be done on the computer running Kumo."))
        }
        val body = sent?.toRequestBody()
        val req = Request.Builder().url("http://127.0.0.1:${Env.suwayomiPort}$target").method(ex.requestMethod, body).header("Authorization", suwayomiAuth)
        listOf("Content-Type", "Accept", "If-None-Match", "If-Modified-Since").forEach { h -> ex.requestHeaders.getFirst(h)?.let { req.header(h, it) } }
        suwayomi.newCall(req.build()).execute().use { r ->
            listOf("Content-Type", "Cache-Control", "ETag", "Last-Modified").forEach { h -> r.header(h)?.let { ex.responseHeaders.set(h, it) } }
            val data = r.body.bytes()
            ex.sendResponseHeaders(r.code, if (data.isEmpty()) -1 else data.size.toLong())
            if (data.isNotEmpty()) ex.responseBody.use { it.write(data) }
        }
    }

    private fun askSuwayomi(body: String): String = suwayomi.newCall(
        Request.Builder().url("http://127.0.0.1:${Env.suwayomiPort}/api/graphql").header("Authorization", suwayomiAuth).header("Content-Type", "application/json").post(body.toByteArray().toRequestBody()).build(),
    ).execute().use { it.body.string() }

    private val types = mapOf("html" to "text/html; charset=utf-8", "js" to "text/javascript", "css" to "text/css", "svg" to "image/svg+xml", "png" to "image/png", "woff2" to "font/woff2", "json" to "application/json", "apk" to "application/vnd.android.package-archive", "webmanifest" to "application/manifest+json")

    private fun static(ex: HttpExchange, path: String) {
        val wanted = File(Env.uiDir, path.trimStart('/')).canonicalFile
        val inside = wanted.toPath().startsWith(Env.uiDir.canonicalFile.toPath())
        val file = if (inside && wanted.isFile) wanted else File(Env.uiDir, "index.html")
        ex.responseHeaders.set("Cache-Control", if ("/assets/" in path) "max-age=31536000, immutable" else "no-cache")
        ex.responseHeaders.set(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; " +
                "media-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        )
        bytes(ex, 200, types[file.extension] ?: "application/octet-stream", file.readBytes())
    }

    private fun same(given: String?) = given != null && MessageDigest.isEqual(given.toByteArray(), Env.token.toByteArray())

    private fun query(ex: HttpExchange): Map<String, String> = ex.requestURI.rawQuery.orEmpty().split("&").filter { "=" in it }
        .associate { URLDecoder.decode(it.substringBefore('='), Charsets.UTF_8) to URLDecoder.decode(it.substringAfter('='), Charsets.UTF_8) }

    fun json(ex: HttpExchange, code: Int, body: JsonElement) = bytes(ex, code, "application/json; charset=utf-8", body.toString().toByteArray())
    fun text(ex: HttpExchange, code: Int, body: String) = bytes(ex, code, "text/plain; charset=utf-8", body.toByteArray())
    fun bytes(ex: HttpExchange, code: Int, type: String, body: ByteArray) {
        ex.responseHeaders.set("Content-Type", type)
        ex.responseHeaders.set("X-Content-Type-Options", "nosniff")
        val head = ex.requestMethod == "HEAD"
        ex.sendResponseHeaders(code, if (head || body.isEmpty()) -1 else body.size.toLong())
        if (!head && body.isNotEmpty()) ex.responseBody.use { it.write(body) }
    }
}
