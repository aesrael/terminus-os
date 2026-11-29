package com.terminus.rec

/** The hours in which scheduled results arrive without a ping. Off unless set. */
internal object QuietHours {
    /** True when [hour] falls from [start] up to [end], across midnight if need be; never when they match. */
    fun covers(hour: Int, start: Int, end: Int): Boolean =
        if (start <= end) hour >= start && hour < end else hour >= start || hour < end

    fun now(prefs: Prefs): Boolean = covers(
        java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY), prefs.quietStart(), prefs.quietEnd())

    fun hour(h: Int): String = "%02d:00".format(java.util.Locale.US, h)

    fun label(start: Int, end: Int): String = if (start == end) "off" else "${hour(start)}–${hour(end)}"
}
