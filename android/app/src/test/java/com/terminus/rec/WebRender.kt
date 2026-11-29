package com.terminus.rec

import java.io.File
import java.io.PrintStream
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject

/** The web app's thread renderer: this app's own [ChatMarkdown], run on the Mac by the server
 *  (server/src/render.ts), so a thread looks the same on both. It lives in the test sources so it stays out
 *  of the APK and gets the plain-JVM classpath unit tests use; tools/build-webrender.sh packages it.
 *
 *  One JSON request per input line, one JSON reply per output line. Args: the app's assets directory. */
object WebRender {
    fun loadAssets(dir: File) {
        fun read(name: String) = File(dir, name).readText()
        ChatMarkdown.pbScript = read("pb-card.js")
        ChatMarkdown.pbCss = read("pb-card.css")
        ChatMarkdown.workerScript = read("worker-card.js")
        ChatMarkdown.workerCss = read("worker-card.css")
        ChatMarkdown.threadCardsCss = read("thread-cards.css")
        ChatMarkdown.threadUiJs = read("thread-ui.js")
    }

    /** The viewer's clock: times and day labels follow their zone, not the Mac's. */
    private fun useZone(id: String) {
        val zone = TimeZone.getTimeZone(id.ifBlank { "UTC" })
        TimeZone.setDefault(zone)
        val field = ChatMarkdown::class.java.getDeclaredField("timeFmt").apply { isAccessible = true }
        (field.get(null) as SimpleDateFormat).timeZone = zone
    }

    private fun strings(a: JSONArray?) = if (a == null) emptyList() else (0 until a.length()).map { a.optString(it) }

    private fun message(o: JSONObject): ChatMessage {
        val role = o.optString("role", "assistant")
        val title = o.optString("eventTitle")
        return ChatMessage(
            role = role,
            text = if (role == "event" && title.isNotBlank()) needsYouText(title, o.optString("text")) else o.optString("text"),
            ts = o.optLong("ts", 0L),
            attachment = o.optString("attachment").ifBlank { null },
            moreAttachments = strings(o.optJSONArray("moreAttachments")),
            turnId = o.optString("turnId"),
            stepsJson = o.optString("stepsJson"),
            changedFiles = strings(o.optJSONArray("changedFiles")),
            settled = o.optBoolean("settled", false),
            sendFailed = o.optBoolean("sendFailed", false),
            failError = o.optString("failError"),
            // As the phone: a card is kept only when it parses.
            card = o.optString("card").takeIf { it.isNotBlank() && RichCard.parse(it) != null } ?: "",
        )
    }

    fun handle(req: JSONObject): JSONObject = when (req.optString("op")) {
        "thread" -> {
            useZone(req.optString("tz"))
            val list = req.optJSONArray("messages") ?: JSONArray()
            val messages = (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map(::message)
            val progress = req.optJSONArray("progress")?.let { ChatMarkdown.stepsOf(it.toString()) }
            JSONObject().put(
                "html",
                ChatMarkdown.threadHtml(
                    title = req.optString("title"), model = req.optString("model"), messages = messages,
                    progress = progress, dark = req.optBoolean("dark"), chatId = req.optString("chatId"),
                    hiddenCount = req.optInt("hidden", 0),
                ),
            )
        }
        "worker" -> {
            val o = req.getJSONObject("transcript")
            JSONObject().put("html", WorkerCard.stepsHtml(o))
                .put("status", WorkerCard.statusText(o.optString("status"), WorkerCard.count(o)))
        }
        else -> throw IllegalArgumentException("unknown op")
    }

    @JvmStatic
    fun main(args: Array<String>) {
        Locale.setDefault(Locale.UK)
        loadAssets(File(args[0]))
        val out = PrintStream(System.out, true, "UTF-8")
        System.setOut(System.err) // anything else printed must not corrupt the reply stream
        System.`in`.bufferedReader(Charsets.UTF_8).forEachLine { line ->
            var id: Any = JSONObject.NULL
            val reply = try {
                val req = JSONObject(line)
                id = req.opt("id") ?: JSONObject.NULL
                handle(req).put("ok", true)
            } catch (e: Throwable) {
                JSONObject().put("ok", false).put("error", e.javaClass.simpleName + ": " + (e.message ?: "").take(200))
            }
            out.println(reply.put("id", id).toString())
        }
    }
}
