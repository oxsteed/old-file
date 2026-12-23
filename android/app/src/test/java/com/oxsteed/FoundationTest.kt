package com.oxsteed

import com.oxsteed.auth.Persona
import com.oxsteed.core.compareVersions
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Test

class FoundationTest {
    @Test fun personasCoverDailyUse() { assertEquals(4, Persona.entries.size) }

    @Test fun personaModesMatchServer() {
        assertEquals("customer", Persona.Customer.mode)
        assertEquals("helper", Persona.Helper.mode)
        assertEquals("restaurant_owner", Persona.Restaurant.mode)
        assertEquals("restaurant_runner", Persona.Runner.mode)
        assertEquals(Persona.Restaurant, Persona.fromMode("restaurant_manager"))
        assertEquals(Persona.Customer, Persona.fromMode(null))
        assertEquals(Persona.Customer, Persona.fromMode("life_only"))
    }

    @Test fun versionCompareDrivesForceUpgrade() {
        assertTrue(compareVersions("0.1.0", "1.0.0") < 0)
        assertEquals(0, compareVersions("1.0.0", "1.0.0"))
        assertTrue(compareVersions("1.2", "1.10.0") < 0)
        assertTrue(compareVersions("2.0.0", "1.9.9") > 0)
    }
}
