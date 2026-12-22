/**
 * Plain-language list of what changed between two versions of a TV's config, for the
 * "TV settings changed" alert. The TV writes the same sentences in its own log
 * (SettingsChanges.kt), so keep the two in step.
 *
 * Only changes a parent makes on purpose are listed. Housekeeping fields (Sync now, Send logs,
 * Update TV, who changed it) and parent mode (which has its own alerts) are left out.
 */

const num = (config, key, fallback) => {
  const value = Number(config && config[key]);
  return Number.isFinite(value) ? value : fallback;
};
const bool = (config, key) => (config && config[key]) === true;
const str = (config, key) => (config && typeof config[key] === "string" ? config[key] : "");

/** 90 -> "1 h 30 min", 0 -> "no limit". */
function formatMinutes(minutes) {
  if (minutes <= 0) return "no limit";
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Minutes after midnight -> "3:00 PM". */
function formatTime(minute) {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Epoch millis -> "8:30 PM" in the TV's time zone. */
function formatClock(millis, timeZone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      hour: "numeric", minute: "2-digit", hourCycle: "h23", timeZone: timeZone || "UTC",
    }).formatToParts(new Date(millis));
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    return formatTime(get("hour") * 60 + get("minute"));
  } catch (e) {
    return formatTime(Math.floor((millis % 86400000) / 60000));
  }
}

const DEFAULTS = {
  weekdayStart: 15 * 60, weekdayEnd: 19 * 60, weekendStart: 9 * 60, weekendEnd: 20 * 60,
  dailyLimitMinutes: 120, weekendLimitMinutes: 180,
};

/**
 * @param before the config before the change (may be null)
 * @param after the config after it
 * @param timeZone the TV's time zone, for clock times
 * @param now epoch millis
 * @returns a list like ["gave 30 min extra time today", "turned TV hours off"]
 */
function describeChanges(before, after, timeZone, now) {
  const b = before || {};
  const a = after || {};
  const out = [];

  if (bool(b, "scheduleEnabled") !== bool(a, "scheduleEnabled")) {
    out.push(bool(a, "scheduleEnabled") ? "turned TV hours on" : "turned TV hours off");
  }
  for (const [label, startKey, endKey] of [
    ["school-day", "weekdayStart", "weekdayEnd"],
    ["weekend", "weekendStart", "weekendEnd"],
  ]) {
    const bs = num(b, startKey, DEFAULTS[startKey]);
    const be = num(b, endKey, DEFAULTS[endKey]);
    const as = num(a, startKey, DEFAULTS[startKey]);
    const ae = num(a, endKey, DEFAULTS[endKey]);
    if (bs !== as || be !== ae) {
      out.push(`changed ${label} TV hours from ${formatTime(bs)}–${formatTime(be)} to ${formatTime(as)}–${formatTime(ae)}`);
    }
  }
  for (const [label, key] of [["school-day", "dailyLimitMinutes"], ["weekend", "weekendLimitMinutes"]]) {
    const from = num(b, key, DEFAULTS[key]);
    const to = num(a, key, DEFAULTS[key]);
    if (from !== to) out.push(`changed ${label} TV time from ${formatMinutes(from)} to ${formatMinutes(to)}`);
  }

  const bonusBefore = str(b, "bonusDate") === str(a, "bonusDate") ? Math.max(0, num(b, "bonusMinutes", 0)) : 0;
  const bonusAfter = Math.max(0, num(a, "bonusMinutes", 0));
  if (str(a, "bonusDate") && bonusAfter > bonusBefore) {
    out.push(`gave ${formatMinutes(bonusAfter - bonusBefore)} extra time`);
  } else if (bonusAfter < bonusBefore) {
    out.push(bonusAfter === 0 ? "took away the extra time" : `took away ${formatMinutes(bonusBefore - bonusAfter)} extra time`);
  }

  const overrideBefore = num(b, "overrideUntil", 0);
  const overrideAfter = num(a, "overrideUntil", 0);
  if (overrideAfter > overrideBefore && overrideAfter > now) {
    out.push(`unlocked the TV until ${formatClock(overrideAfter, timeZone)}`);
  }

  if (bool(b, "lockNow") !== bool(a, "lockNow")) {
    out.push(bool(a, "lockNow") ? "pressed Lock now" : "turned Lock now off");
  }
  if (str(b, "unblockedDate") !== str(a, "unblockedDate")) {
    out.push(str(a, "unblockedDate") ? "unblocked the blocked apps for today" : "blocked the listed apps again");
  }
  const packages = (config) => JSON.stringify([...(Array.isArray(config.packages) ? config.packages : [])].sort());
  if ("packages" in b && "packages" in a && packages(b) !== packages(a)) out.push("changed the list of blocked apps");
  if (bool(b, "installsAllowed") !== bool(a, "installsAllowed")) {
    out.push(bool(a, "installsAllowed") ? "allowed installing apps" : "blocked installing apps again");
  }
  if (str(a, "emergencyCode") && str(a, "emergencyCode") !== str(b, "emergencyCode")) {
    out.push("set a new emergency unlock code");
  }
  if (!bool(b, "releaseOwner") && bool(a, "releaseOwner")) out.push("removed protection from the TV");
  return out;
}

/**
 * Who made this change: the uid in changedBy, but only if this write set a new changedAt.
 * Older app versions don't write it, so then it's unknown (null).
 */
function changedBy(before, after) {
  const by = str(after, "changedBy");
  if (!by) return null;
  if (num(after, "changedAt", 0) === num(before, "changedAt", 0)) return null;
  return by;
}

/** "Fahad's phone gave 30 min extra time and turned TV hours off." */
function sentence(who, changes) {
  const list = changes.length <= 1
    ? changes.join("")
    : `${changes.slice(0, -1).join(", ")} and ${changes[changes.length - 1]}`;
  return `${who} ${list}.`;
}

module.exports = { describeChanges, changedBy, sentence, formatMinutes, formatTime, formatClock };
