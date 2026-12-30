package kumo.host

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.MGF1ParameterSpec
import java.security.spec.PSSParameterSpec

/**
 * Checks an APK's v2/v3 signature and returns the SHA-256 of its signing certificate.
 * See https://source.android.com/docs/security/features/apksigning/v2
 */
object ApkVerifier {
    private const val V2 = 0x7109871a
    private val V3 = 0xf05368c0.toInt()
    private const val CHUNK = 1 shl 20

    fun certificateSha256(apk: File): String = RandomAccessFile(apk, "r").use { f ->
        val eocd = findEocd(f)
        val cdOffset = f.u32(eocd + 16)
        f.seek(cdOffset - 24)
        val footer = f.le(24)
        val blockSize = footer.long
        val magic = ByteArray(16).also { footer.get(it) }
        require(String(magic, Charsets.US_ASCII) == "APK Sig Block 42") { "The extension has no v2/v3 signature" }
        val blockStart = cdOffset - blockSize - 8
        require(blockStart in 0 until cdOffset && blockSize < 16L * CHUNK) { "Malformed signing block" }
        f.seek(blockStart + 8)
        val pairs = f.le((blockSize - 24).toInt())
        val blocks = HashMap<Int, ByteBuffer>()
        while (pairs.remaining() >= 12) {
            val len = pairs.long.toInt()
            val id = pairs.int
            blocks[id] = pairs.take(len - 4)
        }
        val v3 = blocks[V3]
        val signers = (v3 ?: blocks[V2] ?: error("The extension has no v2/v3 signature")).prefixed()
        val signer = signers.prefixed()
        require(!signers.hasRemaining()) { "Extensions with several signers are not supported" }

        val signedData = signer.prefixed()
        if (v3 != null) { signer.int; signer.int }
        val signatures = signer.prefixed()
        val publicKey = signer.prefixed().bytes()

        val sd = signedData.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        val digests = sd.prefixed()
        val cert = CertificateFactory.getInstance("X.509")
            .generateCertificate(sd.prefixed().prefixed().bytes().inputStream()) as X509Certificate
        require(cert.publicKey.encoded.contentEquals(publicKey)) { "Signature key does not match the certificate" }

        var algorithm = 0
        while (signatures.hasRemaining() && algorithm == 0) {
            val s = signatures.prefixed()
            val alg = s.int
            val sig = s.prefixed().bytes()
            val verifier = verifierFor(alg) ?: continue
            verifier.initVerify(cert.publicKey)
            verifier.update(signedData.duplicate())
            require(verifier.verify(sig)) { "The extension's signature is invalid" }
            algorithm = alg
        }
        require(algorithm != 0) { "Unsupported signature algorithm" }

        var expected: ByteArray? = null
        while (digests.hasRemaining()) {
            val d = digests.prefixed()
            if (d.int == algorithm) expected = d.prefixed().bytes()
        }
        val actual = contentDigest(f, blockStart, cdOffset, eocd, if (algorithm in setOf(0x102, 0x104, 0x202)) "SHA-512" else "SHA-256")
        require(expected != null && MessageDigest.isEqual(expected, actual)) { "The extension file was modified after signing" }
        MessageDigest.getInstance("SHA-256").digest(cert.encoded).hex()
    }

    private fun verifierFor(alg: Int): Signature? = when (alg) {
        0x101, 0x102 -> {
            val h = if (alg == 0x101) "SHA-256" else "SHA-512"
            Signature.getInstance("RSASSA-PSS").apply {
                setParameter(PSSParameterSpec(h, "MGF1", MGF1ParameterSpec(h), if (alg == 0x101) 32 else 64, 1))
            }
        }
        0x103 -> Signature.getInstance("SHA256withRSA")
        0x104 -> Signature.getInstance("SHA512withRSA")
        0x201 -> Signature.getInstance("SHA256withECDSA")
        0x202 -> Signature.getInstance("SHA512withECDSA")
        else -> null
    }

    private fun contentDigest(f: RandomAccessFile, blockStart: Long, cd: Long, eocd: Long, alg: String): ByteArray {
        val md = MessageDigest.getInstance(alg)
        val chunks = ArrayList<ByteArray>()
        fun add(data: ByteArray, n: Int) {
            md.update(0xa5.toByte()); md.update(le32(n)); md.update(data, 0, n)
            chunks += md.digest()
        }
        fun section(from: Long, to: Long) {
            val buf = ByteArray(CHUNK)
            var at = from
            while (at < to) {
                val n = minOf(CHUNK.toLong(), to - at).toInt()
                f.seek(at); f.readFully(buf, 0, n); add(buf, n); at += n
            }
        }
        section(0, blockStart)
        section(cd, eocd)
        // The end record is hashed as if the central directory started where the signing block does.
        f.seek(eocd)
        val end = ByteArray((f.length() - eocd).toInt()).also { f.readFully(it) }
        le32(blockStart.toInt()).copyInto(end, 16)
        add(end, end.size)
        md.update(0x5a.toByte()); md.update(le32(chunks.size)); chunks.forEach(md::update)
        return md.digest()
    }

    private fun findEocd(f: RandomAccessFile): Long {
        var at = f.length() - 22
        val min = maxOf(0L, at - 65535)
        while (at >= min) {
            if (f.u32(at) == 0x06054b50L) return at
            at--
        }
        error("Not a valid APK")
    }

    private fun le32(v: Int) = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(v).array()
    private fun RandomAccessFile.le(n: Int) = ByteBuffer.wrap(ByteArray(n).also { readFully(it) }).order(ByteOrder.LITTLE_ENDIAN)
    private fun RandomAccessFile.u32(at: Long): Long { seek(at); return le(4).int.toLong() and 0xffffffffL }
    private fun ByteBuffer.take(n: Int): ByteBuffer {
        require(n in 0..remaining()) { "Malformed signing block" }
        val s = slice(position(), n).order(ByteOrder.LITTLE_ENDIAN)
        position(position() + n)
        return s
    }
    private fun ByteBuffer.prefixed() = take(int)
    private fun ByteBuffer.bytes() = ByteArray(remaining()).also { get(it) }
}

fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
