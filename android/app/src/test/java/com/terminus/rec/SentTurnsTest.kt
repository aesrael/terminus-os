package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SentTurnsTest {
    private val turn = SentTurn("c1", "t1", "claude", "s1", "Garden", "hello", emptyList(), 100L, "running")
    private val old = listOf(ChatMessage("user", "a", ts = 10, turnId = "t0"), ChatMessage("assistant", "b", ts = 20, turnId = "t0", settled = true))
    private fun shape(rows: List<ChatMessage>?) = rows?.map { "${it.role}:${it.text}:${it.settled}" }

    @Test fun parsesTheServerList() {
        val got = parseSentTurns("""{"turns":[{"chatId":"c1","turnId":"t1","backend":"claude","sessionID":"s1","title":"","text":"hi","files":["a.png"],"at":5,"state":"done","reply":"yo","doneAt":9},{"turnId":"x"}]}""")
        assertEquals(1, got.size)
        assertEquals("hi\n📎 a.png", sentTurnText(got[0]))
        assertEquals("yo", got[0].reply)
    }

    @Test fun aRunningTurnAddsTheMessageAndAPlaceholderThenSettlesInPlace() {
        val running = mergeSentTurn(old, turn)!!
        assertEquals(listOf("user:hello:false", "assistant:…:false"), shape(running)!!.drop(2))
        assertNull(mergeSentTurn(running, turn))
        val done = mergeSentTurn(running, turn.copy(state = "done", reply = "hi back", doneAt = 200))!!
        assertEquals(listOf("user:hello:false", "assistant:hi back:true"), shape(done)!!.drop(2))
        assertNull(mergeSentTurn(done, turn.copy(state = "done", reply = "hi back")))
    }

    @Test fun aReplyThatLandedFirstKeepsOneCopyWithTheMessageAboveIt() {
        val rows = old + ChatMessage("assistant", "hi back", ts = 200, turnId = "t1", settled = true)
        val merged = mergeSentTurn(rows, turn.copy(state = "done", reply = "hi back"))!!
        assertEquals(listOf("user:hello:false", "assistant:hi back:true"), shape(merged)!!.drop(2))
    }

    @Test fun anOlderTurnGoesInTimeOrder() {
        val rows = old + ChatMessage("user", "later", ts = 500, turnId = "t2")
        val merged = mergeSentTurn(rows, turn.copy(state = "done", reply = "r"))!!
        assertEquals(listOf("a", "b", "hello", "r", "later"), merged.map { it.text })
    }

    @Test fun failedStoppedAndUnfollowedTurns() {
        assertEquals("error", mergeSentTurn(old, turn.copy(state = "done", error = "limit"))!!.last().role)
        val running = mergeSentTurn(old, turn)!!
        assertEquals("hello", mergeSentTurn(running, turn.copy(state = "none"))!!.last().text)
        assertEquals("hello", mergeSentTurn(old, turn, followed = false)!!.last().text)
    }

    @Test fun aWithdrawnMessageGoesUnlessItWasAnswered() {
        val running = mergeSentTurn(old, turn)!!
        assertEquals(shape(old), shape(mergeSentTurn(running, turn.copy(state = "cancelled"))))
        assertNull(mergeSentTurn(old, turn.copy(state = "cancelled")))
        val done = mergeSentTurn(running, turn.copy(state = "done", reply = "r"))!!
        assertNull(mergeSentTurn(done, turn.copy(state = "cancelled")))
    }

    @Test fun picksTheChatAndNeverRevivesADeletedOne() {
        val chat = ChatSession("s-1", "x", 0, backend = "claude", model = "", remoteId = "s1")
        assertEquals("s-1", sentTurnChatId(turn.copy(chatId = "web-claude-s1"), listOf(chat), emptySet()))
        assertNull(sentTurnChatId(turn.copy(chatId = "web-claude-s1"), emptyList(), setOf("s1")))
        assertEquals("web-abc", sentTurnChatId(turn.copy(chatId = "web-abc", sessionID = "s9"), emptyList(), emptySet()))
        assertNull(sentTurnChatId(turn.copy(chatId = "s-deleted", sessionID = "s9"), emptyList(), emptySet()))
    }

    @Test fun theCursorWaitsForRunningReplies() {
        assertEquals(99L, sentTurnCursor(0, listOf(turn, turn.copy(turnId = "t2", at = 300, state = "done"))))
        assertEquals(300L, sentTurnCursor(0, listOf(turn.copy(at = 300, state = "done"))))
        assertEquals(50L, sentTurnCursor(50, emptyList()))
    }
}
