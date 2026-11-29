package com.terminus.rec

/** Incognito chats. Picked from the new-chat menu (⋮ on an empty chat); the chat is marked in its title, every
 *  turn tells the agent to keep nothing (server incognito.ts), and when Terminus closes the chat is deleted here
 *  and on every backend session it used. A delete the Mac can't take right now is queued (Prefs) and retried
 *  on the next start. Terminus "closing" = the activity finishing, or a fresh process finding leftovers (the
 *  app was swiped away or killed); a rotation or a trip to the background keeps the chat. */
internal object Incognito {
    /** The chat the draft becomes on first send is incognito. */
    @Volatile var draft = false
    /** Leftovers are purged once per process: rotation recreates the activity, not the process. */
    @Volatile var purgedThisProcess = false

    const val MARK = "🕶"

    /** Pure (unit-tested): queue entries for one chat's backend sessions. Only its own backend gets the
     *  chatId (the server checks the chat is bound there); older bindings are deleted by session id alone. */
    fun owedEntries(chat: ChatStore.IncognitoChat): Set<String> =
        chat.remotes.map { (backend, rid) -> "$backend\t$rid\t" + (if (backend == chat.backend) chat.id else "") }.toSet()

    /** Pure: a failed delete that will never succeed (unsupported backend, bad id): stop retrying it. */
    fun permanent(message: String?): Boolean {
        val m = message ?: return false
        return Regex("""unsupported|unproven|bad session|backend_mismatch|invalid_request""", RegexOption.IGNORE_CASE).containsMatchIn(m)
    }
}

/** The ⋮ menu while a new chat is still a draft. */
internal fun MainActivity.draftMenuDialog() {
    showSelectSheet("New chat", listOf(
        SelectRow(
            "Incognito",
            "deleted when you close Terminus; the agent saves nothing from it",
            checked = Incognito.draft,
            action = {
                Incognito.draft = !Incognito.draft
                renderDraft()
            },
        ),
    ))
}

/** First send from an incognito draft: mark the new chat. */
internal fun MainActivity.applyDraftIncognito(id: String) {
    if (!Incognito.draft) return
    Incognito.draft = false
    try { chatStore.setIncognito(id, true) } catch (_: Exception) {}
}

/** Terminus is closing (or a new process found leftovers): delete every incognito chat now, server side in
 *  the background. */
internal fun MainActivity.purgeIncognito() {
    Incognito.draft = false
    val chats = try { chatStore.incognitoChats() } catch (_: Exception) { return }
    if (chats.isEmpty()) { flushIncognitoDeletes(); return }
    val owed = prefs.pendingIncognitoDeletes().toMutableSet()
    for (c in chats) {
        for (rid in c.remotes.values) try { chatStore.buryRemote(rid) } catch (_: Exception) {}
        owed.addAll(Incognito.owedEntries(c))
        try { chatStore.delete(c.id) } catch (_: Exception) {}
    }
    prefs.setPendingIncognitoDeletes(owed)
    flushIncognitoDeletes()
}

/** Send the owed server deletes; whatever fails for a transient reason stays queued. */
internal fun MainActivity.flushIncognitoDeletes() {
    val owed = prefs.pendingIncognitoDeletes()
    if (owed.isEmpty()) return
    val base = prefs.serverUrl()
    val token = prefs.token()
    if (base.isBlank()) return
    val appCtx = applicationContext
    Thread {
        val settled = mutableSetOf<String>()
        for (e in owed) {
            val parts = e.split('\t')
            val backend = parts.getOrElse(0) { "" }
            val rid = parts.getOrElse(1) { "" }
            val cid = parts.getOrElse(2) { "" }
            if (rid.isBlank()) { settled.add(e); continue }
            try {
                OpencodeApi.deleteSession(base, token, rid, backend.ifBlank { null }, cid.ifBlank { null })
                settled.add(e)
            } catch (x: Exception) {
                if (Incognito.permanent(x.message)) settled.add(e)
            }
        }
        if (settled.isNotEmpty()) Prefs(appCtx).let { p -> p.setPendingIncognitoDeletes(p.pendingIncognitoDeletes() - settled) }
    }.start()
}
