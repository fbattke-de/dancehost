# iOS side of the direct connection to the Spotify app (Spotify iOS SDK, SPTAppRemote).
# SpotifyiOS.xcframework is not in git: scripts/fetch-spotify-ios-sdk.sh downloads it here.
Pod::Spec.new do |s|
  s.name           = 'SpotifyAppRemote'
  s.version        = '0.1.0'
  s.summary        = 'Spotify App Remote for DanceHost'
  s.author         = 'DanceHost'
  s.homepage       = 'https://github.com/fbattke-de/dancehost'
  s.license        = { :type => 'GPL-3.0-only' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  unless File.exist?(File.join(__dir__, 'SpotifyiOS.xcframework'))
    raise 'SpotifyiOS.xcframework is missing: run scripts/fetch-spotify-ios-sdk.sh first.'
  end
  s.vendored_frameworks = 'SpotifyiOS.xcframework'

  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '*.swift'
end
