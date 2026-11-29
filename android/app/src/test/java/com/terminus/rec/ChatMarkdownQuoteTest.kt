package com.terminus.rec

import org.junit.Assert.*
import org.junit.Test

class ChatMarkdownQuoteTest {
    /** Every tag's attributes, with quoted values removed: nothing a sender wrote may be left over. */
    private fun bare(html: String) = Regex("<[a-z][^>]*>").findAll(html)
        .joinToString(" ") { it.value.replace(Regex("\"[^\"]*\"|'[^']*'"), "") }

    @Test fun quotesInLinksCannotAddAttributes() {
        listOf(
            "[x](https://a.example/\" onmouseover=\"alert(1))",
            "see https://a.example/\"onmouseover=alert(1)//",
            "![y\" onload=\"z](https://a.example/i.png\"onerror=alert(1))",
            "[image:https://a.example/\" onerror=\"alert(1)]",
            "`https://a.example/\"onclick=alert(1)`",
            "[w](terminus://worker?id=' onclick='alert(1))",
            "terminus://x\"onclick=alert(1)",
        ).forEach { src ->
            val tags = bare(ChatMarkdown.bodyHtml(src))
            assertFalse("$src -> $tags", Regex("\\son[a-z]+=").containsMatchIn(tags))
        }
    }

    @Test fun quotesInTextAreUnchanged() {
        assertEquals("<p style='margin:4px 0'>he said \"<b>go</b>\"</p>", ChatMarkdown.bodyHtml("he said \"**go**\""))
        assertTrue(ChatMarkdown.bodyHtml("\"see https://a.example/p\"").contains("href=\"https://a.example/p\""))
    }
}
