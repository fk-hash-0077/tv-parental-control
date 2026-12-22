/**
 * TV Guard cloud functions: turn what the TV writes into instant notifications on the
 * parents' phones. Deployed by the GitHub workflow when the FIREBASE_SERVICE_ACCOUNT secret is set.
 *
 * At family use this stays far inside Firebase's free monthly allowance: a few hundred
 * function calls a month against about 2 million free.
 */
const { onValueWritten, onValueCreated } = require("firebase-functions/v2/database");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { localParts, weeklyReport } = require("./report");
const { eventMessages } = require("./messages");
const { describeChanges, changedBy, sentence } = require("./changes");

admin.initializeApp();

// Written by the workflow from google-services.json (functions/database.json), so the triggers
// watch the right database. Read from a file because the deploy tool analyses this code
// before it loads .env files.
const db = (() => {
  try {
    const config = require("./database.json");
    return { instance: config.instance || undefined, region: config.region || "us-central1" };
  } catch (e) {
    return { instance: undefined, region: "us-central1" };
  }
})();
const OFFLINE_AFTER_MS = 20 * 60 * 1000;

/**
 * Sends a data message to every approved phone of a TV, except the one with uid [skipUid]
 * (the phone that made the change itself), and forgets tokens that no longer work.
 */
async function notify(deviceId, data, skipUid = null) {
  const tokensRef = admin.database().ref(`devices/${deviceId}/tokens`);
  const snapshot = await tokensRef.get();
  const entries = Object.entries(snapshot.val() || {})
    .filter(([uid, token]) => typeof token === "string" && uid !== skipUid);
  if (entries.length === 0) return;
  const payload = { device: deviceId, ...data };
  for (const key of Object.keys(payload)) payload[key] = String(payload[key]);
  const response = await admin.messaging().sendEachForMulticast({
    tokens: entries.map(([, token]) => token),
    data: payload,
    android: { priority: "high" },
    // For the web app on iPhones; its service worker shows the title and body from data.
    webpush: { headers: { Urgency: "high" } },
  });
  const stale = {};
  response.responses.forEach((result, i) => {
    const code = result.error && result.error.code;
    if (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-argument") {
      stale[entries[i][0]] = null;
    }
  });
  if (Object.keys(stale).length > 0) await tokensRef.update(stale);
}

/** Today's limit was used up. */
exports.limitReached = onValueWritten(
  { ref: "/devices/{id}/status/limitReached", ...db },
  async (event) => {
    if (event.data.after.val() !== true || event.data.before.val() === true) return;
    // In parent mode nothing locks; the kids' rules come back (and lock) when it ends.
    const parentUntil = (await event.data.after.ref.parent.child("parentUntil").get()).val();
    if (Number(parentUntil) > Date.now()) return;
    await notify(event.params.id, {
      type: "limit",
      title: "TV time is used up for today",
      body: "The TV is locked until midnight. You can give bonus time from TV Guard.",
    });
  },
);

/** "Ask for more time" pressed on the TV lock screen. */
exports.moreTimeRequested = onValueWritten(
  { ref: "/devices/{id}/request", ...db },
  async (event) => {
    const after = event.data.after.val();
    const before = event.data.before.val();
    if (!after || !after.at || (before && before.at === after.at)) return;
    const why = {
      hours: "outside TV hours",
      bedtime: "outside TV hours",
      schedule: "outside TV hours",
      manual: "while you've locked it",
    }[after.reason] || "after today's TV time";
    await notify(event.params.id, {
      type: "request",
      title: "The TV is asking for more time",
      body: `Someone on the TV wants more time ${why}.`,
      requestAt: after.at,
      reason: after.reason || "limit",
    });
  },
);

/** A new phone wants to pair and needs an approved phone to say yes. */
exports.phoneWantsToPair = onValueCreated(
  { ref: "/devices/{id}/pending/{uid}", ...db },
  async (event) => {
    const info = event.data.val() || {};
    const parents = await admin.database().ref(`devices/${event.params.id}/parents`).get();
    if (!parents.exists()) return; // The TV approves the first phone itself.
    await notify(event.params.id, {
      type: "pending",
      title: "A new phone wants to pair with your TV",
      body: `${info.name || "A phone"} is asking to control the TV. Approve it only if it's yours.`,
      uid: event.params.uid,
      name: info.name || "Phone",
    });
  },
);

/**
 * A phone or the web app changed the TV's settings: tells the other parents who changed what,
 * so extra time or TV hours can't be changed quietly. Changes the TV makes itself (parent mode
 * from the lock screen, clearing a used emergency code) have their own alerts.
 */
