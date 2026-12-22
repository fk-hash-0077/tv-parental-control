package com.tvguard.tv

import java.time.Instant
import java.time.ZoneId

/**
 * Plain-language list of what a phone changed in the config, for the TV's log ("Settings
 * changed by Mom's phone: gave 30 min extra time"). The cloud function sends the same
 * sentences to the other parents (functions/changes.js), so keep the two in step.
 *
 * Housekeeping (Sync now, Send logs, Update TV) and parent mode, which logs itself, are left out.
 */
object SettingsChanges {

    fun describe(old: GuardConfig, new: GuardConfig, zone: ZoneId, nowMillis: Long): List<String> {
        val out = mutableListOf<String>()
        if (old.scheduleEnabled != new.scheduleEnabled) {
            out += if (new.scheduleEnabled) "turned TV hours on" else "turned TV hours off"
        }
        if (old.weekdayStart != new.weekdayStart || old.weekdayEnd != new.weekdayEnd) {
            out += "changed school-day TV hours from ${formatTime(old.weekdayStart)}–${formatTime(old.weekdayEnd)}" +
                " to ${formatTime(new.weekdayStart)}–${formatTime(new.weekdayEnd)}"
        }
        if (old.weekendStart != new.weekendStart || old.weekendEnd != new.weekendEnd) {
            out += "changed weekend TV hours from ${formatTime(old.weekendStart)}–${formatTime(old.weekendEnd)}" +
                " to ${formatTime(new.weekendStart)}–${formatTime(new.weekendEnd)}"
        }
        if (old.dailyLimitMinutes != new.dailyLimitMinutes) {
            out += "changed school-day TV time from ${formatMinutes(old.dailyLimitMinutes)} to ${formatMinutes(new.dailyLimitMinutes)}"
        }
        if (old.weekendLimitMinutes != new.weekendLimitMinutes) {
            out += "changed weekend TV time from ${formatMinutes(old.weekendLimitMinutes)} to ${formatMinutes(new.weekendLimitMinutes)}"
        }

        val bonusBefore = if (old.bonusDate == new.bonusDate) old.bonusMinutes.coerceAtLeast(0) else 0
        val bonusAfter = new.bonusMinutes.coerceAtLeast(0)
        if (new.bonusDate.isNotEmpty() && bonusAfter > bonusBefore) {
            out += "gave ${formatMinutes(bonusAfter - bonusBefore)} extra time"
        } else if (bonusAfter < bonusBefore) {
            out += if (bonusAfter == 0) "took away the extra time" else "took away ${formatMinutes(bonusBefore - bonusAfter)} extra time"
        }

        if (new.overrideUntil > old.overrideUntil && new.overrideUntil > nowMillis) {
            out += "unlocked the TV until ${formatClock(new.overrideUntil, zone)}"
        }
        if (old.lockNow != new.lockNow) out += if (new.lockNow) "pressed Lock now" else "turned Lock now off"
        if (old.unblockedDate != new.unblockedDate) {
            out += if (new.unblockedDate.isNotEmpty()) "unblocked the blocked apps for today" else "blocked the listed apps again"
        }
        if (old.packages.sorted() != new.packages.sorted()) out += "changed the list of blocked apps"
        if (old.installsAllowed != new.installsAllowed) {
            out += if (new.installsAllowed) "allowed installing apps" else "blocked installing apps again"
        }
        if (new.emergencyCode.isNotEmpty() && new.emergencyCode != old.emergencyCode) out += "set a new emergency unlock code"
        if (!old.releaseOwner && new.releaseOwner) out += "removed protection from the TV"
        return out
    }

    /** The uid that made this change, or null if the write didn't say (older app versions). */
    fun changedBy(old: GuardConfig, new: GuardConfig): String? =
        new.changedBy.takeIf { it.isNotEmpty() && new.changedAt != old.changedAt }

    /** 90 -> "1 h 30 min", 0 -> "no limit". */
    fun formatMinutes(minutes: Int): String = when {
        minutes <= 0 -> "no limit"
        minutes < 60 -> "$minutes min"
        minutes % 60 == 0 -> "${minutes / 60} h"
        else -> "${minutes / 60} h ${minutes % 60} min"
    }

    /** Minutes after midnight -> "3:00 PM", the same on every TV language so logs read alike. */
    fun formatTime(minute: Int): String {
        val m = ((minute % 1440) + 1440) % 1440
        val h = m / 60
        val hour12 = if (h % 12 == 0) 12 else h % 12
        return "%d:%02d %s".format(java.util.Locale.US, hour12, m % 60, if (h < 12) "AM" else "PM")
    }

    private fun formatClock(millis: Long, zone: ZoneId): String {
        val t = Instant.ofEpochMilli(millis).atZone(zone)
        return formatTime(t.hour * 60 + t.minute)
    }
}
