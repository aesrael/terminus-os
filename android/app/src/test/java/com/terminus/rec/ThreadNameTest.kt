package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ThreadNameTest {
    @Test fun theTitleTheSlugWasMadeFrom() {
        assertEquals("Weekly plant check", threadName("weekly-plant-check", "Weekly plant check"))
        assertEquals("R&D review due", threadName("r-d-review-due", "R&D review due"))
        assertEquals("Backup report", threadName("backup-report", "Done in 3 minutes"))
        assertEquals("Seed count", threadName("seed-count", "seed-count"))
        assertEquals("Alerts", threadName("system", "anything"))
    }

    @Test fun anOldThreadIsRenamedFromItsNewestMatchingRow() {
        val rows = listOf(ChatMessage("assistant", "R&D review due\nbody"), ChatMessage("user", "thanks"))
        assertEquals("R&D review due", readableThreadName("schedule:r-d-review-due", "r-d-review-due", rows))
        assertEquals("Weekly plant check", readableThreadName("schedule:weekly-plant-check", "weekly-plant-check", emptyList()))
    }

    @Test fun namesChosenByThePersonAndOtherChatsStay() {
        assertNull(readableThreadName("schedule:weekly-plant-check", "Plants", emptyList()))
        assertNull(readableThreadName("s-1", "s-1", emptyList()))
    }
}
