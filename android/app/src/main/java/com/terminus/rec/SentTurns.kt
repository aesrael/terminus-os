package com.terminus.rec

import android.content.Context
import org.json.JSONObject

/** A message another client sent (server sent-turns.ts) and how its reply stands: "running" (still coming),
 *  "done" (text or error), "none" (nothing more will arrive), "cancelled" (withdrawn while queued). */
internal data class SentTurn(
    val chatId: String, val turnId: String, val backend: String, val sessionID: String, val title: String,
    val text: String, val files: List<String>, val at: Long, val state: String,
    val reply: String = "", val error: String = "", val messageID: String = "", val doneAt: Long = 0L,
)

internal fun parseSentTurns(body: String): List<SentTurn> {
    val a = JSONObject(body).optJSONArray("turns") ?: return emptyList()
    return (0 until a.length()).mapNotNull { i ->
        val o = a.optJSONObject(i) ?: return@mapNotNull null
        val files = o.optJSONArray("files")
        SentTurn(
            chatId = o.optString("chatId"), turnId = o.optString("turnId"), backend = o.optString("backend", "opencode"),
            sessionID = o.optString("sessionID"), title = o.optString("title"), text = o.optString("text"),
            files = if (files == null) emptyList() else (0 until files.length()).map { files.optString(it) }.filter { it.isNotBlank() },
            at = o.optLong("at"), state = o.optString("state", "none"), reply = o.optString("reply"),
            error = o.optString("error"), messageID = o.optString("messageID"), doneAt = o.optLong("doneAt"),
        ).takeIf { it.chatId.isNotBlank() && it.turnId.isNotBlank() && it.at > 0 }
    }
}

/** The files stayed on the server, so the message names them. */
internal fun sentTurnText(t: SentTurn): String =
    if (t.files.isEmpty()) t.text
    else listOf(t.text, "📎 " + t.files.joinToString(", ")).filter { it.isNotBlank() }.joinToString("\n")

/** Pure: a chat's rows with this turn in them, or null when it adds nothing. [followed] says the phone can
 *  follow a running reply itself (its chat id is the one the server filed the turn under); otherwise only
 *  the message goes in until the reply is done. */
internal fun mergeSentTurn(rows: List<ChatMessage>, t: SentTurn, followed: Boolean = true): List<ChatMessage>? {
    if (t.state == "cancelled") {
        if (rows.any { it.turnId == t.turnId && it.role == "assistant" && it.settled }) return null
        return rows.filter { it.turnId != t.turnId }.takeIf { it.size != rows.size }
    }
    val out = rows.toMutableList()
    var changed = false
    if (out.none { it.role == "user" && it.turnId == t.turnId }) {
        // In time order, and never after its own reply when that landed first.
        val spot = listOf(out.indexOfFirst { it.turnId == t.turnId }, out.indexOfFirst { it.ts > t.at })
            .filter { it >= 0 }.minOrNull() ?: out.size
        out.add(spot, ChatMessage("user", sentTurnText(t), ts = t.at, turnId = t.turnId))
        changed = true
    }
    fun live(m: ChatMessage) = m.turnId == t.turnId && m.role == "assistant" && !m.settled
    fun answer(m: ChatMessage) = m.turnId == t.turnId && m.role != "user" && !live(m) && !isUnknownRow(m, t.turnId)
    fun after() = out.indexOfFirst { it.role == "user" && it.turnId == t.turnId } + 1
    when (t.state) {
        "done" -> if (out.any(::answer)) {
            if (out.removeAll(::live)) changed = true
        } else {
            val ts = if (t.doneAt > 0) t.doneAt else t.at + 1
            val row = when {
                t.error.isNotBlank() -> ChatMessage("error", t.error, ts = ts, turnId = t.turnId)
                t.reply.isNotBlank() -> ChatMessage("assistant", t.reply, ts = ts, turnId = t.turnId, settled = true, messageID = t.messageID)
                else -> null
            }
            if (out.removeAll { isUnknownRow(it, t.turnId) }) changed = true
            val spot = out.indexOfFirst(::live)
            if (spot >= 0) { out.removeAt(spot); changed = true }
            if (row != null) { out.add(if (spot >= 0) spot else after(), row); changed = true }
        }
        "running" -> if (followed && out.none { it.turnId == t.turnId && it.role != "user" }) {
            out.add(after(), ChatMessage("assistant", "…", ts = t.at + 1, turnId = t.turnId))
            changed = true
        }
        else -> if (out.removeAll(::live)) changed = true
    }
    return if (changed) out else null
}

