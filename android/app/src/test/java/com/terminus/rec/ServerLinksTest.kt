package com.terminus.rec

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Credentials follow the host. A server-looking path on another site gets nothing. */
class ServerLinksTest {
    private val server = "https://mac.example.ts.net"
    private val before = ServerLinks.configured

    @Before fun configure() { ServerLinks.configured = { server } }
    @After fun restore() { ServerLinks.configured = before }

    @Test fun theConfiguredHostAndTailscaleAddressesAreTheServer() {
        for (u in listOf("$server/terminus/2026-01-02/a.png", "https://MAC.example.ts.net:8443/ops", "http://100.64.0.9:9009/terminus/a.png",
            "http://100.127.255.254/notes", "  $server/echo  ", "$server/terminus/a file.png")) assertTrue(u, ServerLinks.isOwn(u))
        assertTrue(ServerLinks.isOwn("http://192.168.1.9:9009/x", "http://192.168.1.9:9009"))
    }

    @Test fun noOtherHostIsTheServerWhateverItsPath() {
        for (u in listOf(
            "https://pictures.example.com/terminus/a.png", "https://pictures.example.com/notes/cat.png", "https://pictures.example.com/ops",
            "https://mac.example.ts.net.example.com/terminus/a.png", "https://mac.example.ts.net@pictures.example.com/echo",
            "https://pictures.example.com/?u=$server/terminus/a.png", "https://pictures.example.com\\@100.64.0.9/terminus/a.png",
            "http://100.63.0.1/terminus/a.png", "http://100.128.0.1/terminus/a.png", "http://0100.64.0.1/terminus/a.png",
            "http://100.64.0.1.example.com/terminus/a.png", "http://192.168.1.9/terminus/a.png",
            "ftp://mac.example.ts.net/terminus/a.png", "file:///terminus/a.png", "/terminus/a.png", "not a link", "",
        )) assertFalse(u, ServerLinks.isOwn(u))
        assertFalse(ServerLinks.isOwn("https://pictures.example.com/a.png", ""))
    }

    @Test fun noTokenIsAddedToAnotherSitesLink() {
        for (token in listOf("l1.abc.sig", "master")) for (u in listOf(
            "https://pictures.example.com/terminus/2026-01-02/a.png", "https://pictures.example.com/notes/cat.png", "https://pictures.example.com/ops",
        )) assertEquals(u, ChatMarkdown.withToken(u, token))
        val own = "$server/terminus/2026-01-02/a.png"
        assertEquals("$own?token=l1.abc.sig", ChatMarkdown.withToken(own, "l1.abc.sig"))
    }

    @Test fun aRenderedReplyCarriesNoTokenToAnotherSite() {
        val reply = "![cat](https://pictures.example.com/notes/cat.png)\n\nhttps://pictures.example.com/terminus/2026-01-02/a.png\n\n" +
            "[gallery](https://pictures.example.com/ops)"
        val html = ChatMarkdown.rowHtml(ChatMessage("assistant", reply, ts = 1L, settled = true), 0, "master")
        assertTrue(html.contains("pictures.example.com"))
        assertFalse(html.contains("token="))
    }
}
