const fs = require('fs');
const path = require('path');
const { withDangerousMod, withMainApplication } = require('expo/config-plugins');

const MODULE_KT = `package com.localbinge.mobile

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.util.Base64
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

data class LocalStreamMeta(val totalSize: Long, val mimeType: String)

class LocalStreamProxyModule(private val reactCtx: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactCtx) {

    override fun getName(): String = "LocalStreamProxy"

    private val streams = ConcurrentHashMap<String, LocalStreamMeta>()
    private val pending = ConcurrentHashMap<String, CompletableFuture<ByteArray>>()
    private val liveConns = ConcurrentHashMap.newKeySet<Long>()
    private val connCounter = AtomicLong(0L)
    private val pool = Executors.newCachedThreadPool()

    @Volatile
    private var serverSocket: ServerSocket? = null

    @Volatile
    private var serverPort: Int = 0

    @Synchronized
    private fun ensureServer(): Int {
        if (serverSocket != null && !serverSocket!!.isClosed) return serverPort
        val ss = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        serverSocket = ss
        serverPort = ss.localPort
        val acceptThread = Thread {
            while (!ss.isClosed) {
                try {
                    val client = ss.accept()
                    pool.execute { handleClient(client) }
                } catch (_: Exception) {
                    break
                }
            }
        }
        acceptThread.isDaemon = true
        acceptThread.start()
        return serverPort
    }

    @ReactMethod
    fun startStream(streamId: String, totalSizeStr: String, mimeType: String, promise: Promise) {
        try {
            val totalSize = totalSizeStr.toLongOrNull() ?: 0L
            if (totalSize <= 0L) {
                promise.reject("INVALID_SIZE", "Stream total size must be > 0")
                return
            }
            val port = ensureServer()
            streams[streamId] = LocalStreamMeta(totalSize, mimeType.ifBlank { "video/mp4" })
            promise.resolve("http://127.0.0.1:\$port/stream/\$streamId")
        } catch (e: Exception) {
            promise.reject("PROXY_START_ERR", e.message, e)
        }
    }

    @ReactMethod
    fun stopStream(streamId: String) {
        streams.remove(streamId)
    }

    @ReactMethod
    fun captureSnapshot(videoUrl: String, seekSec: Double, outFilePath: String, promise: Promise) {
        pool.execute {
            val retriever = MediaMetadataRetriever()
            try {
                val cleanUrl = if (videoUrl.startsWith("file://")) videoUrl.removePrefix("file://") else videoUrl
                if (cleanUrl.startsWith("http://") || cleanUrl.startsWith("https://")) {
                    retriever.setDataSource(cleanUrl, HashMap<String, String>())
                } else {
                    retriever.setDataSource(cleanUrl)
                }
                val timeUs = (maxOf(1.0, seekSec) * 1_000_000.0).toLong()
                var bmp = retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                if (bmp == null) {
                    bmp = retriever.getFrameAtTime(5_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                        ?: retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                }
                if (bmp == null) {
                    promise.reject("SNAP_ERR", "Could not decode a video frame at \${seekSec}s.")
                    return@execute
                }
                val cleanOut = outFilePath.removePrefix("file://")
                val outFile = File(cleanOut)
                outFile.parentFile?.mkdirs()
                FileOutputStream(outFile).use { fos ->
                    bmp.compress(Bitmap.CompressFormat.JPEG, 88, fos)
                }
                bmp.recycle()
                promise.resolve("file://" + outFile.absolutePath)
            } catch (e: Exception) {
                promise.reject("SNAP_ERR", e.message ?: "Snapshot failed", e)
            } finally {
                try {
                    retriever.release()
                } catch (_: Exception) {
                }
            }
        }
    }

    @ReactMethod
    fun installApk(filePath: String, promise: Promise) {
        try {
            val cleanPath = if (filePath.startsWith("file://")) filePath.removePrefix("file://") else filePath
            val file = File(cleanPath)
            if (!file.exists()) {
                promise.reject("APK_NOT_FOUND", "APK file does not exist: \$cleanPath")
                return
            }
            val activity = reactCtx.currentActivity
            if (activity == null) {
                promise.reject("NO_ACTIVITY", "No active Android activity")
                return
            }
            val uri = androidx.core.content.FileProvider.getUriForFile(
                reactCtx,
                reactCtx.packageName + ".fileprovider",
                file
            )
            val intent = android.content.Intent(android.content.Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("INSTALL_ERR", e.message ?: "APK install failed", e)
        }
    }

    @ReactMethod
    fun resolveChunk(reqId: String, base64Data: String) {
        val future = pending.remove(reqId) ?: return
        try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            future.complete(bytes)
        } catch (e: Exception) {
            future.completeExceptionally(e)
        }
    }

    @ReactMethod
    fun rejectChunk(reqId: String, message: String) {
        val future = pending.remove(reqId) ?: return
        future.completeExceptionally(RuntimeException(message))
    }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    private fun emitProxyError(streamId: String, offset: Long, message: String) {
        try {
            val errPayload = Arguments.createMap().apply {
                putString("streamId", streamId)
                putDouble("offset", offset.toDouble())
                putString("message", message)
            }
            reactCtx
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("LocalStreamError", errPayload)
        } catch (_: Exception) {
        }
    }

    private fun handleClient(socket: Socket) {
        val connId = connCounter.incrementAndGet()
        liveConns.add(connId)
        var activeStreamId = ""
        try {
            socket.use { sock ->
                try {
                    sock.soTimeout = 90000
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    val requestLine = reader.readLine() ?: return
                    val parts = requestLine.split(" ")
                    if (parts.size < 2) return
                    val method = parts[0].uppercase()
                    val rawPath = parts[1].substringBefore("?")
                    val streamId = rawPath.removePrefix("/stream/").trim()
                    activeStreamId = streamId
                    val meta = streams[streamId]

                    var rangeHeader: String? = null
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                        if (line.startsWith("Range:", ignoreCase = true)) {
                            rangeHeader = line.substringAfter(":").trim()
                        }
                    }

                    val out = sock.getOutputStream()
                    if (meta == null) {
                        out.write("HTTP/1.1 404 Not Found\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n".toByteArray())
                        out.flush()
                        return
                    }

                    val total = meta.totalSize
                    var start = 0L
                    var end = total - 1L
                    var isPartial = false

                    if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                        isPartial = true
                        val spec = rangeHeader.removePrefix("bytes=").substringBefore(",").trim()
                        val dash = spec.indexOf('-')
                        if (dash >= 0) {
                            val sPart = spec.substring(0, dash).trim()
                            val ePart = spec.substring(dash + 1).trim()
                            if (sPart.isNotEmpty()) {
                                start = sPart.toLongOrNull() ?: 0L
                                if (ePart.isNotEmpty()) {
                                    end = minOf(ePart.toLongOrNull() ?: (total - 1L), total - 1L)
                                }
                            } else if (ePart.isNotEmpty()) {
                                val suffix = ePart.toLongOrNull() ?: 0L
                                start = maxOf(0L, total - suffix)
                            }
                        }
                    }

                    if (start < 0L || start >= total || end < start) {
                        out.write("HTTP/1.1 416 Range Not Satisfiable\\r\\nContent-Range: bytes */\$total\\r\\nConnection: close\\r\\n\\r\\n".toByteArray())
                        out.flush()
                        return
                    }

                    val contentLen = (end - start) + 1L
                    val status = if (isPartial) "206 Partial Content" else "200 OK"
                    val headers = StringBuilder()
                        .append("HTTP/1.1 ").append(status).append("\\r\\n")
                        .append("Content-Type: ").append(meta.mimeType).append("\\r\\n")
                        .append("Accept-Ranges: bytes\\r\\n")
                        .append("Content-Length: ").append(contentLen).append("\\r\\n")
                    if (isPartial) {
                        headers.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(total).append("\\r\\n")
                    }
                    headers.append("Connection: close\\r\\n\\r\\n")
                    out.write(headers.toString().toByteArray())
                    out.flush()

                    if (method == "HEAD") return

                    val chunkSize = 256 * 1024L
                    val backoffs = longArrayOf(500L, 1000L, 2000L, 4000L)
                    var pos = start
                    while (pos <= end) {
                        var remaining = minOf(chunkSize, (end - pos) + 1L).toInt()
                        var chunkPos = pos
                        var attempt = 0
                        var chunkFailedReason: String? = null

                        while (remaining > 0 && liveConns.contains(connId) && streams.containsKey(streamId)) {
                            val reqId = UUID.randomUUID().toString()
                            val future = CompletableFuture<ByteArray>()
                            pending[reqId] = future

                            val payload = Arguments.createMap().apply {
                                putString("reqId", reqId)
                                putString("streamId", streamId)
                                putDouble("connId", connId.toDouble())
                                putDouble("offset", chunkPos.toDouble())
                                putInt("length", remaining)
                            }
                            reactCtx
                                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                                .emit("LocalStreamRead", payload)

                            var gotBytes: ByteArray? = null
                            var errMsg: String? = null
                            try {
                                gotBytes = future.get(90, TimeUnit.SECONDS)
                            } catch (e: Exception) {
                                pending.remove(reqId)
                                errMsg = e.cause?.message ?: e.message ?: "Chunk read timeout/error"
                            }

                            if (gotBytes != null && gotBytes.isNotEmpty()) {
                                out.write(gotBytes)
                                out.flush()
                                val written = gotBytes.size
                                pos += written.toLong()
                                chunkPos += written.toLong()
                                remaining -= written
                                attempt = 0
                                chunkFailedReason = null
                                if (remaining > 0) {
                                    android.util.Log.w(
                                        "LocalStreamProxy",
                                        "Short chunk stream=\$streamId offset=\${chunkPos - written} requested=\${remaining + written} received=\$written; fetching remainder"
                                    )
                                }
                            } else {
                                val reason = errMsg ?: "empty chunk (0 bytes)"
                                if (reason.contains("Superseded", ignoreCase = true) ||
                                    reason.contains("Connection closed", ignoreCase = true) ||
                                    reason.contains("Stream closed", ignoreCase = true)
                                ) {
                                    android.util.Log.d(
                                        "LocalStreamProxy",
                                        "Abandoning stale read stream=\$streamId conn=\$connId offset=\$chunkPos: \$reason"
                                    )
                                    chunkFailedReason = reason
                                    break
                                }
                                attempt += 1
                                chunkFailedReason = reason
                                android.util.Log.e(
                                    "LocalStreamProxy",
                                    "Chunk failed stream=\$streamId offset=\$chunkPos requested=\$remaining received=0 attempt=\$attempt/4 error=\$reason"
                                )
                                if (attempt >= 4 || !liveConns.contains(connId) || !streams.containsKey(streamId)) {
                                    break
                                }
                                try {
                                    Thread.sleep(backoffs[minOf(attempt - 1, backoffs.size - 1)])
                                } catch (_: InterruptedException) {
                                    break
                                }
                            }
                        }

                        if (remaining > 0) {
                            val finalReason = chunkFailedReason ?: "Connection or stream closed"
                            if (!finalReason.contains("Superseded", ignoreCase = true) &&
                                !finalReason.contains("Connection closed", ignoreCase = true) &&
                                !finalReason.contains("Stream closed", ignoreCase = true)
                            ) {
                                android.util.Log.e(
                                    "LocalStreamProxy",
                                    "Stream \$streamId aborted at offset \$chunkPos (remaining=\$remaining): \$finalReason"
                                )
                                emitProxyError(streamId, chunkPos, finalReason)
                            }
                            break
                        }
                    }
                } catch (_: Exception) {
                    // Socket closed or client disconnected
                }
            }
        } finally {
            liveConns.remove(connId)
            if (activeStreamId.isNotEmpty()) {
                try {
                    val closedPayload = Arguments.createMap().apply {
                        putString("streamId", activeStreamId)
                        putDouble("connId", connId.toDouble())
                    }
                    reactCtx
                        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("LocalStreamConnClosed", closedPayload)
                } catch (_: Exception) {
                }
            }
        }
    }

    override fun invalidate() {
        super.invalidate()
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
    }
}
`;

const PACKAGE_KT = `package com.localbinge.mobile

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class LocalStreamProxyPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(LocalStreamProxyModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
`;

module.exports = function withLocalStreamProxy(config) {
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const pkgDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'localbinge',
        'mobile'
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'LocalStreamProxyModule.kt'), MODULE_KT, 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'LocalStreamProxyPackage.kt'), PACKAGE_KT, 'utf8');
      return mod;
    },
  ]);

  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('LocalStreamProxyPackage()')) {
      contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n              add(LocalStreamProxyPackage())'
      );
      mod.modResults.contents = contents;
    }
    return mod;
  });

  return config;
};
