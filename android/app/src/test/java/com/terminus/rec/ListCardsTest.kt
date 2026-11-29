package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ListCardsTest {
    private val now = 1_800_000_000_000L
    private val body = "Heads-up\n2 things need attention; **Library** is due 1 Dec.\n\n### Needs attention\n- a\n- b\n\n### Coming up\n- c"
    private fun card(extra: String) = """{"type":"briefing","title":"Heads up"$extra}"""

    @Test fun `a delivery stands out only when it asks to, is unread and is fresh`() {
        val c = ListCards.of(card(""","list":"top""""), body, 1, now - 3_600_000, now)
        assertNotNull(c)
        assertEquals("top", c!!.mode)
        assertEquals("2 things need attention; Library is due 1 Dec.", c.summary)
        assertEquals("Needs attention 2 · Coming up 1", c.detail)
        assertNull(ListCards.of(card(""), body, 1, now, now))
        assertNull(ListCards.of(card(""","list":"top""""), body, 0, now, now))
        assertNull(ListCards.of(card(""","list":"top""""), body, 1, now - 25 * 3_600_000L, now))
        assertNotNull(ListCards.of(card(""","list":"row","hours":48"""), body, 1, now - 25 * 3_600_000L, now))
        assertNull(ListCards.of("", body, 1, now, now))
    }

    @Test fun `the sender's detail and button win, and a table-first body still gets a summary`() {
        val c = ListCards.of(card(""","list":"row","detail":"mine","button":"Review""""),
            "Trading week\n## Week\n\n| a |\n|---|\n\n**This week:** 2 trades", 1, now, now)!!
        assertEquals("mine", c.detail)
        assertEquals("Review", c.button)
        assertEquals("This week: 2 trades", c.summary)
    }

    @Test fun `a delivery title above a heading is not the summary`() {
        val c = ListCards.of("""{"type":"briefing","title":"Good morning","list":"top"}""",
            "Morning brief\n# Sat 28 Nov\nMild and showery.", 1, now, now)!!
        assertEquals("Mild and showery.", c.summary)
    }

    @Test fun `top cards order by priority then time, three at most`() {
        fun item(ts: Long, high: Boolean = false, mode: String = "top") = ListCards.Item(mode, "", "", "", "", "slate", "info", ts, high)
        val got = ListCards.topOrder(listOf("a" to item(1), "b" to item(5), "c" to item(2, true), "d" to item(9, mode = "row"), "e" to item(3)))
        assertEquals(listOf("c", "b", "e"), got.map { it.first })
    }

    @Test fun `every icon becomes path data`() {
        for (name in RichCard.ICONS.keys) assertTrue(name, ListCards.iconPath(name).trim().startsWith("M"))
    }
}

class CardContentTest {
    private val heads = """{"type":"briefing","title":"Heads-up"}"""

    @Test fun `a card keeps every line of its body, nothing is dropped for layout`() {
        val c = RichCard.parse(heads)!!
        val l = RichCard.layout(c, "Heads-up\n2 things.\n\n### Needs attention\n- a\n- b\n\nMoney: x")
        val all = (listOf(l.summary, l.intro) + l.groups.map { it.second }).joinToString("\n")
        for (w in listOf("2 things.", "- a", "- b", "Money: x")) assertTrue(w, all.contains(w))
    }

    @Test fun `the morning brief keeps its money line in the list card and the notification`() {
        val body = "# 🌅 Thu 29 Oct\nMild and showery; standup at 09:00.\n\n**Money:** Renew the pass today"
        val card = """{"type":"briefing","title":"Morning brief","list":"top"}"""
        assertEquals("Mild and showery; standup at 09:00. · 💷 Renew the pass today", ListCards.of(card, body, 1, 1L, 2L)!!.summary)
        assertEquals("Mild and showery; standup at 09:00. · 💷 Renew the pass today", RichCard.notificationText(card, body))
        assertEquals("Plain day.", RichCard.notificationText(heads, "Plain day."))
    }
}
