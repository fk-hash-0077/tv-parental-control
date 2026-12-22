// Run with: node --test
const test = require("node:test");
const assert = require("node:assert");
const { describeChanges, changedBy, sentence } = require("./changes");

const base = {
  scheduleEnabled: true, weekdayStart: 900, weekdayEnd: 1170, weekendStart: 540, weekendEnd: 1200,
  dailyLimitMinutes: 120, weekendLimitMinutes: 180, bonusDate: "", bonusMinutes: 0,
  packages: ["a", "b"], lockNow: false, unblockedDate: "", installsAllowed: false, emergencyCode: "",
};
const now = Date.UTC(2026, 11, 21, 14, 0);

test("TV hours turned off and widened", () => {
  assert.deepStrictEqual(describeChanges(base, { ...base, scheduleEnabled: false }, "Asia/Karachi", now),
    ["turned TV hours off"]);
  assert.deepStrictEqual(describeChanges(base, { ...base, weekdayEnd: 1260 }, "Asia/Karachi", now),
    ["changed school-day TV hours from 3:00 PM–7:30 PM to 3:00 PM–9:00 PM"]);
});

test("extra time added on top of existing extra time", () => {
  const before = { ...base, bonusDate: "2026-12-21", bonusMinutes: 15 };
  assert.deepStrictEqual(describeChanges(before, { ...before, bonusMinutes: 45 }, "UTC", now),
    ["gave 30 min extra time"]);
  assert.deepStrictEqual(describeChanges(before, { ...before, bonusDate: "2026-12-22", bonusMinutes: 30 }, "UTC", now),
    ["gave 30 min extra time"]);
  assert.deepStrictEqual(describeChanges(before, { ...before, bonusMinutes: 0 }, "UTC", now),
    ["took away the extra time"]);
});

test("unlock until a time in the TV's time zone", () => {
  const until = Date.UTC(2026, 11, 21, 15, 30); // 8:30 PM in Karachi
  assert.deepStrictEqual(describeChanges(base, { ...base, overrideUntil: until }, "Asia/Karachi", now),
    ["unlocked the TV until 8:30 PM"]);
});

test("housekeeping and parent mode are not listed", () => {
  const after = { ...base, pingAt: 5, logsRequestAt: 6, updateRequestAt: 7, parentFrom: 1, parentUntil: 2, changedBy: "x", changedAt: 3 };
  assert.deepStrictEqual(describeChanges(base, after, "UTC", now), []);
});

test("limits, Lock now and apps", () => {
  const after = { ...base, dailyLimitMinutes: 150, lockNow: true, unblockedDate: "2026-12-21", packages: ["b"] };
  assert.deepStrictEqual(describeChanges(base, after, "UTC", now), [
    "changed school-day TV time from 2 h to 2 h 30 min",
    "pressed Lock now",
    "unblocked the blocked apps for today",
    "changed the list of blocked apps",
  ]);
});

test("who changed it only counts when this write set changedAt", () => {
  assert.strictEqual(changedBy({ changedBy: "u1", changedAt: 1 }, { changedBy: "u2", changedAt: 2 }), "u2");
  assert.strictEqual(changedBy({ changedBy: "u1", changedAt: 1 }, { changedBy: "u1", changedAt: 1 }), null);
  assert.strictEqual(changedBy({}, { bonusMinutes: 3 }), null);
});

test("sentence joins the changes", () => {
  assert.strictEqual(sentence("Mom's phone", ["a", "b", "c"]), "Mom's phone a, b and c.");
  assert.strictEqual(sentence("X", ["a"]), "X a.");
});
