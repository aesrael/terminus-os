package com.terminus.rec

/** The artifact retention setting (server /api/defaults `artifactDays`). 0 = never delete. */
object Retention {
    private val OFFERED = listOf(3, 7, 30, 90, 0)

    fun label(days: Int): String = if (days == 0) "Never" else "$days days"

    fun summary(days: Int): String = if (days == 0) "Never deleted" else "Kept $days days"

    /** The offered periods, plus whatever is set now if it is something else; Never last. */
    fun choices(current: Int): List<Int> = if (current in OFFERED) OFFERED else (OFFERED + current).sortedBy(::rank)

    /** Whether going from one period to the other deletes files that were being kept. */
    fun keepsLess(from: Int, to: Int): Boolean = rank(to) < rank(from)

    private fun rank(days: Int): Int = if (days == 0) Int.MAX_VALUE else days
}
