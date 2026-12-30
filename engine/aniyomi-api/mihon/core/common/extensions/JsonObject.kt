package mihon.core.common.extensions

import kotlinx.serialization.json.JsonObject

private val EmptyJsonObject = JsonObject(emptyMap())
val JsonObject.Companion.EMPTY: JsonObject get() = EmptyJsonObject