/** Pure: the phone chat another client's turn belongs in, or null to leave it out. A new chat is only made for
 *  one started on the web; a chat deleted on the phone is never brought back. */
internal fun sentTurnChatId(t: SentTurn, chats: List<ChatSession>, deleted: Set<String>): String? {
    chats.firstOrNull { it.id == t.chatId }?.let { return it.id }
    if (t.sessionID.isNotBlank()) {
        chats.firstOrNull { it.remoteIdsByBackend[t.backend] == t.sessionID || (it.backend == t.backend && it.remoteId == t.sessionID) }
            ?.let { return it.id }
        if (t.sessionID in deleted) return null
    }
    return t.chatId.takeIf { it.startsWith("web-") }
}

/** Pure: where the next pull starts: just before the oldest reply still running, so it is asked about again. */
internal fun sentTurnCursor(since: Long, turns: List<SentTurn>): Long =
    turns.filter { it.state == "running" }.minOfOrNull { it.at }?.let { it - 1 }
        ?: maxOf(since, turns.maxOfOrNull { it.at } ?: since)

/** Brings other clients' messages into the phone's chats: on the live link's nudge, on a message the open
 *  chat's stream announces, when the app comes forward, on a manual refresh and with the periodic inbox
 *  pull. Blocking: call off the main thread. */
internal object SentTurnSync {
    data class Applied(val chatId: String, val turnId: String, val running: Boolean)

    /** The app, while alive, redraws what changed and follows replies still running. */
    @Volatile var onApplied: ((List<Applied>) -> Unit)? = null
    private val lock = Any()

    // The name predates the other clients; kept so the cursor survives the update.
    private const val STORE = "webTurns"

    /** This install's own name, sent with every message so the server never hands it back. */
    fun clientId(ctx: Context): String = synchronized(STORE) {
        val kept = ctx.getSharedPreferences(STORE, Context.MODE_PRIVATE)
        kept.getString("client", "").orEmpty().ifBlank {
            ("phone-" + java.util.UUID.randomUUID()).also { kept.edit().putString("client", it).commit() }
        }
    }

    fun pull(ctx: Context) = synchronized(lock) {
        val prefs = Prefs(ctx)
        if (prefs.token().isBlank()) return
        val kept = ctx.getSharedPreferences(STORE, Context.MODE_PRIVATE)
        val since = kept.getLong("since", 0L)
        val turns = try { OpencodeApi.fetchSentTurns(prefs.serverUrl(), prefs.token(), since, clientId(ctx)) } catch (_: Exception) { return }
        if (turns.isEmpty()) return
        // Finished turns taken once: removing one on the phone afterwards keeps it removed.
        val seen = kept.getString("seen", "").orEmpty().split(' ').filter { it.isNotBlank() }.toMutableList()
        val store = ChatStore(ctx)
        val applied = mutableListOf<Applied>()
        for (t in turns) {
            if (t.turnId in seen) continue
            val chat = sentTurnChatId(t, store.list(), store.tombstones())
                ?.takeUnless { t.state == "cancelled" && store.get(it) == null }
            if (chat != null) {
                if (store.get(chat) == null) store.ensure(chat, t.title.ifBlank { "new chat" }, t.backend, prefs.defaultModel(Prefs.cannonBackend(t.backend)))
                if (store.applySentTurn(chat, t, followed = chat == t.chatId)) {
                    applied += Applied(chat, t.turnId, t.state == "running" && chat == t.chatId)
                    // An alarm asked for in a web chat arms here, as one in a delivery does.
                    if (t.reply.isNotBlank()) try { WakeAlarm.armFromText(ctx, t.reply) } catch (_: Exception) {}
                }
            }
            if (t.state != "running") seen += t.turnId
        }
        kept.edit().putString("seen", seen.takeLast(400).joinToString(" ")).putLong("since", sentTurnCursor(since, turns)).apply()
        if (applied.isNotEmpty()) {
            try { store.flushNow() } catch (_: Exception) {}
            try { onApplied?.invoke(applied) } catch (_: Exception) {}
        }
    }
}
