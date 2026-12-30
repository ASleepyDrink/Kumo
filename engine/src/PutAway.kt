package kumo.host

import kotlinx.serialization.json.JsonObject
import java.io.File

/** Titles taken out of Continue watching, by card key. They come back once there is something newer than `at`. */
object PutAway {
    private val store by lazy { JsonStore(File(Env.dataDir, "put-away.json")) }

    fun all(): JsonObject = store.value

    /** `reset` also takes the title out of history, for progress that was cleared. */
    fun add(keys: List<String>, reset: Boolean) {
        require(keys.size <= 2000 && keys.all { it.length < 4000 }) { "Too many titles" }
        val entry = jsonOf("at" to System.currentTimeMillis(), "reset" to reset)
        store.update { all -> all.with(*keys.map { it to entry }.toTypedArray()) }
    }
}
