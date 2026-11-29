package com.terminus.rec

import org.json.JSONObject
import org.json.JSONArray

/** Pure worker transcript helpers shared by the live poller and frozen card renderer. */
object WorkerCard {
    const val MAX_BYTES = 40_000
    fun parse(json: String): JSONObject = JSONObject(json)
    private val LIVE = Regex("\\[[^\\]]*]\\(terminus://worker\\?id=(dlg-[0-9]{8}-[0-9]{6}-[0-9]{4})\\)")
    /** Pure: the worker ids a message still shows as live. */
    fun liveIds(text: String): List<String> = LIVE.findAll(text).map { it.groupValues[1] }.toList()
    /** Pure: "sonnet · web thread" for a transcript, safe inside a markdown link label. */
    fun label(o: JSONObject): String =
        listOf(o.optString("worker"), o.optString("label")).filter { it.isNotBlank() }.joinToString(" · ")
            .replace(Regex("[\\[\\]()<>]"), "").trim().ifBlank { "Worker" }
    /** Pure: the message with this worker's live link replaced by the frozen record; unchanged if absent. */
    fun frozenText(text: String, id: String, transcript: String): String {
        val link = LIVE.findAll(text).firstOrNull { it.groupValues[1] == id } ?: return text
        val hex = hex(trim(transcript).toByteArray(Charsets.UTF_8))
        return text.replaceRange(link.range, "[${label(JSONObject(transcript))}](terminus://worker#f=$hex)")
    }
    /** Pure: the steps as the thread would show them: messages as markdown, tools as collapsed rows. */
    fun stepsHtml(o: JSONObject): String {
        val steps = o.optJSONArray("steps") ?: return ""
        val sb = StringBuilder()
        for (i in 0 until steps.length()) {
            val s = steps.optJSONObject(i) ?: continue
            if (s.optString("kind") == "tool") {
                sb.append("<details class='wktool").append(if (s.optBoolean("ok", true)) "" else " wkbad").append("'><summary>")
                    .append(esc(s.optString("title", "Tool"))).append("</summary>")
                if (s.optString("body").isNotBlank()) sb.append("<pre>").append(esc(s.optString("body"))).append("</pre>")
                sb.append("</details>")
            } else sb.append("<div class='wkstep'>").append(ChatMarkdown.bodyHtml(s.optString("text"))).append("</div>")
        }
        return sb.toString()
    }
    fun count(o: JSONObject): Int = o.optJSONArray("steps")?.length() ?: 0
    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")
    fun statusText(status: String, count: Int): String = when (status.lowercase()) {
        "running" -> "Running · $count ${if (count == 1) "step" else "steps"}"
        "done" -> "Done · $count ${if (count == 1) "step" else "steps"}"
        "failed" -> "Failed · $count ${if (count == 1) "step" else "steps"}"
        else -> "Ended"
    }
    fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
    fun unhex(value: String): ByteArray? = try {
        if (value.length % 2 != 0 || !value.matches(Regex("[0-9a-fA-F]*"))) null
        else ByteArray(value.length / 2) { value.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    } catch (_: Exception) { null }
    fun trim(json: String, cap: Int = MAX_BYTES): String {
        val o = JSONObject(json)
        val steps = o.optJSONArray("steps") ?: JSONArray()
        while (bytes(o.toString()) > cap && steps.length() > 2) {
            val mid = steps.length() / 2
            steps.remove(mid)
        }
        var out = o.toString()
        while (bytes(out) > cap) {
            val step = (0 until steps.length()).mapNotNull { i -> steps.optJSONObject(i) }.maxByOrNull { it.optString("text", it.optString("body")).length } ?: break
            val key = if (step.has("text")) "text" else "body"
            val value = step.optString(key)
            if (value.length < 2) break
            step.put(key, value.take(value.length / 2))
            out = o.toString()
        }
        return out
    }
    private fun bytes(s: String) = s.toByteArray(Charsets.UTF_8).size
}

/** Keeps the open chat's live worker cards current (GET /api/delegate/<id> every 2 s) and freezes each into
 *  the message when its worker ends, so the record outlives the Mac's logs. */
class WorkerCardController(
    /** (HTTP status, body); status 0 = unreachable. Called off the main thread. */
    private val fetch: (String) -> Pair<Int, String>,
    private val store: () -> ChatStore,
    private val activeChat: () -> String?,
    private val runJs: (String) -> Unit,
    private val rerender: (String) -> Unit,
) {
    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private val io = java.util.concurrent.Executors.newSingleThreadExecutor()
    private var watching: String? = null

    /** Called on every render of a thread; starts the loop only when that chat has a live card. */
    fun watch(chat: String) {
        if (watching == chat) return
        main.removeCallbacksAndMessages(null)
        watching = chat
        main.post { tick(chat) }
    }

    private fun tick(chat: String) {
        if (watching != chat) return
        val live = if (activeChat() == chat) {
            store().get(chat)?.messages.orEmpty().flatMap { m -> WorkerCard.liveIds(m.text).map { m.ts to it } }
        } else emptyList()
        if (live.isEmpty()) { watching = null; return }
        io.execute {
            val got = live.map { (ts, id) -> Triple(ts, id, try { fetch(id) } catch (_: Exception) { 0 to "" }) }
            main.post {
                if (watching != chat) return@post
                for ((ts, id, res) in got) try { apply(chat, ts, id, res.first, res.second) } catch (_: Exception) {}
                main.postDelayed({ tick(chat) }, 2000)
            }
        }
    }

    private fun apply(chat: String, ts: Long, id: String, code: Int, body: String) {
        if (code == 404) return push(id, null, "Ended")
        if (code != 200) return
        val o = WorkerCard.parse(body)
        val status = o.optString("status")
        if (status == "done" || status == "failed") {
            val old = store().get(chat)?.messages?.firstOrNull { it.ts == ts && id in WorkerCard.liveIds(it.text) }?.text ?: return
            if (store().replaceTextByTs(chat, ts, old, WorkerCard.frozenText(old, id, body))) rerender(chat)
        } else push(id, WorkerCard.stepsHtml(o), WorkerCard.statusText(status, WorkerCard.count(o)))
    }

    private fun push(id: String, html: String?, status: String) {
        fun q(s: String?) = if (s == null) "null" else JSONObject.quote(s)
        runJs("window.__wk&&window.__wk(${q(id)},${q(html)},${q(status)})")
    }
}
