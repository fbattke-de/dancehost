package app.spotifyparty.appremote;

import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;

/**
 * Mutes the media sound of this phone for a moment, while queued songs are skipped. The sound must
 * always come back: after {@link #MAX_MS} by itself, whatever the rest of the app does, and when the
 * app was closed meanwhile, as soon as it is opened again. Android keeps the volume while muted.
 */
final class PhoneMute {
  /** The longest the sound stays off without another call to {@link #mute}. */
  static final long MAX_MS = 4000;
  private static final int MUSIC = AudioManager.STREAM_MUSIC;
  private static final String VOLUME = "volumeBefore";

  private final AudioManager audio;
  private final SharedPreferences saved;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final Runnable timeUp = this::unmute;

  PhoneMute(Context context) {
    audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
    saved = context.getSharedPreferences("phone_mute", Context.MODE_PRIVATE);
  }

  /** True while this app has the sound off. Called again, it only stays off for longer. */
  @SuppressLint("ApplySharedPref") // Must be on the disk before the sound goes off.
  synchronized boolean mute() {
    try {
      if (!ours()) {
        // Off already, by the user: leave it alone.
        if (audio.isVolumeFixed() || audio.isStreamMute(MUSIC) || audio.getStreamVolume(MUSIC) == 0) return false;
        if (!mayChangeVolume()) return false;
        saved.edit().putInt(VOLUME, audio.getStreamVolume(MUSIC)).commit();
        audio.adjustStreamVolume(MUSIC, AudioManager.ADJUST_MUTE, 0);
        if (!audio.isStreamMute(MUSIC)) {
          saved.edit().remove(VOLUME).apply();
          return false;
        }
      }
    } catch (RuntimeException e) {
      unmute();
      return false;
    }
    handler.removeCallbacks(timeUp);
    handler.postDelayed(timeUp, MAX_MS);
    return true;
  }

  /** Puts the sound back as it was, if this app turned it off. */
  synchronized void unmute() {
    handler.removeCallbacks(timeUp);
    if (!ours()) return;
    try {
      // Not muted any more: the user pressed a volume key meanwhile, and that wins.
      if (audio.isStreamMute(MUSIC)) {
        audio.adjustStreamVolume(MUSIC, AudioManager.ADJUST_UNMUTE, 0);
        if (audio.getStreamVolume(MUSIC) == 0) audio.setStreamVolume(MUSIC, saved.getInt(VOLUME, 1), 0);
      }
      if (!audio.isStreamMute(MUSIC)) {
        saved.edit().remove(VOLUME).apply();
        return;
      }
    } catch (RuntimeException e) {
      // Try again below.
    }
    handler.postDelayed(timeUp, 1000);
  }

  private boolean ours() {
    return saved.contains(VOLUME);
  }

  /**
   * Android 17 ignores volume changes, also the one that brings the sound back, unless the app is on
   * the screen or runs its service for the background.
   */
  private static boolean mayChangeVolume() {
    ActivityManager.RunningAppProcessInfo me = new ActivityManager.RunningAppProcessInfo();
    ActivityManager.getMyMemoryState(me);
    return me.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE;
  }
}
