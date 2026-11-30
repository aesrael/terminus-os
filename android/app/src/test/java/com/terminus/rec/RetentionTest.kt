package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RetentionTest {
    @Test fun choicesAndLabels() {
        assertEquals(listOf("3 days", "7 days", "30 days", "90 days", "Never"), Retention.choices(30).map(Retention::label))
        assertEquals(listOf(3, 7, 14, 30, 90, 0), Retention.choices(14))
        assertEquals("Kept 30 days", Retention.summary(30))
        assertEquals("Never deleted", Retention.summary(0))
    }

    @Test fun onlyAShorterPeriodKeepsLess() {
        assertTrue(Retention.keepsLess(30, 7))
        assertTrue(Retention.keepsLess(0, 90))
        assertFalse(Retention.keepsLess(7, 30))
        assertFalse(Retention.keepsLess(90, 0))
        assertFalse(Retention.keepsLess(0, 0))
    }

    @Test fun defaultsReplyCarriesThePeriod() {
        assertEquals(90, parseDefaults("""{"artifactDays":90}""").artifactDays)
        assertEquals(0, parseDefaults("""{"artifactDays":0}""").artifactDays)
        // An older server says nothing, and the setting stays hidden.
        assertEquals(-1, parseDefaults("{}").artifactDays)
    }
}
