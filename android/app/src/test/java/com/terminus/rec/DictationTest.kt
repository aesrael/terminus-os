package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DictationTest {
    @Test fun `dictation only ends after five minutes without a voice`() {
        assertEquals(5 * 60_000L, DICT_IDLE_MS)
        val heard = 1_000_000L
        assertFalse(dictIdleOver(heard, heard + 6_000))
        assertFalse(dictIdleOver(heard, heard + 4 * 60_000 + 59_000))
        assertTrue(dictIdleOver(heard, heard + 5 * 60_000 + 1))
    }
}
