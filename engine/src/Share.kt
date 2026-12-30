package kumo.host

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap

/** Lets other devices at home use Kumo. Off until the user turns it on, and always behind a password. */
object Share {
    private const val COOKIE = "kumo_device"
    private val PORT = System.getenv("KUMO_SHARE_PORT")?.toIntOrNull() ?: 43110
    private val store by lazy { JsonStore(File(Env.dataDir, "sharing.json")) }
    private var server: HttpServer? = null
    private class Tries(var count: Int, var since: Long)
    private val tries = ConcurrentHashMap<String, Tries>()

    private fun sha(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).hex()
    private fun equal(a: String, b: String) = MessageDigest.isEqual(a.toByteArray(), b.toByteArray())
    private fun newPassword(): String {
        val letters = "abcdefghjkmnpqrstuvwxyz23456789"
        val r = SecureRandom()
        return (1..3).joinToString("-") { (1..4).map { letters[r.nextInt(letters.length)] }.joinToString("") }
    }

    fun init() { if (store.value.flag("on")) runCatching { open() }.onFailure { it.printStackTrace() } }

    @Synchronized fun set(on: Boolean) {
        if (on) {
            if (store.value.str("password") == null) store.update { it.with("password" to toJson(newPassword())) }
            open()
        } else {
            server?.stop(0); server = null
        }
        store.update { it.with("on" to toJson(on)) }
    }

    /** A new password also signs every device out. */
    fun reset() = store.update { it.with("password" to toJson(newPassword()), "devices" to JsonArray(emptyList())) }

    private fun open() {
        if (server != null) return
        // Tests narrow this to one address; people get the whole home network.
        val address = InetSocketAddress(InetAddress.getByName(System.getenv("KUMO_SHARE_BIND") ?: "0.0.0.0"), PORT)
        server = try { Server.listen(address, remote = true) } catch (e: java.net.BindException) { throw IllegalStateException("Port $PORT is already used by another program") }
    }

    /** The address other devices reach this computer at. Connecting a datagram socket sends nothing. */
    private fun host(): String = runCatching {
        DatagramSocket().use { it.connect(InetSocketAddress("192.0.2.1", 9)); it.localAddress.hostAddress }
    }.getOrNull()?.takeIf { it != "0.0.0.0" } ?: InetAddress.getLocalHost().hostAddress

    fun status() = jsonOf(
        "on" to (server != null), "url" to "http://${host()}:$PORT", "password" to store.value.str("password"),
        "devices" to store.value.arr("devices").map { it.jsonObject }.map { jsonOf("name" to it.str("name"), "since" to it["since"]) },
    )

    fun allowed(ex: HttpExchange): Boolean {
        val given = ex.requestHeaders["Cookie"].orEmpty().flatMap { it.split(";") }.map { it.trim() }.firstOrNull { it.startsWith("$COOKIE=") }?.substringAfter('=') ?: return false
        val hash = sha(given)
        return store.value.arr("devices").any { equal(it.jsonObject.need("hash"), hash) }
    }

    fun signIn(ex: HttpExchange) {
        if (ex.requestMethod != "POST") return page(ex, 200, null)
        val who = ex.remoteAddress.address.hostAddress
        val t = tries.computeIfAbsent(who) { Tries(0, System.currentTimeMillis()) }
        val wait = synchronized(t) {
            if (System.currentTimeMillis() - t.since > 5 * 60_000) { t.count = 0; t.since = System.currentTimeMillis() }
            ++t.count > 8
        }
        if (wait) return page(ex, 429, "Too many tries. Wait five minutes.")
        val form = ex.requestBody.readNBytes(2000).decodeToString()
        val given = form.split("&").firstOrNull { it.startsWith("password=") }?.substringAfter('=')?.let { URLDecoder.decode(it, Charsets.UTF_8) }.orEmpty()
        val real = store.value.str("password")
        if (real == null || !equal(sha(given.trim().lowercase()), sha(real))) return page(ex, 403, "That password isn't right.")
        tries.remove(who)
        val token = randomToken()
        val agent = ex.requestHeaders.getFirst("User-Agent").orEmpty()
        val name = listOf("iPhone", "iPad", "Android", "Macintosh" to "Mac", "Windows", "Linux").firstNotNullOfOrNull { n -> if (n is Pair<*, *>) (n.second as String).takeIf { (n.first as String) in agent } else (n as String).takeIf { it in agent } } ?: "Device"
        store.update { s -> s.with("devices" to JsonArray(s.arr("devices").takeLast(29) + jsonOf("hash" to sha(token), "name" to name, "since" to System.currentTimeMillis()))) }
        ex.responseHeaders.set("Set-Cookie", "$COOKIE=$token; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000")
        ex.responseHeaders.set("Location", "/")
        ex.sendResponseHeaders(303, -1)
    }

