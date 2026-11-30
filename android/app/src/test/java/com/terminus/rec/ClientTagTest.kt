package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Test

class ClientTagTest {
    @Test fun theLabelNamesTypeVersionInstallAndModel() {
        assertEquals("type=android; version=42; id=phone-example1; name=Example Phone 3", ClientTag.of(42, "phone-example1", "Example Phone 3"))
        assertEquals("type=android; version=42", ClientTag.of(42, null, null))
        // Characters a header can't carry are dropped.
        assertEquals("type=android; version=42; name=Exmple X", ClientTag.of(42, "", "Exämple; X\n"))
    }

    @Test fun activeSessionsReadAsNamesWithRepeatsCounted() {
        val sessions = listOf("android" to "Example Phone 3", "web" to "Firefox on Linux", "web" to "Firefox on Linux", "web" to "")
            .map { ClientTag.Session(it.first, it.second) }
        assertEquals("Example Phone 3, Firefox on Linux ×2, Browser", ClientTag.activeLine(sessions))
        assertEquals("", ClientTag.activeLine(emptyList()))
    }

    @Test fun defaultsReplyCarriesTheActiveSessions() {
        val d = parseDefaults("""{"activeSessions":[{"type":"web","name":"Firefox on Linux"}]}""")
        assertEquals(listOf(ClientTag.Session("web", "Firefox on Linux")), d.activeSessions)
        assertEquals(emptyList<ClientTag.Session>(), parseDefaults("{}").activeSessions)
    }
}
