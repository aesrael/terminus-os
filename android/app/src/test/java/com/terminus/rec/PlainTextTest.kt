package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlainTextTest {
    @Test fun `a Mac file link shows its label, web links stay links`() {
        val html = ChatMarkdown.bodyHtml("- Library. [schedule](file:///Users/x/jobs.json) and [mail](https://example.com/a)")
        assertFalse(html, html.contains("file:") || html.contains("[schedule]"))
        assertTrue(html, html.contains("Library. schedule and <a href=\"https://example.com/a\">mail</a>"))
    }

    @Test fun `a notification reads as plain text`() {
        val md = "Heads-up\n2 things.\n\n### Needs attention\n- **Library** · 1 Dec: due. [open](https://a.b/c) `x`"
        assertEquals("Heads-up 2 things. Needs attention · Library · 1 Dec: due. open x", ChatNotify.plainNotice(md))
    }
}