    private fun page(ex: HttpExchange, code: Int, problem: String?) {
        ex.responseHeaders.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; manifest-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'")
        ex.responseHeaders.set("Cache-Control", "no-store")
        Server.bytes(
            ex, code, "text/html; charset=utf-8",
            // On Android the app is the better way in, unless this is the app already.
            """<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="theme-color" content="#11141b"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icons/apple.png"><title>Kumo</title>
<style>:root{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#11141b;color:#fff;font:16px/1.5 system-ui}form{width:min(320px,86vw);display:grid;gap:14px}input,button{font:inherit;height:50px;border-radius:99px;border:1px solid #394053;padding:0 20px;box-sizing:border-box;width:100%}input{background:#212632;color:#fff}button{background:#ff8f70;color:#2a1109;border:0;font-weight:600}p{margin:0;color:#aab1c2}.bad{color:#ff9c9c}a{color:#ffb39d;text-align:center;padding:8px}</style>
<form method="post" action="/signin"><svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><path fill="#78c6f0" d="M15 47a11 11 0 0 1-1.500-21.900A16 16 0 0 1 43.800 21 13.200 13.200 0 0 1 45 47z" transform="translate(12 -5) scale(.86)"/><path fill="#ff8f70" stroke="#11141b" stroke-width="7" paint-order="stroke" d="M15 47a11 11 0 0 1-1.500-21.900A16 16 0 0 1 43.800 21 13.200 13.200 0 0 1 45 47z" transform="translate(-1 9)"/><path fill="#11141b" d="M22.500 34.800v12.500a1.500 1.500 0 0 0 2.300 1.300l9.900-6.300a1.500 1.500 0 0 0 0-2.500l-9.900-6.300a1.500 1.500 0 0 0-2.300 1.300z"/></svg><p>Enter the password shown in Kumo’s settings on the computer that runs it.</p>${if (problem != null) "<p class=\"bad\" role=\"alert\">$problem</p>" else ""}
<input name="password" type="password" aria-label="Password" autocomplete="current-password" autocapitalize="none" autofocus required><button>Sign in</button>${if (ex.requestHeaders.getFirst("User-Agent").orEmpty().let { "Android" in it && "KumoAndroid" !in it }) "<a href=\"/kumo.apk\" download=\"Kumo.apk\">Get the Android app</a>" else ""}</form></html>""".toByteArray(),
        )
    }

    // ---- what a signed-in device may do: watch, read and keep a library, but not manage the computer ----

    private val ROUTES = setOf(
        "GET /health", "GET /settings", "POST /settings", "GET /meta/discover", "GET /meta/search", "GET /meta/schedule", "GET /meta/media", "GET /meta/episodes", "GET /library/status", "POST /library/status", "GET /library/away", "POST /library/away", "POST /meta/match", "GET /local", "GET /anime/sources", "POST /anime/browse", "GET /anime/filters",
        "POST /anime/open", "POST /anime/videos", "POST /anime/hoster", "POST /anime/resolve", "GET /anime/library", "POST /anime/library",
        "POST /anime/library/refresh", "POST /anime/progress", "POST /anime/progress/reset", "GET /anime/history",
    )
    fun route(name: String) = name in ROUTES

    private val MUTATIONS = setOf("fetchSourceManga", "fetchMangaAndChapters", "updateManga", "updateChapters", "fetchChapterPages", "updateLibrary")
    private val PRIVATE = setOf("settings", "preferences", "__schema", "__type")
    @Volatile private var everyMutation: Set<String>? = null

    /** Every mutation Suwayomi has is known by name, so any that isn't on the list above is refused wherever it appears. */
    fun graphql(body: String, ask: (String) -> String): Boolean {
        val known = everyMutation ?: json.parseToJsonElement(ask("""{"query":"{ __schema { mutationType { fields { name } } } }"}""")).jsonObject
            .obj("data")!!.obj("__schema")!!.obj("mutationType")!!.arr("fields").map { it.jsonObject.need("name") }.toSet().also { check(it.containsAll(MUTATIONS)); everyMutation = it }
        val query = (runCatching { json.parseToJsonElement(body) }.getOrNull() as? JsonObject)?.get("query") as? JsonPrimitive ?: return false
        val words = Regex("\\w+").findAll(query.content).map { it.value }.toSet()
        return words.none { it in PRIVATE || (it in known && it !in MUTATIONS) }
    }

    private val PICTURES = Regex("/api/v1/(manga/\\d+/thumbnail|manga/\\d+/chapter/\\d+/page/\\d+|extension/icon/[^/]+)")
    fun picture(path: String) = PICTURES.matches(path)
    /** A device shouldn't be able to use this computer to look at other machines at home. */
    fun outside(url: String) = runCatching { InetAddress.getAllByName(java.net.URI(url).host).none { it.isLoopbackAddress || it.isSiteLocalAddress || it.isLinkLocalAddress || it.isAnyLocalAddress } }.getOrDefault(false)
}
