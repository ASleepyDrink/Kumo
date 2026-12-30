package kumo.host

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

val json = Json { ignoreUnknownKeys = true; explicitNulls = false; isLenient = true }

/** A JSON object on disk, replaced atomically so a crash can't leave half a file. */
class JsonStore(private val file: File) {
    @Volatile
    var value: JsonObject = try {
        if (file.exists()) json.parseToJsonElement(file.readText()).jsonObject else JsonObject(emptyMap())
    } catch (e: Exception) {
        // Keep the unreadable file for recovery instead of overwriting it.
        file.copyTo(File(file.path + ".corrupt"), overwrite = true)
        JsonObject(emptyMap())
    }
        private set

    @Synchronized
    fun update(change: (JsonObject) -> JsonObject) {
        val next = change(value)
        if (next == value) return
        val tmp = File(file.path + ".tmp")
        tmp.writeText(next.toString())
        Files.move(tmp.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
        value = next
    }
}

fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content
fun JsonObject.need(key: String): String = str(key) ?: throw IllegalArgumentException("Missing '$key'")
fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject
fun JsonObject.arr(key: String): JsonArray = this[key] as? JsonArray ?: JsonArray(emptyList())
fun JsonObject.flag(key: String): Boolean = str(key) == "true"
fun JsonObject.with(vararg pairs: Pair<String, JsonElement?>): JsonObject =
    JsonObject(toMutableMap().apply { pairs.forEach { (k, v) -> if (v == null) remove(k) else put(k, v) } })
