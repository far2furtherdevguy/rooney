package com.lastfall.game

import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

private const val MAX_MESSAGE = 256 * 1024
private const val MAX_CONNECTIONS = 32

/** The host's TCP port: serves the game to browsers and carries play over WebSocket. No Android code here. */
class LanServer(
    private val port: Int,
    private val file: (String) -> ByteArray?,
    private val onMessage: (String, String) -> Unit,
) {
    private var server: ServerSocket? = null
    private val sockets = ConcurrentHashMap.newKeySet<Socket>()
    private val players = ConcurrentHashMap<String, ArrayBlockingQueue<ByteArray>>()
    private val ids = AtomicInteger()

    fun start() {
        val s = ServerSocket()
        s.reuseAddress = true
        s.bind(InetSocketAddress(port))
        server = s
        thread(isDaemon = true) {
            while (!s.isClosed) {
                val c = runCatching { s.accept() }.getOrNull() ?: continue
                if (sockets.size >= MAX_CONNECTIONS) { c.close(); continue }
                sockets.add(c)
                thread(isDaemon = true) {
                    runCatching { serve(c) }
                    sockets.remove(c)
                    runCatching { c.close() }
                }
            }
        }
    }

    /** Queued per player, so one slow phone never stalls the others. A full queue drops the oldest, so lag never piles up. */
    fun send(id: String, text: String) {
        val queue = players[id] ?: return
        val next = frame(1, text.toByteArray())
        while (!queue.offer(next)) queue.poll()
    }

    fun stop() {
        runCatching { server?.close() }
        sockets.forEach { runCatching { it.close() } }
    }

    private fun serve(c: Socket) {
        c.tcpNoDelay = true
        c.soTimeout = 15000
        val input = DataInputStream(BufferedInputStream(c.getInputStream()))
        val out = c.getOutputStream()
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) {
            val b = input.read()
            if (b < 0 || head.length > 8192) return
            head.append(b.toChar())
        }
        val lines = head.toString().split("\r\n")
        val request = lines[0].split(" ")
        if (request.size < 2 || request[0] != "GET") return
        val headers = lines.drop(1).filter { ':' in it }
            .associate { it.substringBefore(':').trim().lowercase() to it.substringAfter(':').trim() }
        val key = headers["sec-websocket-key"]
        if (key == null) page(out, request[1]) else socket(c, input, out, key)
    }

    private fun page(out: OutputStream, url: String) {
        val path = url.substringBefore('?').removePrefix("/").ifEmpty { "index.html" }
        val body = when {
            path == "lastfall-host" -> "lastfall".toByteArray()
            ".." in path || '\\' in path -> null
            else -> file(path)
        }
        val type = when (path.substringAfterLast('.')) {
            "html" -> "text/html; charset=utf-8"
            "js" -> "text/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "jpg" -> "image/jpeg"
            "png" -> "image/png"
            else -> "application/octet-stream"
        }
        val status = if (body == null) "404 Not Found" else "200 OK"
        out.write(("HTTP/1.1 $status\r\nContent-Type: $type\r\nContent-Length: ${body?.size ?: 0}\r\n" +
            "Access-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n").toByteArray())
        if (body != null) out.write(body)
        out.flush()
    }

    private fun socket(c: Socket, input: DataInputStream, out: OutputStream, key: String) {
        val accept = Base64.getEncoder().encodeToString(
            MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray()))
        out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Accept: $accept\r\n\r\n").toByteArray())
        val id = "ws-${ids.incrementAndGet()}"
        val queue = ArrayBlockingQueue<ByteArray>(24)
        players[id] = queue
        val writer = thread(isDaemon = true) {
            try {
                while (true) { out.write(queue.take()); out.flush() }
            } catch (_: Exception) {
                runCatching { c.close() }
            }
        }
        try {
            var text = ByteArray(0)
            while (true) {
                val first = input.readUnsignedByte()
                val second = input.readUnsignedByte()
                var length = (second and 127).toLong()
                if (length == 126L) length = input.readUnsignedShort().toLong()
                else if (length == 127L) length = input.readLong()
                if (second and 128 == 0 || length < 0 || length + text.size > MAX_MESSAGE) return
                val mask = ByteArray(4).also { input.readFully(it) }
                val data = ByteArray(length.toInt()).also { input.readFully(it) }
                for (i in data.indices) data[i] = (data[i].toInt() xor mask[i % 4].toInt()).toByte()
                when (first and 15) {
                    8 -> return
                    9 -> queue.offer(frame(10, data))
                    0, 1 -> {
                        text += data
                        if (first and 128 != 0) { onMessage(id, String(text)); text = ByteArray(0) }
                    }
                }
            }
        } finally {
            players.remove(id)
            writer.interrupt()
        }
    }

    private fun frame(op: Int, data: ByteArray): ByteArray {
        val n = data.size
        val head = when {
            n < 126 -> byteArrayOf((128 or op).toByte(), n.toByte())
            n < 65536 -> byteArrayOf((128 or op).toByte(), 126, (n shr 8).toByte(), n.toByte())
            else -> byteArrayOf((128 or op).toByte(), 127, 0, 0, 0, 0, (n shr 24).toByte(), (n shr 16).toByte(), (n shr 8).toByte(), n.toByte())
        }
        return head + data
    }
}
