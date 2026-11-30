package com.terminus.rec

import org.junit.Assert.assertEquals
import org.junit.Test

class PillSpotTest {
    @Test fun aDraggedSpotStaysOnScreen() {
        assertEquals(Spot(50f, 60f), PillSpot.inside(Spot(50f, 60f), 200, 80, 1000, 2000))
        assertEquals(Spot(0f, 0f), PillSpot.inside(Spot(-30f, -5f), 200, 80, 1000, 2000))
        assertEquals(Spot(800f, 1920f), PillSpot.inside(Spot(5000f, 5000f), 200, 80, 1000, 2000))
        // The keyboard shrinks the screen: a high spot comes down with it.
        assertEquals(Spot(10f, 920f), PillSpot.inside(Spot(10f, 1500f), 200, 80, 1000, 1000))
        assertEquals(Spot(0f, 0f), PillSpot.inside(Spot(10f, 10f), 200, 80, 100, 40))
    }

    @Test fun itStartsAboveTheMessageBox() {
        assertEquals(Spot(14f, 84f), PillSpot.start(14f, 84f, 8f, 0))
        assertEquals(Spot(14f, 84f), PillSpot.start(14f, 84f, 8f, 60))
        assertEquals(Spot(14f, 228f), PillSpot.start(14f, 84f, 8f, 220))
    }
}
