package kumo.host

import eu.kanade.tachiyomi.animesource.AnimeCatalogueSource
import eu.kanade.tachiyomi.animesource.AnimeSource
import eu.kanade.tachiyomi.animesource.AnimeSourceFactory
import eu.kanade.tachiyomi.network.GET
import eu.kanade.tachiyomi.network.NetworkHelper
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.decodeFromByteArray
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.long
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.protobuf.ProtoBuf
import okhttp3.HttpUrl.Companion.toHttpUrl
import suwayomi.tachidesk.manga.impl.extension.github.NetworkExtensionStore
import suwayomi.tachidesk.manga.impl.util.ChildFirstURLClassLoader
import suwayomi.tachidesk.manga.impl.util.PackageTools
import uy.kohesive.injekt.Injekt
import uy.kohesive.injekt.api.get
import java.io.File
import java.net.URLClassLoader
import java.nio.file.FileSystems
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.GZIPInputStream
import java.util.zip.ZipFile

@Serializable
data class Repo(val url: String, val name: String, val signingKey: String?)

@Serializable
data class Available(
    val pkg: String, val name: String, val lang: String, val version: String, val code: Long,
    val nsfw: Boolean, val torrent: Boolean, val apk: String, val icon: String, val repo: String,
)

@Serializable
data class Installed(
    val pkg: String, val name: String, val lang: String, val version: String, val code: Long,
    val nsfw: Boolean, val icon: String, val repo: String, val signer: String,
    val classes: List<String>, val jar: String,
)

/** Finds, verifies, converts and loads Aniyomi extensions. */
object AnimeExtensions {
    private const val FEATURE = "tachiyomi.animeextension"
    private val LIBS = setOf(14, 16, 17)

    private val dir by lazy { File(Env.dataDir, "anime/extensions").also { it.mkdirs() } }
    private val store by lazy { JsonStore(File(Env.dataDir, "anime/extensions.json")) }
    private val loaders = ConcurrentHashMap<String, URLClassLoader>()
    private val sources = ConcurrentHashMap<Long, AnimeSource>()
    private val owners = ConcurrentHashMap<Long, Installed>()
    private val loadErrors = ConcurrentHashMap<String, String>()

    @Volatile private var available: List<Available> = emptyList()
    val client get() = Injekt.get<NetworkHelper>().client

    val repos: List<Repo> get() = json.decodeFromJsonElement(ListSerializer(Repo.serializer()), store.value.arr("repos"))
    val installed: List<Installed> get() = json.decodeFromJsonElement(ListSerializer(Installed.serializer()), store.value.arr("installed"))

    private fun saveRepos(list: List<Repo>) =
        store.update { it.with("repos" to json.encodeToJsonElement(ListSerializer(Repo.serializer()), list)) }

    private fun saveInstalled(list: List<Installed>) =
        store.update { it.with("installed" to json.encodeToJsonElement(ListSerializer(Installed.serializer()), list)) }

    fun init() {
        val cached = store.value.arr("available")
        available = runCatching { json.decodeFromJsonElement(ListSerializer(Available.serializer()), cached) }.getOrDefault(emptyList())
        // Windows keeps loaded jars locked, so leftovers of updates are removed on the next start.
        val live = installed.map { it.jar }.toSet()
        dir.listFiles()?.filter { it.name !in live }?.forEach { it.delete() }
        installed.forEach { runCatching { load(it) }.onFailure { e -> fail(it, e) } }
    }

    // ---- repositories ----

    @Synchronized
    fun addRepo(input: String): Repo {
        val url = normalize(input)
        require(repos.none { it.url == url }) { "This repository is already added" }
        val (repo, list) = fetchRepo(url)
        require(list.isNotEmpty()) { "No extensions found at that address" }
        saveRepos(repos + repo)
        setAvailable(available.filter { it.repo != url } + list)
        return repo
    }

    @Synchronized
    fun removeRepo(url: String) {
        saveRepos(repos.filter { it.url != url })
        setAvailable(available.filter { it.repo != url })
    }

    /** Refreshes every repository; one that fails keeps its last known list. */
    @Synchronized
    fun refresh(): List<String> {
        val errors = ArrayList<String>()
        val next = repos.flatMap { repo ->
            try {
                val (fresh, list) = fetchRepo(repo.url)
                if (repo.signingKey != null && fresh.signingKey != repo.signingKey) {
                    errors += "${repo.name}: its signing key changed. Remove and add it again if you trust the change."
                    available.filter { it.repo == repo.url }
                } else {
                    list
                }
            } catch (e: Exception) {
                errors += "${repo.name}: ${describe(e)}"
                available.filter { it.repo == repo.url }
            }
        }
        setAvailable(next)
        return errors
    }

