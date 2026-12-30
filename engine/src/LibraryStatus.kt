package kumo.host

import kotlinx.serialization.json.JsonObject
import java.io.File

/** Where the user says a title in their library stands. Titles not listed here are worked out from progress. */
object LibraryStatus {
    private val store by lazy { JsonStore(File(Env.dataDir, "library-status.json")) }
    private val KNOWN = setOf("now", "again", "plan", "hold", "done", "drop")

    fun all(): JsonObject = store.value

    /** No status goes back to working it out from progress. */
    fun set(keys: List<String>, status: String?) {
        require(status == null || status in KNOWN) { "Unknown status" }
        require(keys.size <= 2000 && keys.all { it.length < 4000 }) { "Too many titles" }
        val entry = status?.let { jsonOf("s" to it, "at" to System.currentTimeMillis()) }
        store.update { all -> all.with(*keys.map { it to entry }.toTypedArray()) }
    }
}
