package tachiyomi.core.common.util.lang

import rx.Observable
import suwayomi.tachidesk.manga.impl.util.lang.awaitSingle as rxAwaitSingle

suspend fun <T> Observable<T>.awaitSingle(): T = rxAwaitSingle()