    private fun setAvailable(list: List<Available>) {
        available = list
        store.update { it.with("available" to json.encodeToJsonElement(ListSerializer(Available.serializer()), list)) }
    }

    private fun normalize(input: String): String {
        val url = input.trim().removePrefix("aniyomi://add-repo?url=")
        require(url.startsWith("https://")) { "Enter the https:// address of a repository index" }
        return when {
            url.endsWith("/repo.json") -> url.removeSuffix("repo.json") + "index.min.json"
            url.endsWith(".json") || url.endsWith(".pb") -> url
            else -> url.trimEnd('/') + "/index.min.json"
        }
    }

    private fun bytes(url: String): ByteArray = client.newCall(GET(url)).execute().use {
        check(it.isSuccessful) { "HTTP ${it.code} for $url" }
        it.body.bytes()
    }

    private fun fetchRepo(url: String): Pair<Repo, List<Available>> {
        if (url.endsWith(".pb")) {
            var data = bytes(url)
            if (data.size > 2 && data[0] == 0x1f.toByte() && data[1] == 0x8b.toByte()) data = GZIPInputStream(data.inputStream()).readBytes()
            val index = ProtoBuf.decodeFromByteArray<NetworkExtensionStore>(data)
            val list = index.extensionList?.extensions.orEmpty().filter { ".animeextension." in it.packageName }.map { e ->
                val langs = e.sources.map { it.language }.toSet()
                Available(
                    e.packageName, e.name, langs.singleOrNull() ?: "all", e.versionName, e.versionCode,
                    e.contentWarning == NetworkExtensionStore.ContentWarning.NSFW, false,
                    url.toHttpUrl().resolve(e.resources.apkUrl).toString(), url.toHttpUrl().resolve(e.resources.iconUrl).toString(), url,
                )
            }
            return Repo(url, index.name, index.signingKey.lowercase()) to list
        }
        val base = url.substringBeforeLast('/')
        val meta = runCatching { json.parseToJsonElement(String(bytes("$base/repo.json"))).jsonObject.obj("meta") }.getOrNull()
        val list = json.parseToJsonElement(String(bytes(url))).jsonArray.map { it.jsonObject }
            .filter { ".animeextension." in it.need("pkg") }
            .map { e ->
                Available(
                    e.need("pkg"), e.need("name").removePrefix("Aniyomi: "), e.str("lang") ?: "all", e.need("version"),
                    e["code"]!!.jsonPrimitive.long, e.str("nsfw") == "1", e.str("torrent") == "1",
                    "$base/apk/${e.need("apk")}", "$base/icon/${e.need("pkg")}.png", url,
                )
            }
        val name = meta?.str("name") ?: url.toHttpUrl().pathSegments.take(2).joinToString("/")
        return Repo(url, name, meta?.str("signingKeyFingerprint")?.lowercase()) to list
    }

    // ---- install / remove ----

    fun listing(): JsonObject {
        val here = installed.associateBy { it.pkg }
        val best = available.groupBy { it.pkg }.mapValues { (_, v) -> v.maxBy { it.code } }
        val items = (best.keys + here.keys).map { pkg ->
            val a = best[pkg]
            val i = here[pkg]
            // An update is only offered from the repository the extension came from.
            val upd = i?.let { inst -> available.filter { it.pkg == pkg && it.repo == inst.repo }.maxByOrNull { it.code } }
            jsonOf(
                "pkg" to pkg, "name" to (i?.name ?: a!!.name), "lang" to (i?.lang ?: a!!.lang),
                "version" to (i?.version ?: a!!.version), "nsfw" to (i?.nsfw ?: a!!.nsfw), "torrent" to (a?.torrent ?: false),
                "icon" to (i?.icon ?: a!!.icon), "installed" to (i != null),
                "hasUpdate" to (upd != null && upd.code > i.code), "error" to loadErrors[pkg],
            )
        }.sortedBy { it.need("name").lowercase() }
        return JsonObject(
            mapOf(
                "repos" to json.encodeToJsonElement(ListSerializer(Repo.serializer()), repos),
                "extensions" to JsonArray(items),
            ),
        )
    }

