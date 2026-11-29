package com.terminus.rec

import org.junit.Assert.*
import org.junit.Test

class WorkerCardTest {
    @Test fun parsesTranscriptAndStatus() {
        val o = WorkerCard.parse("""{"status":"running","steps":[{"kind":"text","text":"hello"}]}""")
        assertEquals("running", o.getString("status"))
        assertEquals("Running · 1 step", WorkerCard.statusText("running", 1))
        assertEquals("Failed · 2 steps", WorkerCard.statusText("failed", 2))
    }
    @Test fun trimsToByteLimitAndHexRoundTrips() {
        val long = "x".repeat(500)
        val json = """{"status":"done","steps":[{"kind":"text","text":"$long"},{"kind":"text","text":"$long"},{"kind":"text","text":"$long"},{"kind":"text","text":"$long"}]}"""
        val trimmed = WorkerCard.trim(json, 220)
        assertTrue(trimmed.toByteArray().size <= 220)
        assertEquals(trimmed, WorkerCard.unhex(WorkerCard.hex(trimmed.toByteArray()))!!.toString(Charsets.UTF_8))
    }
    @Test fun freezesOnlyThatWorkersLinkInsideADelivery() {
        val id = "dlg-20261128-000000-0001"
        val other = "dlg-20261128-000000-0002"
        val text = "Worker started\n[haiku · [x]](terminus://worker?id=$other)\n[haiku · t](terminus://worker?id=$id)"
        assertEquals(listOf(id), WorkerCard.liveIds("[haiku · t](terminus://worker?id=$id)"))
        val done = """{"worker":"haiku","label":"web [1]","status":"done","steps":[{"kind":"text","text":"**ok**"}]}"""
        val out = WorkerCard.frozenText(text, id, done)
        assertTrue(out, out.startsWith("Worker started\n"))
        assertTrue(out, out.contains("[haiku · web 1](terminus://worker#f="))
        assertTrue(out, out.contains("terminus://worker?id=$other"))
        assertTrue(!out.contains("terminus://worker?id=$id"))
        assertEquals(text, WorkerCard.frozenText(text, "dlg-20261128-000000-0009", done))
    }
    @Test fun stepsReadLikeTheThread() {
        val o = WorkerCard.parse("""{"steps":[{"kind":"text","text":"**bold**"},{"kind":"tool","title":"ls <x>","body":"a<b","ok":false}]}""")
        val html = WorkerCard.stepsHtml(o)
        assertTrue(html, html.contains("<b>bold</b>"))
        assertTrue(html, html.contains("<details class='wktool wkbad'><summary>ls &lt;x&gt;</summary><pre>a&lt;b</pre></details>"))
    }
    @Test fun finishedCardOpensWithItsSteps() {
        val id = "dlg-20261128-000000-0001"
        val done = """{"worker":"haiku","label":"t","status":"done","steps":[{"kind":"text","text":"**ok**"}]}"""
        val html = ChatMarkdown.bodyHtml(WorkerCard.frozenText("[haiku · t](terminus://worker?id=$id)", id, done))
        assertTrue(html, html.contains("wkcard wkclosed"))
        assertTrue(html, html.contains("Done · 1 step"))
        assertTrue(html, html.contains("<b>ok</b>"))
        assertTrue(html, !html.contains("data-f="))
    }
}
