import AVFoundation
import ExpoModulesCore
import SpotifyiOS
import UIKit

/**
 * iPhone side of the direct connection to the Spotify app (Spotify iOS SDK, SPTAppRemote).
 * Same JS interface as the Android module, plus:
 * - setAccessToken: iOS needs an access token with the app-remote-control scope to connect. The app
 *   passes the token it already has from the normal login.
 * - handleAuthUrl: when the app had to ask Spotify for a token (connect with showAuthView), Spotify
 *   opens spotifyparty://callback#access_token=… and the app hands that link to this module.
 *
 * - startBackgroundAudio / stopBackgroundAudio: keep the app running in the background during a
 *   party (iOS's counterpart of the Android foreground service), see BackgroundAudio below.
 *
 * If iOS drops the connection while the app is in the background, the app carries on through the
 * internet (Web API) and reconnects when it comes back to the front.
 */
public class SpotifyAppRemoteModule: Module {
  private var remote: SPTAppRemote?
  private var clientId = ""
  private var redirectUri = ""
  private var accessToken: String?
  /** The connect() call waiting for Spotify. */
  private var pending: Promise?
  /** connect() may open Spotify for a token once if connecting with the app's own token fails. */
  private var mayAuthorize = false
  private var timeout: DispatchWorkItem?
  private lazy var bridge = DelegateBridge(owner: self)
  private let keepAlive = BackgroundAudio()

