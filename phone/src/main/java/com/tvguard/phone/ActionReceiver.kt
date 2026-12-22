package com.tvguard.phone

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.auth.FirebaseAuth

/**
 * The buttons on "ask for more time" and "new phone" notifications.
 *
 * They open TV Guard, which asks for the fingerprint first and then runs the button
 * ([perform]). They used to work straight from the notification once the phone was unlocked,
 * so anyone who knew the phone's PIN could give extra time.
 */
class ActionReceiver : BroadcastReceiver() {

    /** Buttons on notifications shown by an older version still land here; they now do nothing. */
    override fun onReceive(context: Context, intent: Intent) = Unit

    companion object {
        private const val ACTION_ANSWER = "com.tvguard.phone.ANSWER"
        private const val ACTION_APPROVE = "com.tvguard.phone.APPROVE"
        private const val ACTION_DENY = "com.tvguard.phone.DENY"
        private const val EXTRA_NOTIFICATION = "notification"
        private const val EXTRA_REQUEST_AT = "requestAt"
        private const val EXTRA_REASON = "reason"
        private const val EXTRA_MINUTES = "minutes"
        private const val EXTRA_UID = "uid"
        private const val EXTRA_NAME = "name"

        fun isAction(intent: Intent) = intent.action in setOf(ACTION_ANSWER, ACTION_APPROVE, ACTION_DENY)

        /** Runs a notification button once the parent has been checked. [done] gets a message to show. */
        fun perform(context: Context, intent: Intent, done: (String) -> Unit) {
            val code = Cloud.code(context) ?: return
            if (!Cloud.isConfigured(context)) return
            NotificationManagerCompat.from(context).cancel(intent.getIntExtra(EXTRA_NOTIFICATION, 0))
            val run = {
                when (intent.action) {
                    ACTION_ANSWER -> {
                        val minutes = intent.getIntExtra(EXTRA_MINUTES, 0)
                        Cloud.answerRequest(
                            code,
                            intent.getLongExtra(EXTRA_REQUEST_AT, 0),
                            intent.getStringExtra(EXTRA_REASON) ?: "limit",
                            minutes,
                        ) { ok ->
                            done(
                                when {
                                    !ok -> "Couldn't reach the TV. Try again from the Home tab."
                                    minutes > 0 -> "Gave $minutes more minutes"
                                    else -> "Told the TV no"
                                }
                            )
                        }
                    }
                    ACTION_APPROVE -> {
                        val name = intent.getStringExtra(EXTRA_NAME) ?: "Phone"
                        Cloud.approvePhone(code, intent.getStringExtra(EXTRA_UID) ?: "", name)
                        done("$name can now control the TV")
                    }
                    ACTION_DENY -> {
                        Cloud.denyPhone(code, intent.getStringExtra(EXTRA_UID) ?: "")
                        done("Didn't add the phone")
                    }
                    else -> done("")
                }
            }
            val auth = FirebaseAuth.getInstance()
            if (auth.currentUser != null) run() else auth.signInAnonymously().addOnCompleteListener { run() }
        }

        /** Each button of each notification gets its own request code, so extras never mix. */
        private fun open(context: Context, intent: Intent, slot: Int): PendingIntent =
            PendingIntent.getActivity(
                context,
                intent.getIntExtra(EXTRA_NOTIFICATION, 0) * 4 + slot,
                intent.setClass(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )

        fun answer(context: Context, notification: Int, requestAt: Long, reason: String, minutes: Int) =
            open(
                context,
                Intent(ACTION_ANSWER)
                    .putExtra(EXTRA_NOTIFICATION, notification)
                    .putExtra(EXTRA_REQUEST_AT, requestAt)
                    .putExtra(EXTRA_REASON, reason)
                    .putExtra(EXTRA_MINUTES, minutes),
                slot = minutes / 15,
            )

        fun approve(context: Context, notification: Int, uid: String, name: String) =
            open(
                context,
                Intent(ACTION_APPROVE)
                    .putExtra(EXTRA_NOTIFICATION, notification)
                    .putExtra(EXTRA_UID, uid)
                    .putExtra(EXTRA_NAME, name),
                slot = 0,
            )

        fun deny(context: Context, notification: Int, uid: String) =
            open(
                context,
                Intent(ACTION_DENY).putExtra(EXTRA_NOTIFICATION, notification).putExtra(EXTRA_UID, uid),
                slot = 1,
            )
    }
}
