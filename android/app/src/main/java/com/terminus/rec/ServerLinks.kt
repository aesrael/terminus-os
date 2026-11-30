package com.terminus.rec

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** Which links lead to this phone's server. The password, a link token and the client label go only there:
 *  content can name any site, so a path that looks like the server's proves nothing. */
object ServerLinks {
    /** The configured server address; set at app start ([TerminusApp]). Blank: only Tailscale addresses count. */
    @Volatile var configured: () -> String = { "" }

    fun isOwn(url: String): Boolean = isOwn(url, configured())

    /** Pure: the host is the configured server's, or a Tailscale address (the gallery's links use that one). */
    fun isOwn(url: String, server: String): Boolean {
        // Parsers disagree about backslashes, so which host such a link reaches isn't certain.
        if ('\\' in url) return false
        val host = hostOf(url) ?: return false
        if (host == hostOf(server)) return true
        if (OpencodeApi.LAN_FALLBACK_ENABLED && host == hostOf(OpencodeApi.LAN_BASE)) return true
        return isTailscale(host)
    }

    /** The host as the HTTP client will dial it; null for anything that isn't http or https. */
    private fun hostOf(url: String): String? = url.trim().toHttpUrlOrNull()?.host

    /** 100.64.0.0/10, written plainly: a leading zero can be read as octal and reach somewhere else. */
    private fun isTailscale(host: String): Boolean {
        val parts = host.split('.')
        val n = parts.map { p -> p.toIntOrNull()?.takeIf { it in 0..255 && it.toString() == p } ?: return false }
        return n.size == 4 && n[0] == 100 && n[1] in 64..127
    }
}
