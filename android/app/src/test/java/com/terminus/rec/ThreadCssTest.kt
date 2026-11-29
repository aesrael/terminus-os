package com.terminus.rec

import org.junit.Assert.*
import org.junit.Test

class ThreadCssTest {
    private val messages = listOf(
        ChatMessage("user", "hi", ts = 1_793_610_000_000L),
        ChatMessage("assistant", "**hello**\n\n- one", ts = 1_793_610_060_000L, turnId = "t1", settled = true),
        ChatMessage("error", "boom", ts = 1_793_610_120_000L),
    )

    @Test fun `the page's only style block is threadCss, light and dark`() {
        for (dark in listOf(false, true)) {
            val css = ChatMarkdown.threadCss(dark)
            val page = ChatMarkdown.threadHtml("t", "m", messages, dark = dark, chatId = "c1")
            val head = "<html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>"
            assertTrue(page.startsWith(head + css + "</style></head><body>"))
            assertEquals(1, page.split("<style>").size - 1)
        }
    }

    @Test fun `light and dark differ and keep their page colours`() {
        assertTrue(ChatMarkdown.threadCss(false).contains("background:#F5F1E6;color:#262220"))
        assertTrue(ChatMarkdown.threadCss(true).contains("background:#1A1712;color:#ECE7DA"))
        assertNotEquals(ChatMarkdown.threadCss(false), ChatMarkdown.threadCss(true))
    }
}