  public func definition() -> ModuleDefinition {
    Name("SpotifyAppRemote")

    // Signing tools like AltStore change the bundle ID, so the setup page shows the real one.
    Function("getBundleId") { () -> String in
      Bundle.main.bundleIdentifier ?? ""
    }

    Function("isSpotifyInstalled") { () -> Bool in
      let check = { UIApplication.shared.canOpenURL(URL(string: "spotify:")!) }
      return Thread.isMainThread ? check() : DispatchQueue.main.sync(execute: check)
    }

    // SPTAppRemote and the module's own state are only used on the main thread; these two
    // functions are called on the JS thread, so they hop over.
    Function("isConnected") { () -> Bool in
      let check = { self.remote?.isConnected == true }
      return Thread.isMainThread ? check() : DispatchQueue.main.sync(execute: check)
    }

    Function("setAccessToken") { (token: String) in
      // Queued on the main thread before any connect() that follows it, so connect() sees it.
      DispatchQueue.main.async { self.accessToken = token }
    }

    AsyncFunction("connect") { (clientId: String, redirectUri: String, showAuthView: Bool, promise: Promise) in
      self.connect(clientId: clientId, redirectUri: redirectUri, showAuthView: showAuthView, promise: promise)
    }.runOnQueue(.main)

    AsyncFunction("handleAuthUrl") { (url: String, promise: Promise) in
      promise.resolve(self.handleAuthUrl(url))
    }.runOnQueue(.main)

    Function("disconnect") {
      DispatchQueue.main.async {
        self.finish(error: ("E_CONNECT", "Disconnected"))
        self.remote?.disconnect()
      }
    }

    AsyncFunction("play") { (uri: String, promise: Promise) in
      self.player(promise)?.play(uri, callback: self.done(promise))
    }.runOnQueue(.main)
    AsyncFunction("queue") { (uri: String, promise: Promise) in
      self.player(promise)?.enqueueTrackUri(uri, callback: self.done(promise))
    }.runOnQueue(.main)
    AsyncFunction("skipNext") { (promise: Promise) in
      self.player(promise)?.skip(toNext: self.done(promise))
    }.runOnQueue(.main)
    AsyncFunction("pause") { (promise: Promise) in
      self.player(promise)?.pause(self.done(promise))
    }.runOnQueue(.main)
    AsyncFunction("resume") { (promise: Promise) in
      self.player(promise)?.resume(self.done(promise))
    }.runOnQueue(.main)
    AsyncFunction("seekTo") { (ms: Double, promise: Promise) in
      self.player(promise)?.seek(toPosition: Int(ms), callback: self.done(promise))
    }.runOnQueue(.main)

    AsyncFunction("getPlayerState") { (promise: Promise) in
      self.player(promise)?.getPlayerState { result, error in
        if let error = error {
          promise.reject("E_SPOTIFY", error.localizedDescription)
        } else if let state = result as? SPTAppRemotePlayerState {
          promise.resolve(Self.stateMap(state))
        } else {
          promise.reject("E_SPOTIFY", "No player state")
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("startBackgroundAudio") { (promise: Promise) in
      do {
        try self.keepAlive.start()
        promise.resolve(nil)
      } catch {
        promise.reject("E_AUDIO", error.localizedDescription)
      }
    }.runOnQueue(.main)

    Function("stopBackgroundAudio") {
      DispatchQueue.main.async { self.keepAlive.stop() }
    }

    OnDestroy {
      DispatchQueue.main.async {
        self.keepAlive.stop()
        self.remote?.disconnect()
      }
    }
  }

  // MARK: Connection

  private func connect(clientId: String, redirectUri: String, showAuthView: Bool, promise: Promise) {
    guard let redirect = URL(string: redirectUri) else {
      promise.reject("E_CONNECT", "Invalid redirect URI")
      return
    }
    if remote == nil || clientId != self.clientId || redirectUri != self.redirectUri {
      remote?.disconnect()
      let config = SPTConfiguration(clientID: clientId, redirectURL: redirect)
      let r = SPTAppRemote(configuration: config, logLevel: .error)
      r.delegate = bridge
      remote = r
      self.clientId = clientId
      self.redirectUri = redirectUri
    }
    guard let r = remote else { return }
    if r.isConnected {
      promise.resolve(nil)
      return
    }
    finish(error: ("E_CONNECT", "Replaced by a new connection attempt"))
    pending = promise
    mayAuthorize = showAuthView
    startTimeout(seconds: 20)
    if let token = accessToken {
      r.connectionParameters.accessToken = token
      r.connect()
    } else {
      authorizeOrFail(message: "No access token")
    }
  }

  /** Opens Spotify to get a token (only when allowed); otherwise the connection attempt fails. */
  private func authorizeOrFail(message: String) {
    guard mayAuthorize, let r = remote else {
      finish(error: ("E_CONNECT", message))
      return
    }
    mayAuthorize = false
    // Opens the Spotify app, which resumes what it played last and sends the token back through
    // spotifyparty://callback. The user may take a while there: wait up to 2 minutes.
    startTimeout(seconds: 120)
    r.authorizeAndPlayURI("") { [weak self] ok in
      if !ok { self?.finish(error: ("E_CONNECT", "Couldn't open the Spotify app")) }
    }
  }

  private func handleAuthUrl(_ urlString: String) -> Bool {
    guard let url = URL(string: urlString), let r = remote,
          let params = r.authorizationParameters(from: url) else { return false }
    if let token = params[SPTAppRemoteAccessTokenKey] {
      accessToken = token
      r.connectionParameters.accessToken = token
      startTimeout(seconds: 20)
      r.connect()
    } else {
      let msg = params[SPTAppRemoteErrorDescriptionKey] ?? params[SPTAppRemoteErrorKey] ?? "Spotify refused the connection"
      finish(error: ("E_CONNECT", msg))
    }
    return true
  }

  private func startTimeout(seconds: Double) {
    timeout?.cancel()
    let item = DispatchWorkItem { [weak self] in
      self?.finish(error: ("E_CONNECT", "The Spotify app didn't answer"))
    }
    timeout = item
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: item)
  }

  /** Settles the waiting connect() call, if any. */
  private func finish(error: (String, String)?) {
    timeout?.cancel()
    timeout = nil
    guard let p = pending else { return }
    pending = nil
    if let e = error {
      p.reject(e.0, e.1)
    } else {
      p.resolve(nil)
    }
  }

  fileprivate func didConnect() {
    finish(error: nil)
  }

  fileprivate func didFail(_ error: Error?) {
    guard pending != nil else { return }
    // Spotify not running, or our token isn't accepted: ask Spotify for one if allowed.
    authorizeOrFail(message: error?.localizedDescription ?? "Connection failed")
  }

  // MARK: Commands

  private func player(_ promise: Promise) -> SPTAppRemotePlayerAPI? {
    guard let r = remote, r.isConnected, let api = r.playerAPI else {
      promise.reject("E_NOT_CONNECTED", "Not connected to the Spotify app")
      return nil
    }
    return api
  }

  private func done(_ promise: Promise) -> SPTAppRemoteCallback {
    return { _, error in
      if let error = error {
        promise.reject("E_SPOTIFY", error.localizedDescription)
      } else {
        promise.resolve(nil)
      }
    }
  }

  private static func stateMap(_ s: SPTAppRemotePlayerState) -> [String: Any?] {
    return [
      "trackUri": s.track.uri,
      "trackName": s.track.name,
      "artist": s.track.artist.name,
      "durationMs": Int(s.track.duration),
      "positionMs": s.playbackPosition,
      "isPaused": s.isPaused,
    ]
  }
}

/** SPTAppRemote's delegates must be NSObjects; this forwards to the module. */
private final class DelegateBridge: NSObject, SPTAppRemoteDelegate {
  weak var owner: SpotifyAppRemoteModule?
  init(owner: SpotifyAppRemoteModule) { self.owner = owner }

  func appRemoteDidEstablishConnection(_ appRemote: SPTAppRemote) { owner?.didConnect() }
  func appRemote(_ appRemote: SPTAppRemote, didFailConnectionAttemptWithError error: Error?) { owner?.didFail(error) }
  // Required by Spotify's SDK. The app notices a lost connection by itself: isConnected is false then.
  func appRemote(_ appRemote: SPTAppRemote, didDisconnectWithError error: Error?) {}
}

/**
 * Keeps the app running in the background while a party plays: iOS suspends apps that aren't in
 * front unless they play audio (background mode "audio" in Info.plist). This plays silence, mixed
 * with other apps so it never interrupts or ducks Spotify, and doesn't show up as "Now Playing".
 * If another app's audio interrupts it, it starts again as soon as iOS allows.
 */
private final class BackgroundAudio {
  private var engine: AVAudioEngine?
  private var node: AVAudioPlayerNode?
  private var buffer: AVAudioPCMBuffer?  // kept alive while it loops
  private var observers: [NSObjectProtocol] = []
  private(set) var running = false

  func start() throws {
    if running { return }
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
    try session.setActive(true)
    do {
      try startEngine()
    } catch {
      try? session.setActive(false, options: [.notifyOthersOnDeactivation])
      throw error
    }
    running = true
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      guard let self = self, self.running,
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            AVAudioSession.InterruptionType(rawValue: raw) == .ended else { return }
      self.restart()
    })
    observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      self?.engine = nil
      self?.restart()
    })
    observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] _ in
      self?.restart()
    })
  }

  func stop() {
    running = false
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers = []
    node?.stop()
    engine?.stop()
    node = nil
    engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
  }

  private func restart() {
    guard running else { return }
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
    try? AVAudioSession.sharedInstance().setActive(true)
    node?.stop()
    engine?.stop()
    engine = nil
    node = nil
    try? startEngine()
  }

  private func startEngine() throws {
    guard let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1),
          let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44_100) else {
      throw NSError(domain: "DanceHost", code: 1, userInfo: [NSLocalizedDescriptionKey: "Couldn't set up background audio"])
    }
    silence.frameLength = 44_100
    if let data = silence.floatChannelData {
      data[0].initialize(repeating: 0, count: Int(silence.frameLength))
    }
    let engine = AVAudioEngine()
    let node = AVAudioPlayerNode()
    engine.attach(node)
    engine.connect(node, to: engine.mainMixerNode, format: format)
    try engine.start()
    node.scheduleBuffer(silence, at: nil, options: .loops)
    node.play()
    self.engine = engine
    self.node = node
    self.buffer = silence
  }
}
