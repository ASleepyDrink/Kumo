package eu.kanade.tachiyomi.torrentutils

import eu.kanade.tachiyomi.torrentutils.model.TorrentInfo

/** Kumo ships no torrent engine, so torrent-only sources fail with a clear message. */
object TorrentUtils {
    @Suppress("UNUSED_PARAMETER", "RedundantSuspendModifier")
    suspend fun getTorrentInfo(url: String, title: String): TorrentInfo =
        throw UnsupportedOperationException("Torrent sources are not supported by Kumo")
}
