package kumo.host

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.io.File
import java.net.ServerSocket
import java.security.SecureRandom
import kotlin.concurrent.thread
import kotlin.system.exitProcess

/** Everything the rest of the host needs to know about this run. */
object Env {
    lateinit var dataDir: File
    lateinit var uiDir: File
    lateinit var token: String
    val suwayomiPort = freePort()
    val suwayomiPassword = randomToken()

    @Volatile var ready = false
    @Volatile var failure: String? = null
}

fun randomToken(): String = ByteArray(24).also { SecureRandom().nextBytes(it) }.hex()

private fun freePort() = ServerSocket(0).use { it.localPort }

fun main(args: Array<String>) {
    val opts = args.toList().chunked(2).associate { it[0].removePrefix("--") to it[1] }
    Env.dataDir = File(opts.getValue("data")).absoluteFile.also { it.mkdirs() }
    Env.uiDir = File(opts.getValue("ui")).absoluteFile
    // Passed by environment, not argv, so other processes can't read it from the command line.
    Env.token = System.getenv("KUMO_TOKEN") ?: error("KUMO_TOKEN is not set")

    // The desktop app holds our stdin open; when it goes away, so do we.
    if (opts["watch-stdin"] == "true") {
        thread(isDaemon = true, name = "parent-watch") {
            while (System.`in`.read() != -1) Unit
            exitProcess(0)
        }
    }

    Settings.load()
    val port = Server.start(opts["port"]?.toInt() ?: 0)
    println("KUMO_LISTENING $port")

    val prefix = "suwayomi.tachidesk.config.server"
    mapOf(
        "rootDir" to File(Env.dataDir, "manga").path,
        "ip" to "127.0.0.1",
        "port" to Env.suwayomiPort,
        "authMode" to "BASIC_AUTH",
        "authUsername" to "kumo",
        "authPassword" to Env.suwayomiPassword,
        "webUIEnabled" to false,
        "initialOpenInBrowserEnabled" to false,
        "systemTrayEnabled" to false,
        // Off unless the user asks for it: turning it on downloads ~270 MB of Chromium.
        "kcefEnabled" to Settings.bool("webview"),
    ).forEach { (k, v) -> System.setProperty("$prefix.$k", v.toString()) }

    try {
        suwayomi.tachidesk.main()
        AnimeExtensions.init()
        Anilist.tidy()
        Local.scan()
        Share.init()
        Env.ready = true
        println("KUMO_READY")
    } catch (e: Throwable) {
        e.printStackTrace()
        Env.failure = e.message ?: e.javaClass.simpleName
    }
}

object Settings {
    private lateinit var store: JsonStore
    fun load() { store = JsonStore(File(Env.dataDir, "settings.json")) }
    fun bool(key: String) = (store.value[key] as? JsonPrimitive)?.content == "true"
    /** Other devices keep their own display choices, so a phone doesn't change the computer's volume. */
    fun all(remote: Boolean) = if (remote) jsonOf("ui" to store.value.str("ui-devices")) else store.value
    fun set(key: String, value: JsonPrimitive) = store.update { buildJsonObject { it.forEach { (k, v) -> put(k, v) }; put(key, value) } }
}
