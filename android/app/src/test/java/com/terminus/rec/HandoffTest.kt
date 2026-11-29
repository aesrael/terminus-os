package com.terminus.rec

import org.junit.Assert.*
import org.junit.Test

class HandoffTest {
    private val packet = "<terminus-handoff from=\"Claude\" chat=\"Map work\">\nYou are taking over…\n\n" +
        "## Summary of the earlier conversation (Claude's own compaction)\nS\n\n" +
        "## Files changed recently\n- /a.kt\n- /b.kt\n\n" +
        "## Recent conversation since that summary (oldest first)\n### User\nq\n\n### Claude\na\n\n### User\nq2\n\n</terminus-handoff>"

    private fun chat(vararg m: ChatMessage, from: String = "src", err: String = "") =
        ChatSession("d", "Map work · Codex", 0L, "codex", "", handoffFrom = from, handoffError = err, messages = m.toMutableList())

    @Test fun `state follows the seed turn`() {
        assertEquals(Handoff.State.NONE, Handoff.state(chat(from = "")))
        assertEquals(Handoff.State.FETCHING, Handoff.state(chat(ChatMessage("system", "Continued from x"))))
        assertEquals(Handoff.State.FAILED, Handoff.state(chat(err = "no_session")))
        val seed = ChatMessage("user", packet, turnId = "t1")
        assertEquals(Handoff.State.SEEDING, Handoff.state(chat(seed, ChatMessage("assistant", "…", turnId = "t1"))))
        assertEquals(Handoff.State.READY, Handoff.state(chat(seed, ChatMessage("assistant", "Got it. Next: ship.", turnId = "t1", settled = true))))
        assertEquals(Handoff.State.FAILED, Handoff.state(chat(seed.copy(sendFailed = true, failError = "quota"))))
        assertEquals(Handoff.State.FAILED, Handoff.state(chat(seed, ChatMessage("error", "boom", turnId = "t1"))))
    }

    @Test fun `card reads what the packet carries`() {
        val i = Handoff.describe(packet)
        assertEquals("Claude", i.from)
        assertEquals("Map work", i.chat)
        assertEquals("summary", i.summary)
        assertEquals(3, i.messages)
        assertEquals(2, i.files)
        assertEquals("summary · 3 recent messages · 2 files · ~${(packet.length + 3) / 4} tokens", Handoff.subline(i))
        assertEquals("retained messages", Handoff.describe("<terminus-handoff from=\"Codex\" chat=\"x\">\n## Earlier conversation (Codex keeps…)\n").summary)
    }

    @Test fun `seed row renders as a card, not the raw packet`() {
        val html = ChatMarkdown.rowHtml(ChatMessage("user", packet, turnId = "t1"), 0, chatId = "d")
        assertTrue(html.contains("class='row user handoff"))
        assertTrue(html.contains("Context from <b>Map work</b> · Claude"))
        assertTrue(html.contains("<details class='hodet'>"))
        assertFalse(html.contains("<div class='ubody'>"))
    }

    @Test fun `list preview while setting up and after`() {
        assertEquals(Handoff.SETTING_UP, Handoff.preview(Handoff.State.FETCHING, chat()))
        assertEquals("Context setup failed · open to retry", Handoff.preview(Handoff.State.FAILED, chat()))
        assertEquals("Context from Map work", Handoff.preview(Handoff.State.READY, chat(ChatMessage("user", packet, turnId = "t1"))))
        assertNull(Handoff.preview(Handoff.State.NONE, chat(ChatMessage("user", "hi"))))
        assertEquals("Long title · Codex", Handoff.destTitle("Long title", "Codex"))
    }
}