exports.settingsChanged = onValueWritten(
  { ref: "/devices/{id}/config", ...db },
  async (event) => {
    const before = event.data.before.val();
    const after = event.data.after.val();
    if (!before || !after) return; // First config from the TV, or the TV was removed.
    const device = admin.database().ref(`devices/${event.params.id}`);
    const timeZone = (await device.child("status/timeZone").get()).val();
    const changes = describeChanges(before, after, timeZone, Date.now());
    if (changes.length === 0) return;
    const uid = changedBy(before, after);
    const tvUid = (await device.child("tvUid").get()).val();
    if (uid && uid === tvUid) return;
    let who = "A phone with an older TV Guard version";
    if (uid) {
      const name = (await device.child(`parents/${uid}/name`).get()).val();
      who = typeof name === "string" && name ? name : "A paired phone";
    }
    await notify(event.params.id, {
      type: "settings",
      title: "TV settings changed",
      body: sentence(who, changes),
    }, uid);
  },
);

/** A phone was added as a parent: every other parent hears about it. */
exports.phonePaired = onValueCreated(
  { ref: "/devices/{id}/parents/{uid}", ...db },
  async (event) => {
    const info = event.data.val() || {};
    await notify(event.params.id, {
      type: "paired",
      title: "A new phone can now control the TV",
      body: `${info.name || "A phone"} was added. If it isn't yours, remove it under Family in TV Guard.`,
    }, event.params.uid);
  },
);

/**
 * Things the TV reports as events: unlocks and failed unlock attempts on the lock screen,
 * parent mode starting and ending, and times TV Guard wasn't running.
 */
exports.lockScreenEvent = onValueCreated(
  { ref: "/devices/{id}/events/{eventId}", ...db },
  async (event) => {
    const info = event.data.val() || {};
    const messages = {
      ...eventMessages(info),
      unlock: ["The TV was unlocked", "Someone used a one-time unlock code. The TV is unlocked for 30 minutes."],
      emergency: [
        "The TV was unlocked with the emergency code",
        "The TV is unlocked for 30 minutes. The emergency code won't work again; set a new one in TV Guard.",
      ],
      failed: ["Wrong unlock code on the TV", "Someone typed a wrong arrow code on the TV lock screen."],
    };
    const [title, body] = messages[info.type] || ["TV Guard", "Something happened on the TV lock screen."];
    const type = info.type === "parentOn" || info.type === "parentOff" ? "parent" : info.type || "event";
    await notify(event.params.id, { type, title, body });
    await event.data.ref.remove();
  },
);

/**
 * Every 10 minutes: tells parents when a TV has stopped checking in for 20 minutes,
 * sends the weekly report on Sunday at 8 pm TV time, and trims old history and logs.
 */
exports.checkTvs = onSchedule({ schedule: "every 10 minutes", region: db.region }, async () => {
  const devices = (await admin.database().ref("devices").get()).val() || {};
  const now = Date.now();
  for (const [id, device] of Object.entries(devices)) {
    if (!device) continue;
    // Logs sent from the TV for troubleshooting are kept for 7 days.
    if (device.logs && now - (Number(device.logs.at) || 0) > 7 * 86400000) {
      await admin.database().ref(`devices/${id}/logs`).remove();
    }
    if (!device.tokens) continue;
    const status = device.status || {};
    const alerts = device.alerts || {};
    const updates = {};
    try {
      const seen = Number(status.updatedAt) || 0;
      if (seen > 0 && !status.released && now - seen > OFFLINE_AFTER_MS && alerts.offlineFor !== seen) {
        updates["alerts/offlineFor"] = seen;
        await notify(id, {
          type: "offline",
          title: "The TV stopped checking in",
          body: "It may be switched off, offline, or TV Guard stopped. Open TV Guard and tap Sync now to check.",
        });
      }

      const local = localParts(status.timeZone, new Date(now));
      if (local.weekday === "Sun" && local.hour === 20 && alerts.weeklyFor !== local.date) {
        updates["alerts/weeklyFor"] = local.date;
        await notify(id, { type: "weekly", title: "This week's TV time", body: weeklyReport(device, local.date) });
      }

      const oldest = new Date(now - 14 * 86400000).toISOString().slice(0, 10);
      for (const day of Object.keys(device.appHistory || {})) {
        if (day < oldest) updates[`appHistory/${day}`] = null;
      }
      for (const day of Object.keys(device.history || {})) {
        if (day < oldest) updates[`history/${day}`] = null;
      }
    } catch (e) {
      logger.error(`Check failed for a TV`, e);
    }
    if (Object.keys(updates).length > 0) await admin.database().ref(`devices/${id}`).update(updates);
  }
});
