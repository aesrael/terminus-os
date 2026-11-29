package com.terminus.rec

import org.json.JSONObject

/** Rich cards: how a structured delivery (scheduled job, notebook follow-up, agent notice, health check…) is
 *  drawn. The sender attaches presentation metadata (server cards.ts) and the row stores it in
 *  ChatMessage.card; the message text itself stays ordinary markdown, so backends, exports and sync read it
 *  as text. Here the same text is laid out as a calm card: icon + label, a one-line summary, then the
 *  markdown's `##`/`###` sections as well-spaced groups, then up to three quiet actions.
 *  Everything is re-validated against the same allowlists as the server; anything unknown falls back. */
internal object RichCard {
    data class Action(val label: String, val url: String = "", val prompt: String = "")
    data class Card(
        val type: String, val title: String, val summary: String,
        val icon: String, val accent: String, val priority: String, val actions: List<Action>,
        /** Chat-list prominence (ListCards): "top", "row" or "" for an ordinary row. */
        val list: String = "", val hours: Int = 24, val detail: String = "", val button: String = "",
    )
    data class Layout(val meta: String, val summary: String, val intro: String, val groups: List<Pair<String, String>>)

    internal val ICONS = mapOf(
        "bell" to "<path d='M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8'/><path d='M10.3 21a1.94 1.94 0 0 0 3.4 0'/>",
        "calendar" to "<rect x='3' y='4' width='18' height='18' rx='2'/><path d='M16 2v4M8 2v4M3 10h18'/>",
        "check" to "<path d='M20 6 9 17l-5-5'/>",
        "alert" to "<path d='M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'/><path d='M12 9v4M12 17h.01'/>",
        "info" to "<circle cx='12' cy='12' r='10'/><path d='M12 16v-4M12 8h.01'/>",
        "clock" to "<circle cx='12' cy='12' r='10'/><path d='M12 6v6l4 2'/>",
        "note" to "<path d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'/><path d='M14 2v6h6M16 13H8M16 17H8'/>",
        "sparkle" to "<path d='M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z'/>",
        "truck" to "<path d='M14 17V5H2v12h2M14 9h4l4 4v4h-2M9 17h6'/><circle cx='6.5' cy='17.5' r='2'/><circle cx='17.5' cy='17.5' r='2'/>",
        "plane" to "<path d='M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z'/>",
        "heart" to "<path d='M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z'/>",
        "sun" to "<circle cx='12' cy='12' r='4'/><path d='M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'/>",
        "shield" to "<path d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'/>",
        "link" to "<path d='M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7'/><path d='M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'/>",
    )
    private val ACCENTS = setOf("slate", "sage", "amber", "clay", "blue", "plum", "rose")
    /** Type → default icon and accent, so a sender can send just a type. */
    private val DEFAULTS = mapOf(
        "briefing" to ("bell" to "amber"), "reminder" to ("clock" to "blue"), "followup" to ("note" to "sage"),
        "delivery" to ("truck" to "slate"), "travel" to ("plane" to "blue"), "notice" to ("info" to "slate"),
        "health" to ("heart" to "sage"), "alert" to ("alert" to "clay"),
    )

    private fun clean(s: String, max: Int) = s.replace(Regex("[\\u0000-\\u001f\\u007f]+"), " ").replace(Regex("\\s+"), " ").trim().take(max)

    /** Pure: the card from stored JSON, or null for an ordinary message. */
    fun parse(json: String): Card? {
        if (json.isBlank()) return null
        val o = try { JSONObject(json) } catch (_: Exception) { return null }
        val type = clean(o.optString("type"), 32).lowercase()
        if (!type.matches(Regex("[a-z][a-z0-9-]{0,31}"))) return null
        val def = DEFAULTS[type] ?: ("info" to "slate")
        val icon = clean(o.optString("icon"), 16).lowercase().takeIf { it in ICONS } ?: def.first
        val accent = clean(o.optString("accent"), 16).lowercase().takeIf { it in ACCENTS } ?: def.second
        val pr = clean(o.optString("priority"), 8).lowercase().takeIf { it == "low" || it == "high" } ?: "normal"
        val acts = mutableListOf<Action>()
        o.optJSONArray("actions")?.let { a ->
            for (i in 0 until minOf(a.length(), 3)) {
                val x = a.optJSONObject(i) ?: continue
                val label = clean(x.optString("label"), 30)
                if (label.isBlank()) continue
                val url = clean(x.optString("url"), 500)
                val prompt = clean(x.optString("prompt"), 300)
                if (url.startsWith("https://", true) || url.startsWith("terminus://", true)) acts += Action(label, url = url)
                else if (prompt.isNotBlank()) acts += Action(label, prompt = prompt)
            }
        }
        val list = clean(o.optString("list"), 8).lowercase().takeIf { it == "top" || it == "row" } ?: ""
        val hours = o.optInt("hours", 24).let { if (it < 1) 24 else minOf(it, 168) }
        return Card(type, clean(o.optString("title"), 60), clean(o.optString("summary"), 220), icon, accent, pr, acts,
            list, hours, clean(o.optString("detail"), 80), clean(o.optString("button"), 16))
    }

    private fun norm(s: String) = s.lowercase().replace(Regex("[^a-z0-9]"), "")
    private val HEADING = Regex("^#{2,4}\\s+(.*)$")
    /** A heading's words: markdown emphasis and leading emoji/symbols dropped. */
    private fun label(h: String) = h.replace(Regex("[*_`]"), "").replace(Regex("^[^\\p{L}\\p{N}]+"), "").trim()

