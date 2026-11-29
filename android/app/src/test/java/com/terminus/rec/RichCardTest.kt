package com.terminus.rec

import org.junit.Assert.*
import org.junit.Test

class RichCardTest {
    private val card = """{"type":"briefing","title":"Heads up","icon":"bell","accent":"amber"}"""
    private val text = "Heads-up\nTwo things need attention; the library return on **Tue 1 Dec** is most pressing.\n\n" +
        "### ⚠️ Needs attention\n- **Library return** · Tue 1 Dec 09:00, no renewal yet. [source](https://example.com/x)\n" +
        "- **Plant order** · 24 Nov, outcome unknown.\n\n### Next steps\n- Renew the book today.\n"

    @Test fun `parse fills defaults by type and drops unknown values`() {
        val c = RichCard.parse("""{"type":"reminder","icon":"skull","accent":"neon","priority":"urgent","actions":[{"label":"Go","url":"javascript:x"},{"label":"Ask","prompt":"what now?"}]}""")!!
        assertEquals("clock", c.icon)
        assertEquals("blue", c.accent)
        assertEquals("normal", c.priority)
        assertEquals(listOf(RichCard.Action("Ask", prompt = "what now?")), c.actions)
        assertNull(RichCard.parse(""))
        assertNull(RichCard.parse("""{"title":"no type"}"""))
        assertNull(RichCard.parse("not json"))
    }

    @Test fun `layout drops the delivery title and splits summary and groups`() {
        val l = RichCard.layout(RichCard.parse(card)!!, text)
        assertEquals("Two things need attention; the library return on **Tue 1 Dec** is most pressing.", l.summary)
        assertEquals(listOf("Needs attention", "Next steps"), l.groups.map { it.first })
        assertTrue(l.groups[0].second.startsWith("- **Library return**"))
        assertEquals("", l.intro)
    }

    @Test fun `a leading h1 becomes the meta and a list never becomes the summary`() {
        val l = RichCard.layout(RichCard.parse("""{"type":"notice","title":"Brief"}""")!!, "# 🌅 Fri 27 Nov\n- a\n- b\n## Later\n- c")
        assertEquals("Fri 27 Nov", l.meta)
        assertEquals("", l.summary)
        assertEquals("- a\n- b", l.intro)
        assertEquals(listOf("Later" to "- c"), l.groups)
    }

    @Test fun `thread draws the card from the same text, and plain messages stay plain`() {
        val html = ChatMarkdown.rowHtml(ChatMessage("assistant", text, settled = true, card = card), 3, chatId = "schedule:heads-up")
        assertTrue(html.contains("class='row assistant rcard acc-amber pri-normal"))
        assertTrue(html.contains("<span class='rclab'>Heads up</span>"))
        assertTrue(html.contains("<div class='rcglab'>Needs attention</div>"))
        assertFalse("delivery title line is not repeated", html.contains(">Heads-up<"))
        val plain = ChatMarkdown.rowHtml(ChatMessage("assistant", text, settled = true), 3, chatId = "x")
        assertFalse(plain.contains("rcard"))
    }

    @Test fun `card text is escaped and actions are safe links`() {
        val c = """{"type":"notice","title":"<b>x</b>","actions":[{"label":"Ask <i>","prompt":"next step?"}]}"""
        val html = ChatMarkdown.rowHtml(ChatMessage("assistant", "hello", settled = true, card = c), 0, chatId = "x")
        assertFalse(html.contains("<b>x</b>"))
        assertTrue(html.contains("terminus://prompt?text=next%20step%3F"))
        assertFalse(html.contains("<i>"))
    }

    @Test fun `preview and notification read the summary`() {
        assertEquals("Heads up · Two things need attention; the library return on Tue 1 Dec is most pressing.", RichCard.preview(card, text))
        assertEquals("Two things need attention; the library return on Tue 1 Dec is most pressing.", RichCard.notificationText(card, text.substringAfter("\n")))
        assertNull(RichCard.preview("", text))
    }
}
