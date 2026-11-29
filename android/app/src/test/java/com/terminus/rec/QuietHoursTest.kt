package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Test

class QuietHoursTest {
    private fun quiet(start: Int, end: Int) = (0..23).filter { QuietHours.covers(it, start, end) }

    @Test fun offWhenTheHoursMatch() {
        assertEquals(emptyList<Int>(), quiet(0, 0))
        assertEquals(emptyList<Int>(), quiet(9, 9))
        assertEquals("off", QuietHours.label(0, 0))
    }

    @Test fun coversTheRangeAcrossMidnightOrWithinADay() {
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 22, 23), quiet(22, 6))
        assertEquals(listOf(13, 14), quiet(13, 15))
        assertEquals("21:00–06:00", QuietHours.label(21, 6))
    }
}
