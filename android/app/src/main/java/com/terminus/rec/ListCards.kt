package com.terminus.rec

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable

/** Stand-out cards in the chat list, drawn entirely from what the sender attached to its delivery
 *  (RichCard / server cards.ts): `list` = "top" (above the list) or "row" (in the chat's place), shown while
 *  the delivery is unread and younger than `hours`. No job or chat is named here: any schedule, notice or
 *  alert gets the same treatment by sending those fields. */
internal object ListCards {
    data class Item(
        val mode: String, val label: String, val summary: String, val detail: String, val button: String,
        val accent: String, val icon: String, val ts: Long, val high: Boolean,
    )

    private const val MAX_TOP = 3
    private val BULLET = Regex("^\\s*([-*]|\\d+\\.)\\s+.*")

    /** Pure: the card for one delivery, or null when it should stay an ordinary row. */
    fun of(cardJson: String, text: String, unread: Int, ts: Long, now: Long): Item? {
        val c = RichCard.parse(cardJson) ?: return null
        if (c.list.isBlank() || unread <= 0) return null
        if (now - ts > c.hours * 3_600_000L || ts > now + 60_000) return null
        val l = RichCard.layout(c, text)
        // No opening paragraph (a table or a section first): the first line of prose anywhere.
        val summary = l.summary.ifBlank {
            text.lines().drop(1).map { it.trim() }
                .firstOrNull { it.isNotBlank() && !it.startsWith("#") && !it.startsWith("|") } ?: ""
        }
        val detail = c.detail.ifBlank {
            l.groups.mapNotNull { (name, body) ->
                val n = body.lines().count { BULLET.matches(it) }
                if (n > 0 && name.isNotBlank()) "$name $n" else null
            }.take(3).joinToString(" · ")
        }
        val money = RichCard.moneyNote(text)
        val line = ChatNotify.plainNotice(summary).removePrefix("· ").let { if (money.isBlank()) it else "$it · $money" }
        return Item(c.list, c.title, line.take(200), detail,
            c.button, c.accent, c.icon, ts, c.priority == "high")
    }

    fun of(s: ChatSession, now: Long): Item? {
        val m = s.messages.lastOrNull { it.role == "assistant" } ?: return null
        return if (m.card.isBlank()) null else of(m.card, m.text, s.unread, m.ts, now)
    }

    /** Pure: which "top" cards show, high priority first, then newest. The rest stay ordinary rows. */
    fun topOrder(cards: List<Pair<String, Item>>): List<Pair<String, Item>> =
        cards.filter { it.second.mode == "top" }
            .sortedWith(compareByDescending<Pair<String, Item>> { it.second.high }.thenByDescending { it.second.ts })
            .take(MAX_TOP)

    /** The card an alert carried, for the needs-you banner (null = the banner's own look). */
    fun bannerCard(s: ChatSession): RichCard.Card? =
        s.messages.lastOrNull { it.role == "event" }?.let { RichCard.parse(it.card) }

    /** Muted fills that keep white text readable in both themes. */
    fun color(accent: String): Int = when (accent) {
        "sage" -> 0xFF3F6B53
        "amber" -> 0xFF8A6122
        "clay" -> 0xFF8F4C37
        "blue" -> 0xFF36618C
        "plum" -> 0xFF624C7E
        "rose" -> 0xFF8A4658
        else -> 0xFF4A5866
    }.toInt()

    private val ELEMENT = Regex("<(path|circle|rect)\\s([^>]*?)/>")
    private val ATTR = Regex("(\\w+)='([^']*)'")

    /** Pure: an icon's svg elements (RichCard.ICONS, 24×24) as one path string. */
    fun iconPath(name: String): String =
        ELEMENT.findAll(RichCard.ICONS[name] ?: RichCard.ICONS.getValue("info")).joinToString(" ") { m ->
            val a = ATTR.findAll(m.groupValues[2]).associate { it.groupValues[1] to it.groupValues[2] }
            fun n(k: String) = a[k]?.toFloatOrNull() ?: 0f
            when (m.groupValues[1]) {
                "path" -> a["d"].orEmpty()
                "circle" -> "M ${n("cx") - n("r")} ${n("cy")} a ${n("r")} ${n("r")} 0 1 0 ${2 * n("r")} 0 a ${n("r")} ${n("r")} 0 1 0 ${-2 * n("r")} 0"
                else -> "M ${n("x")} ${n("y")} h ${n("width")} v ${n("height")} h ${-n("width")} z"
            }
        }

    fun icon(name: String, tint: Int = 0xFFFFFFFF.toInt()): Drawable {
        val path = try { androidx.core.graphics.PathParser.createPathFromPathData(iconPath(name)) } catch (_: Exception) { android.graphics.Path() }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE; strokeWidth = 2f; color = tint
            strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        }
        return object : Drawable() {
            override fun draw(canvas: Canvas) {
                canvas.save()
                canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
                canvas.scale(bounds.width() / 24f, bounds.height() / 24f)
                canvas.drawPath(path, paint)
                canvas.restore()
            }
            override fun setAlpha(alpha: Int) { paint.alpha = alpha }
            override fun setColorFilter(f: ColorFilter?) { paint.colorFilter = f }
            @Deprecated("Deprecated in Java") override fun getOpacity() = PixelFormat.TRANSLUCENT
        }
    }
}
