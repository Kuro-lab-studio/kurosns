# KURO SNS native call background plugin

- Android: maintains an ongoing microphone foreground service with a persistent call notification while an Agora call is active.
- iOS: configures AVAudioSession for voice chat; the host app must include the audio background mode.
- This plugin does not claim to keep a process alive after the user force-quits the app. Incoming-call wake-up after suspension/termination requires APNs VoIP PushKit credentials and server-side VoIP push delivery.

The web client calls `start({ title, callId })` immediately before acquiring/publishing Agora tracks and `stop()` after the call ends.
