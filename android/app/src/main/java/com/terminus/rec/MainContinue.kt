package com.terminus.rec

import android.view.View
import android.widget.TextView

/** Continue in… : carry a chat's working context into fresh native sessions on one or more backends.
 *
 *  Pick backends (chat ⋮ menu, or a chat's menu in the list) → one destination chat per backend appears in
 *  the list at once, marked "Setting up context…", and you stay where you are. In the background the Mac
 *  builds a packet from the SOURCE backend's own history (its compaction summary + the turns since, the
 *  agentbook, goal and changed files, within a token budget; server handoff.ts) and the app sends it as the
 *  destination's first turn, so that model reads it and it lands in that backend's own session. When the
 *  reply settles the chat is a normal chat and a notification says it is ready. A failure leaves the
 *  source untouched and the destination shows a Retry. The two chats link to each other.
 *  State is derived from the rows (Handoff.state), so it survives restarts with nothing extra to sync. */

internal fun MainActivity.chooseContinueIn(sourceId: String) {
    val source = chatStore.get(sourceId) ?: return
    if (source.remoteId.isBlank()) {
        toast(if (source.messages.none { it.role == "user" }) "Send a message first: there is nothing to continue yet"
            else "This chat has no session on the Mac yet, so there is nothing to hand over")
        return
    }
    if (isTurnActive(sourceId)) {
        toast("Wait for the current reply to finish, then continue")
        return
    }
    refreshBackends { catalog -> showContinueSheet(source, catalog) }
}

/** Multi-pick sheet: tap backends to tick them, then one button starts them all. */
private fun MainActivity.showContinueSheet(source: ChatSession, catalog: BackendCatalog) {
    val usable = { b: BackendInfo -> b.available && b.authenticated }
    val picked = linkedSetOf<String>()
    val sheet = com.google.android.material.bottomsheet.BottomSheetDialog(this, R.style.CreamBottomSheet)
    val v = layoutInflater.inflate(R.layout.sheet_simple_menu, null)
    sheet.setContentView(v)
    v.findViewById<TextView>(R.id.menuTitle).text = "Continue in…"
    val list: android.widget.ListView = v.findViewById(R.id.menuList)
    list.divider = null
    val rows = catalog.backends
    val go = TextView(this).apply {
        textSize = 16f
        gravity = android.view.Gravity.CENTER
        setPadding(24, 36, 24, 36)
        setTypeface(typeface, android.graphics.Typeface.BOLD)
    }
    fun refreshGo() {
        go.text = when (picked.size) {
            0 -> "Pick one or more"
            1 -> "Continue in " + backendDisplayName(picked.first())
            else -> "Continue in ${picked.size} backends"
        }
        go.alpha = if (picked.isEmpty()) 0.45f else 1f
    }
    val adapter = object : android.widget.ArrayAdapter<BackendInfo>(this, R.layout.item_select, rows) {
        override fun getView(pos: Int, convert: View?, parent: android.view.ViewGroup): View {
            val row = convert ?: layoutInflater.inflate(R.layout.item_select, parent, false)
            val b = getItem(pos) ?: return row
            row.findViewById<TextView>(R.id.selectName).text = b.label
            val sub = row.findViewById<TextView>(R.id.selectSub)
            sub.visibility = View.VISIBLE
            sub.text = when {
                !b.available -> "Unavailable on the Mac"
                !b.authenticated -> "Login required"
                b.id == source.backend -> "Fresh session, same backend"
                else -> shortModelLabel(prefs.defaultModel(b.id)).ifBlank { "Default model" }
            }
            row.findViewById<TextView>(R.id.selectCheck).visibility = if (picked.contains(b.id)) View.VISIBLE else View.GONE
            val icon: android.widget.ImageView = row.findViewById(R.id.selectIcon)
            icon.setImageResource(agentIcon(b.id)); icon.visibility = View.VISIBLE
            row.alpha = if (usable(b)) 1f else 0.45f
            return row
        }
    }
    list.addFooterView(go, null, true)
    list.adapter = adapter
    refreshGo()
    list.setOnItemClickListener { _, _, pos, _ ->
        if (pos >= rows.size) {
            if (picked.isEmpty()) return@setOnItemClickListener
            sheet.dismiss()
            startContinueIn(source.id, picked.toList())
            return@setOnItemClickListener
        }
        val b = rows[pos]
        if (!usable(b)) return@setOnItemClickListener
        if (!picked.remove(b.id)) picked.add(b.id)
        adapter.notifyDataSetChanged()
        refreshGo()
    }
    sheet.show()
}

