package com.terminus.rec

/** Continue in… (pure parts, unit-tested). A destination chat is seeded by one turn whose text is the
 *  server-built packet (server handoff.ts): `<terminus-handoff from="Claude" chat="…">…</terminus-handoff>`.
 *  The destination model really processes it, so the context lives in that backend's own history. This file
 *  derives the chat's set-up state from its rows (nothing extra to keep in sync), and renders the packet as a
 *  compact card instead of a wall of text. */
internal object Handoff {
    enum class State { NONE, FETCHING, SEEDING, READY, FAILED }

    const val SETTING_UP = "Setting up context…"

    fun isPacket(text: String): Boolean = text.startsWith("<terminus-handoff")

    /** Where a destination chat stands. FETCHING = the packet is being built; SEEDING = sent, the reply is
     *  pending; FAILED = either step failed (source untouched); READY = a normal chat now. */
    fun state(s: ChatSession): State {
        if (s.handoffFrom.isBlank()) return State.NONE
        val seed = s.messages.firstOrNull { it.role == "user" && isPacket(it.text) }
            ?: return if (s.handoffError.isNotBlank()) State.FAILED else State.FETCHING
        if (seed.sendFailed && !Outbox.isWaiting(seed.failError)) return State.FAILED
        val turn = seed.turnId
        if (turn.isNotBlank() && s.messages.any { it.role == "error" && it.turnId == turn }) return State.FAILED
        val reply = s.messages.lastOrNull { it.role == "assistant" && turn.isNotBlank() && it.turnId == turn }
        return if (reply != null && reply.settled && reply.text.isNotBlank() && reply.text != "…") State.READY else State.SEEDING
    }

    data class Info(val from: String, val chat: String, val summary: String, val messages: Int, val files: Int, val tokens: Int)

    /** What a packet carries, read back from its own headings (no separate record to drift). */
    fun describe(packet: String): Info {
        val from = Regex("""<terminus-handoff from="([^"]*)"""").find(packet)?.groupValues?.get(1).orEmpty()
        val chat = Regex("""chat="([^"]*)"""").find(packet)?.groupValues?.get(1).orEmpty()
        val summary = when {
            packet.contains("\n## Summary of the earlier conversation") -> "summary"
            packet.contains("\n## Earlier conversation (") -> "retained messages"
            else -> ""
        }
        val recent = packet.substringAfter("\n## Recent conversation", "")
        val messages = Regex("""(?m)^### """).findAll(recent).count()
        val files = packet.substringAfter("\n## Files changed recently\n", "").substringBefore("\n## ").lines().count { it.startsWith("- ") }
        return Info(from, chat, summary, messages, files, (packet.length + 3) / 4)
    }

    /** One line under the card: what was handed over. */
    fun subline(i: Info): String = listOfNotNull(
        i.summary.ifBlank { null },
        if (i.messages > 0) "${i.messages} recent message${if (i.messages == 1) "" else "s"}" else null,
        if (i.files > 0) "${i.files} file${if (i.files == 1) "" else "s"}" else null,
        "~${i.tokens} tokens",
    ).joinToString(" · ")

    /** Chat-list line while setting up (null = show the normal preview). */
    fun preview(st: State, s: ChatSession): String? = when (st) {
        State.FETCHING, State.SEEDING -> SETTING_UP
        State.FAILED -> "Context setup failed · open to retry"
        State.READY, State.NONE -> s.messages.lastOrNull { it.role != "system" && it.role != "event" && it.role != "tool" }
            ?.takeIf { it.role == "user" && isPacket(it.text) }?.let { "Context from " + describe(it.text).chat.ifBlank { "another chat" } }
    }

    /** Title for a destination chat: the source's, marked with where it continues. */
    fun destTitle(sourceTitle: String, backendLabel: String): String =
        "${sourceTitle.ifBlank { "Chat" }.take(60)} · $backendLabel"
}