    @Synchronized
    fun install(pkg: String) {
        val current = installed.find { it.pkg == pkg }
        val entry = available.filter { it.pkg == pkg && (current == null || it.repo == current.repo) }.maxByOrNull { it.code }
            ?: throw IllegalArgumentException("That extension is not in any of your repositories")
        val tmp = File.createTempFile("ext", ".apk", dir)
        val jar = File(dir, "$pkg-${entry.code}-${System.currentTimeMillis()}.jar")
        try {
            tmp.writeBytes(bytes(entry.apk))
            val signer = ApkVerifier.certificateSha256(tmp)
            val expected = repos.find { it.url == entry.repo }?.signingKey
            check(expected == null || expected == signer) { "The extension isn't signed with this repository's key, so it was not installed" }
            check(current == null || current.signer == signer) { "The update is signed with a different key than the installed version" }

            val info = PackageTools.getPackageInfo(tmp.toPath())
            check(info.packageName == pkg) { "The file contains a different extension (${info.packageName})" }
            val meta = info.applicationInfo.metaData
            val lib = meta.getString("aniyomix.extensionLib")?.toDoubleOrNull()?.toInt()
                ?: info.versionName.substringBefore('.').toIntOrNull()
            check(lib in LIBS) { "Extension API $lib is not supported" }
            val main = checkNotNull(meta.getString("$FEATURE.class") ?: meta.getString("aniyomix.class")) { "Not an Aniyomi extension" }
            val classes = main.split(";").map { it.trim() }.map { if (it.startsWith(".")) pkg + it else it }

            PackageTools.dex2jar(tmp.toPath(), jar.toPath())
            copyAssets(tmp, jar)
            val item = Installed(pkg, entry.name, entry.lang, entry.version, entry.code, entry.nsfw, entry.icon, entry.repo, signer, classes, jar.name)
            val loader = newLoader(item)
            val fresh = try { instantiate(item, loader) } catch (e: Throwable) { loader.close(); throw e }
            unload(pkg)
            register(item, loader, fresh)
            saveInstalled(installed.filter { it.pkg != pkg } + item)
            loadErrors.remove(pkg)
        } catch (e: Throwable) {
            jar.delete()
            throw e
        } finally {
            tmp.delete()
        }
    }

    @Synchronized
    fun uninstall(pkg: String) {
        val item = installed.find { it.pkg == pkg } ?: return
        unload(pkg)
        saveInstalled(installed.filter { it.pkg != pkg })
        loadErrors.remove(pkg)
        File(dir, item.jar).delete()
    }

    /** Extensions read bundled files through their class loader, and dex2jar only converts classes. */
    private fun copyAssets(apk: File, jar: File) {
        ZipFile(apk).use { zip ->
            FileSystems.newFileSystem(jar.toPath()).use { fs ->
                zip.entries().asSequence().filter { !it.isDirectory && it.name.startsWith("assets/") }.forEach { e ->
                    val target = fs.getPath("/").resolve(e.name).normalize()
                    if (!target.startsWith("/assets")) return@forEach
                    Files.createDirectories(target.parent)
                    zip.getInputStream(e).use { Files.copy(it, target, StandardCopyOption.REPLACE_EXISTING) }
                }
            }
        }
    }

    // ---- loading ----

    private fun newLoader(item: Installed) = ChildFirstURLClassLoader(arrayOf(File(dir, item.jar).toURI().toURL()))

    private fun instantiate(item: Installed, loader: URLClassLoader): List<AnimeSource> = item.classes.flatMap { name ->
        when (val o = Class.forName(name, false, loader).getDeclaredConstructor().newInstance()) {
            is AnimeSource -> listOf(o)
            is AnimeSourceFactory -> o.createSources()
            else -> error("Unknown source class ${o.javaClass.name}")
        }
    }

    private fun register(item: Installed, loader: URLClassLoader, list: List<AnimeSource>) {
        loaders[item.pkg] = loader
        list.forEach { sources[it.id] = it; owners[it.id] = item }
    }

    private fun load(item: Installed) {
        val loader = newLoader(item)
        register(item, loader, instantiate(item, loader))
    }

    private fun fail(item: Installed, e: Throwable) {
        e.printStackTrace()
        loadErrors[item.pkg] = describe(e)
    }

    private fun unload(pkg: String) {
        owners.filterValues { it.pkg == pkg }.keys.forEach { sources.remove(it); owners.remove(it); AnimeApi.forget(it) }
        loaders.remove(pkg)?.close()
    }

    fun source(id: String): AnimeCatalogueSource = sources[id.toLong()] as? AnimeCatalogueSource
        ?: throw IllegalArgumentException("The extension for this title is not installed")

    fun sourceName(id: String): String? = if (id == Local.ID) Local.NAME else sources[id.toLong()]?.name

    fun sourceList(): JsonArray = JsonArray(
        (if (Local.any()) listOf(Local.listing()) else emptyList()) + sources.values.sortedWith(compareBy({ it.name.lowercase() }, { it.lang })).map { s ->
            val o = owners[s.id]
            jsonOf(
                "id" to s.id.toString(), "name" to s.name, "lang" to s.lang, "latest" to s.supportsLatest, "icon" to o?.icon,
                "nsfw" to (o?.nsfw ?: false), "configurable" to (s is eu.kanade.tachiyomi.animesource.ConfigurableAnimeSource),
            )
        },
    )
}
