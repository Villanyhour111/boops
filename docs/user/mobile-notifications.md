# Mobile notifications

Sign in to Boops Connect, link your environments, and enable **Device Notifications** in **Settings → Notifications** to receive alerts when a bot replies, fails, needs approval, or asks for input. Tap a notification to open its conversation. Your environment must have agent activity publishing enabled.

Only a bot's conversations notify: its main chat and chats you start beside it. Routines, the Heartbeat, helpers, and threads in plain projects stay quiet and out of the activity card; when a routine has something for you, the bot tells you in its main chat. Talk between bots stays quiet too: it folds into a "Talked with" row in the chat, and a bot notifies you about it only when you need to act or were waiting for the answer. A turn that ends without the bot saying anything sends nothing.

Enable **Live Activity Updates** on iOS, **Agent Live Updates** on Android 16 and newer, or **Ongoing Agent Activity** on older Android versions to follow work without opening the app. Finished results remain visible for up to 15 minutes. You can dismiss an Android activity card without disabling alerts; turn off the same switch to stop future cards.

On iPhone, a bot's reply arrives like a message from that bot, with its name, avatar, and the start of what it said. The preview is encrypted on your environment for your phone, so Boops Connect and Apple only carry text they can't read. Your phone has to connect to an environment once before its previews appear; until then you'll see "Sent you a message".

On iPhone you can also answer from the notification: press and hold it, then choose **Approve** or **Deny** for an approval, or **Reply** when the bot asks one open question. Boops opens to the conversation and sends your answer; if the request was already answered on another device, it tells you. Requests with choices or several questions open the conversation instead.

Ordinary alerts stay quiet while the mobile app is in the foreground. Ongoing activity continues to update. Viewing a thread on another device does not silence your phone's alerts.

Android notifications require Android 7.0 or newer and Google Play services. Android 16 and newer can promote ongoing activity to a Live Update, subject to system settings and device support. Other devices show a regular ongoing notification. If Live Updates don't appear on Android 16 or newer, check **Live Update Settings** in Boops' **Settings → Notifications**. Android 7's battery-saving modes can delay removal of expired cards.

Notification permission and Android notification channels are controlled in system Settings. Background delivery requires Boops Connect; a direct or Tailscale connection alone does not enable push notifications. The mobile app does not need to maintain a connection to your environment. Force-stopping the Android app in system Settings prevents push delivery until you open it again.
