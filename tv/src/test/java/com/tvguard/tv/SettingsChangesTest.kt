package com.tvguard.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

/** Must give the same sentences as functions/changes.test.js. */
class SettingsChangesTest {
    private val zone = ZoneId.of("Asia/Karachi")
    private val now = ZonedDateTime.of(2026, 12, 21, 19, 0, 0, 0, zone).toInstant().toEpochMilli()
    private val base = GuardConfig(scheduleEnabled = true, weekdayEnd = 19 * 60 + 30)

    @Test
    fun tvHoursOffAndWidened() {
        assertEquals(listOf("turned TV hours off"), SettingsChanges.describe(base, base.copy(scheduleEnabled = false), zone, now))
        assertEquals(
            listOf("changed school-day TV hours from 3:00 PM–7:30 PM to 3:00 PM–9:00 PM"),
            SettingsChanges.describe(base, base.copy(weekdayEnd = 21 * 60), zone, now),
        )
    }

    @Test
    fun extraTime() {
        val before = base.copy(bonusDate = "2026-12-21", bonusMinutes = 15)
        assertEquals(listOf("gave 30 min extra time"), SettingsChanges.describe(before, before.copy(bonusMinutes = 45), zone, now))
        assertEquals(
            listOf("gave 30 min extra time"),
            SettingsChanges.describe(before, before.copy(bonusDate = "2026-12-22", bonusMinutes = 30), zone, now),
        )
        assertEquals(listOf("took away the extra time"), SettingsChanges.describe(before, before.copy(bonusMinutes = 0), zone, now))
    }

    @Test
    fun unlockUntil() {
        val until = ZonedDateTime.of(2026, 12, 21, 20, 30, 0, 0, zone).toInstant().toEpochMilli()
        assertEquals(listOf("unlocked the TV until 8:30 PM"), SettingsChanges.describe(base, base.copy(overrideUntil = until), zone, now))
    }

    @Test
    fun housekeepingIsNotListed() {
        val after = base.copy(pingAt = 5, logsRequestAt = 6, updateRequestAt = 7, parentFrom = 1, parentUntil = 2, changedBy = "x", changedAt = 3)
        assertEquals(emptyList<String>(), SettingsChanges.describe(base, after, zone, now))
    }

    @Test
    fun whoChangedItNeedsANewChangedAt() {
        val a = base.copy(changedBy = "u1", changedAt = 1)
        assertEquals("u2", SettingsChanges.changedBy(a, a.copy(changedBy = "u2", changedAt = 2)))
        assertNull(SettingsChanges.changedBy(a, a.copy(bonusMinutes = 5)))
    }
}