    /** Pure: split the message text into the card's parts. The leading title line (the delivery's own title,
     *  stored as the first line) is dropped when it names the card; a leading `# ` line becomes the meta. */
    fun layout(card: Card, text: String): Layout {
        val lines = text.trim().lines().toMutableList()
        while (lines.isNotEmpty() && lines.first().isBlank()) lines.removeAt(0)
        // The delivery's own title line: it either names the card or sits directly on the body's own title heading
        // (stored text is "title\nbody", so a `#`/`##` line right under it makes the first line the title).
        val titleAboveHeading = lines.size > 1 && !lines.first().startsWith("#") && lines[1].matches(Regex("^##?\\s+.*"))
        if (lines.isNotEmpty() && (titleAboveHeading || (card.title.isNotBlank() && norm(lines.first()) == norm(card.title)))) lines.removeAt(0)
        while (lines.isNotEmpty() && lines.first().isBlank()) lines.removeAt(0)
        var meta = ""
        if (lines.isNotEmpty() && lines.first().startsWith("# ")) { meta = label(lines.removeAt(0).removePrefix("# ")); }
        val firstHead = lines.indexOfFirst { HEADING.matches(it.trim()) }.let { if (it < 0) lines.size else it }
        val pre = lines.subList(0, firstHead).toMutableList()
        while (pre.isNotEmpty() && pre.first().isBlank()) pre.removeAt(0)
        var summary = card.summary
        if (summary.isBlank()) {
            // First paragraph of prose (not a list or a table) is the summary.
            val para = pre.takeWhile { it.isNotBlank() }
            if (para.isNotEmpty() && para.none { it.trimStart().let { t -> t.startsWith("-") || t.startsWith("*") || t.startsWith("|") || t.matches(Regex("\\d+\\. .*")) } }) {
                summary = para.joinToString(" ") { it.trim() }
                repeat(para.size) { pre.removeAt(0) }
            }
        }
        val groups = mutableListOf<Pair<String, String>>()
        var cur: String? = null
        val buf = StringBuilder()
        fun flush() { val body = buf.toString().trim(); if (cur != null && body.isNotBlank()) groups += cur!! to body; buf.setLength(0) }
        for (l in lines.subList(firstHead, lines.size)) {
            val m = HEADING.matchEntire(l.trim())
            if (m != null) { flush(); cur = label(m.groupValues[1]) } else buf.append(l).append('\n')
        }
        flush()
        return Layout(meta, summary.take(400), pre.joinToString("\n").trim(), groups)
    }

    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")

    /** Row classes for the card (accent + weight). */
    fun rowClasses(card: Card): String = " rcard acc-${card.accent} pri-${card.priority}"

    /** Pure: the card's inner html; `md` renders markdown (ChatMarkdown.bodyHtml with the link token). */
    fun innerHtml(card: Card, text: String, md: (String) -> String): String {
        val l = layout(card, text)
        val sb = StringBuilder()
        sb.append("<div class='rchead'><svg class='rcic' viewBox='0 0 24 24' aria-hidden='true'>").append(ICONS[card.icon] ?: ICONS["info"])
            .append("</svg><span class='rclab'>").append(esc(card.title.ifBlank { card.type })).append("</span>")
        if (l.meta.isNotBlank()) sb.append("<span class='rcmeta'>").append(esc(l.meta)).append("</span>")
        sb.append("</div>")
        if (l.summary.isNotBlank()) sb.append("<div class='rcsum'>").append(md(l.summary)).append("</div>")
        if (l.intro.isNotBlank()) sb.append("<div class='rcintro'>").append(md(l.intro)).append("</div>")
        for ((g, body) in l.groups) {
            sb.append("<div class='rcgrp'>")
            if (g.isNotBlank()) sb.append("<div class='rcglab'>").append(esc(g)).append("</div>")
            sb.append(md(body)).append("</div>")
        }
        if (card.actions.isNotEmpty()) {
            sb.append("<div class='rcacts'>")
            for (a in card.actions) {
                val href = if (a.url.isNotBlank()) a.url else "terminus://prompt?text=" + java.net.URLEncoder.encode(a.prompt, "UTF-8").replace("+", "%20")
                sb.append("<a href=\"").append(esc(href)).append("\">").append(esc(a.label)).append("</a>")
            }
            sb.append("</div>")
        }
        return sb.toString()
    }

    /** Markdown → one plain line: links keep their label, emphasis marks go. */
    private fun plain(md: String) = md.replace(Regex("\\[([^\\]]*)]\\([^)]*\\)"), "$1").replace(Regex("[*_`]"), "").trim()

    /** Chat-list line: "Heads up · <summary>". */
    fun preview(cardJson: String, text: String): String? {
        val c = parse(cardJson) ?: return null
        val s = plain(layout(c, text).summary)
        return listOf(c.title, s).filter { it.isNotBlank() }.joinToString(" · ").take(140).ifBlank { null }
    }

    /** Notification body: the summary alone (the notification already names the job). */
    fun notificationText(cardJson: String, body: String): String? {
        val c = parse(cardJson) ?: return null
        val s = plain(layout(c, body).summary)
        return listOf(s, moneyNote(body)).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { null }
    }

    /** Pure: a morning brief's `Money:` line as the old brief card and notification showed it ("💷 …"), or "". */
    fun moneyNote(body: String): String =
        body.lines().map { it.replace("*", "").trim() }.firstOrNull { it.startsWith("Money:") }
            ?.removePrefix("Money:")?.trim()?.takeIf { it.isNotBlank() }?.let { "💷 $it" } ?: ""
}
