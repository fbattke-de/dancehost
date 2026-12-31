package app.spotifyparty.appremote

import com.spotify.android.appremote.api.ConnectionParams
import com.spotify.android.appremote.api.Connector
import com.spotify.android.appremote.api.SpotifyAppRemote
import com.spotify.protocol.client.CallResult
import com.spotify.protocol.types.PlayerState
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Talks to the Spotify app on this phone directly (no internet needed for the commands),
 * using Spotify's App Remote SDK.
 */
class SpotifyAppRemoteModule : Module() {
  private var remote: SpotifyAppRemote? = null
  private var phoneMute: PhoneMute? = null

  private fun stateMap(s: PlayerState): Map<String, Any?> = mapOf(
    "trackUri" to s.track?.uri,
    "trackName" to s.track?.name,
    "artist" to s.track?.artist?.name,
    "durationMs" to s.track?.duration,
    "positionMs" to s.playbackPosition,
    "isPaused" to s.isPaused,
  )

  private fun <T> CallResult<T>.toPromise(promise: Promise) {
    setResultCallback { promise.resolve(null) }
    setErrorCallback { e -> promise.reject(CodedException("E_SPOTIFY", e.message ?: e.toString(), e)) }
  }

  private fun needRemote(promise: Promise): SpotifyAppRemote? {
    val r = remote
    if (r == null || !r.isConnected) {
      promise.reject(CodedException("E_NOT_CONNECTED", "Not connected to the Spotify app", null))
      return null
    }
    return r
  }

  override fun definition() = ModuleDefinition {
    Name("SpotifyAppRemote")

    // Also brings the sound back if the app was closed while it was off.
    OnCreate { phoneMute = appContext.reactContext?.let { PhoneMute(it.applicationContext) }?.also { it.unmute() } }
    OnActivityEntersForeground { phoneMute?.unmute() }
    OnActivityDestroys { phoneMute?.unmute() }
    OnDestroy { phoneMute?.unmute() }

    Function("mute") { phoneMute?.mute() == true }
    Function("unmute") { phoneMute?.unmute() }

    Function("isSpotifyInstalled") {
      SpotifyAppRemote.isSpotifyInstalled(appContext.reactContext ?: return@Function false)
    }

    Function("isConnected") { remote?.isConnected == true }

    AsyncFunction("connect") { clientId: String, redirectUri: String, showAuthView: Boolean, promise: Promise ->
      val ctx = appContext.currentActivity ?: appContext.reactContext
      if (ctx == null) {
        promise.reject(CodedException("E_NO_CONTEXT", "App not ready", null))
        return@AsyncFunction
      }
      remote?.let { SpotifyAppRemote.disconnect(it) }
      val params = ConnectionParams.Builder(clientId).setRedirectUri(redirectUri).showAuthView(showAuthView).build()
      SpotifyAppRemote.connect(ctx, params, object : Connector.ConnectionListener {
        override fun onConnected(appRemote: SpotifyAppRemote) {
          remote = appRemote
          promise.resolve(null)
        }

        override fun onFailure(error: Throwable) {
          remote = null
          promise.reject(CodedException("E_CONNECT", "${error.javaClass.simpleName}: ${error.message ?: ""}", error))
        }
      })
    }.runOnQueue(expo.modules.kotlin.functions.Queues.MAIN)

    Function("disconnect") {
      remote?.let { SpotifyAppRemote.disconnect(it) }
      remote = null
    }

    AsyncFunction("play") { uri: String, promise: Promise -> needRemote(promise)?.playerApi?.play(uri)?.toPromise(promise) }
    AsyncFunction("queue") { uri: String, promise: Promise -> needRemote(promise)?.playerApi?.queue(uri)?.toPromise(promise) }
    AsyncFunction("skipNext") { promise: Promise -> needRemote(promise)?.playerApi?.skipNext()?.toPromise(promise) }
    AsyncFunction("pause") { promise: Promise -> needRemote(promise)?.playerApi?.pause()?.toPromise(promise) }
    AsyncFunction("resume") { promise: Promise -> needRemote(promise)?.playerApi?.resume()?.toPromise(promise) }
    AsyncFunction("seekTo") { ms: Double, promise: Promise -> needRemote(promise)?.playerApi?.seekTo(ms.toLong())?.toPromise(promise) }

    AsyncFunction("getPlayerState") { promise: Promise ->
      val r = needRemote(promise) ?: return@AsyncFunction
      r.playerApi.playerState
        .setResultCallback { s -> promise.resolve(stateMap(s)) }
        .setErrorCallback { e -> promise.reject(CodedException("E_SPOTIFY", e.message ?: e.toString(), e)) }
    }
  }
}
