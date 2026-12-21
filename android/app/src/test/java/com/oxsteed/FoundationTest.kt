package com.oxsteed
import org.junit.Assert.assertEquals
import org.junit.Test
class FoundationTest {
    @Test fun personasCoverDailyUse() { assertEquals(4, Persona.entries.size) }
}