/** Markdown link label: the title without characters that would break the link. */
private fun linkLabel(s: String): String = s.replace(Regex("[\\[\\]()<>`*_]"), "").trim().take(60).ifBlank { "chat" }

internal fun MainActivity.startContinueIn(sourceId: String, backends: List<String>) {
    val source = chatStore.get(sourceId) ?: return
    val made = backends.map { b ->
        val dest = chatStore.create(b, prefs.defaultModel(b))
        chatStore.rename(dest.id, Handoff.destTitle(source.title, backendDisplayName(b)), locked = true)
        chatStore.setHandoff(dest.id, sourceId)
        // An incognito chat's context stays incognito wherever it goes.
        if (source.incognito) chatStore.setIncognito(dest.id, true)
        chatStore.addMessage(dest.id, ChatMessage("system", "Continued from [${linkLabel(source.title)}](terminus://chat?id=${source.id}) · ${backendDisplayName(source.backend)}"))
        dest.id to b
    }
    chatStore.flushNow()
    postNote(sourceId, "system", "Continued in " + made.joinToString(", ") { (id, b) -> "[${backendDisplayName(b)}](terminus://chat?id=$id)" })
    renderSessions()
    // The destination rows already say “Setting up context…”. Keep this quiet: a completion
    // notification is useful when the app is backgrounded; an immediate toast is only noise.
    made.forEach { seedHandoff(it.first) }
}

/** Build the packet on the Mac and send it as the destination's first turn. Safe to call again (retry). */
internal fun MainActivity.seedHandoff(destId: String) {
    val dest = chatStore.get(destId) ?: return
    val source = chatStore.get(dest.handoffFrom)
    if (source == null) {
        failHandoff(destId, "The original chat was deleted")
        return
    }
    if (source.remoteId.isBlank()) {
        failHandoff(destId, "The original chat has no session on the Mac")
        return
    }
    chatStore.setHandoffError(destId, "")
    renderSessions()
    if (activeSessionId == destId) renderThread(destId)
    val base = prefs.serverUrl()
    val token = prefs.token()
    Thread {
        val packet = try {
            OpencodeApi.handoffContext(base, token, source.backend, source.remoteId, source.id, dest.backend, source.title, source.model)
        } catch (e: Exception) {
            runOnUiThread { failHandoff(destId, e.message?.take(160) ?: "couldn't reach the Mac") }
            return@Thread
        }
        runOnUiThread {
            if (chatStore.get(destId) == null) return@runOnUiThread
            val turnId = newTurnId()
            chatStore.appendUserTurn(destId, ChatMessage("user", packet, turnId = turnId))
            // No composer text to restore: this turn was never typed.
            startTurn(destId, packet, emptyList(), restoreText = "", fixedTurnId = turnId)
            renderSessions()
        }
    }.start()
}

private fun MainActivity.failHandoff(destId: String, why: String) {
    chatStore.setHandoffError(destId, why)
    renderSessions()
    if (activeSessionId == destId) renderThread(destId)
}

/** Retry from the destination: resend the seed turn if it was built, else build it again. */
internal fun MainActivity.retryHandoff(destId: String) {
    val dest = chatStore.get(destId) ?: return
    val seed = dest.messages.firstOrNull { it.role == "user" && Handoff.isPacket(it.text) }
    if (seed != null && seed.turnId.isNotBlank()) {
        retryTurn(destId, seed.turnId)
        return
    }
    seedHandoff(destId)
}

/** Display-only status row for a destination chat that is building its context or failed to. */
internal fun MainActivity.handoffStatusRow(s: ChatSession): ChatMessage? = when (Handoff.state(s)) {
    Handoff.State.FETCHING -> ChatMessage("system", Handoff.SETTING_UP + " You can keep using the original chat or leave the app; you'll get a notification when this one is ready.", settled = true)
    Handoff.State.FAILED -> ChatMessage("system", "Couldn't set up context" +
        (if (s.handoffError.isNotBlank()) ": " + s.handoffError.replace(Regex("[\\[\\]]"), "") else "") +
        ". The original chat is unchanged. [Retry](terminus://handoff-retry?chat=${s.id})", settled = true)
    else -> null
}
