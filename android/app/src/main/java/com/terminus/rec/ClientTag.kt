package com.terminus.rec

import android.app.Application
import android.content.Context
import android.os.Build
import okhttp3.Request
import java.net.URLConnection

/** Hands the app's context to [ClientTag] and [ServerLinks]; nothing is read at start. */
class TerminusApp : Application() {
    override fun onCreate() {
        super.onCreate()
        ClientTag.context = this
        val prefs = lazy { Prefs(this) }
        ServerLinks.configured = { prefs.value.serverUrl() }
    }
}

/** What this phone says about itself on every request to the server (server clients.ts). A label, never a
 *  credential, and never sent anywhere else. */
object ClientTag {
    const val HEADER = "X-Terminus-Client"
    @Volatile var context: Context? = null
    @Volatile private var known = ""

    /** Built on first use, off the start-up path, then kept. */
    fun value(): String = known.ifEmpty {
        val id = context?.let { SentTurnSync.clientId(it) }
        of(BuildConfig.VERSION_CODE, id, Build.MODEL).also { if (id != null) known = it }
    }

    /** Pure. The model is cut to what a header and the server accept. */
    fun of(version: Int, id: String?, model: String?): String {
        val name = model.orEmpty().replace(Regex("[^A-Za-z0-9 ._()+-]"), "").trim().take(48).trim()
        return "type=android; version=$version" +
            (if (id.isNullOrBlank()) "" else "; id=$id") +
            (if (name.isEmpty()) "" else "; name=$name")
    }

    /** One session as the server reports it (/api/defaults `activeSessions`). */
    data class Session(val type: String, val name: String)

    /** "Example Phone 3, Firefox on Linux ×2": who is on the server now, each name once. */
    fun activeLine(sessions: List<Session>): String = sessions
        .groupingBy { s -> s.name.ifBlank { if (s.type == "android") "Phone" else if (s.type == "web") "Browser" else s.type } }
        .eachCount()
        .entries.joinToString(", ") { (name, n) -> if (n > 1) "$name ×$n" else name }
}

fun Request.Builder.tagged(): Request.Builder = header(ClientTag.HEADER, ClientTag.value())

fun URLConnection.tagged() = setRequestProperty(ClientTag.HEADER, ClientTag.value())
