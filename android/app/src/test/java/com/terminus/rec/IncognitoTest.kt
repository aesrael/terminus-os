package com.terminus.rec

import org.junit.Assert.*
import org.junit.Test

class IncognitoTest {
    @Test fun `every bound backend session is owed a delete, chat id only on its own backend`() {
        val c = ChatStore.IncognitoChat("chat1", "claude", mapOf("claude" to "uuid-1", "codex" to "th-2"))
        val owed = Incognito.owedEntries(c)
        assertEquals(setOf("claude\tuuid-1\tchat1", "codex\tth-2\t"), owed)
        assertTrue(Incognito.owedEntries(ChatStore.IncognitoChat("c", "opencode", emptyMap())).isEmpty())
    }

    @Test fun `unsupported or invalid deletes stop retrying, network errors keep trying`() {
        assertTrue(Incognito.permanent("/api/session-delete: unsupported_operation"))
        assertTrue(Incognito.permanent("/api/session-delete: bad sessionID"))
        assertTrue(Incognito.permanent("/api/session-delete: backend_mismatch"))
        assertFalse(Incognito.permanent("failed to connect to /100.64.0.1"))
        assertFalse(Incognito.permanent("/api/session-delete: http 502"))
        assertFalse(Incognito.permanent(null))
    }

    @Test fun `incognito chats carry the mark in the title`() {
        assertEquals("🕶", Incognito.MARK)
    }
}
