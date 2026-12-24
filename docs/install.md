## Installing DanceHost

Everyone needs Spotify Premium and a free Spotify developer app of their own. The app walks you through that setup
when you first open it, and the [user guide](https://github.com/fbattke-de/dancehost/blob/main/docs/user-guide.md)
describes it too.

### Android

Download `DanceHost-<version>.apk` on the phone, open it, and allow the installation when Android asks. Installing
a newer version over an older one keeps your data.

### iPhone

`DanceHost-<version>-unsigned.ipa` is not signed, and iPhones only install signed apps. You sign it with your own
Apple ID while installing it, which is free. You need a Windows PC or a Mac and a USB cable.

**With [Sideloadly](https://sideloadly.io)**

1. Install Sideloadly on the computer. On Windows it also needs the versions of iTunes and iCloud linked on its page,
   not the ones from the Microsoft Store.
2. Connect the iPhone by cable, unlock it and tap Trust.
3. Drag the `.ipa` file into Sideloadly, enter your Apple ID and click Start.

**Or with [AltStore Classic](https://faq.altstore.io)**

1. Install AltServer on the computer and use it to put AltStore on the iPhone, as described on its page.
2. Download the `.ipa` file on the iPhone. In AltStore, open My Apps, tap + and pick the file.

**Then, with either tool**

1. On the iPhone, open Settings > General > VPN & Device Management, tap your Apple ID and tap Trust.
2. Turn on Settings > Privacy & Security > Developer Mode. The iPhone restarts.
3. Open DanceHost and follow the setup. **Take the bundle ID from the app's setup page**, not from another guide:
   the signing tool usually changes it (AltStore adds your Apple team ID), and Spotify needs the exact one for the
   direct connection to the Spotify app. If you skip that step, the app controls playback online instead.

**Good to know**

- With a free Apple ID the app stops opening after 7 days. Both tools can renew it automatically while the computer
  is on and the iPhone is in the same Wi-Fi. Sign it again with the same Apple ID, and your data stays.
- A free Apple ID allows 3 such apps on an iPhone at a time; AltStore itself counts as one.
- These tools are not from us, and they need your Apple ID password. A separate Apple ID just for this is safer.
- Apple has blocked some free Apple IDs from signing apps. The installation then fails with error `0xe8008024` or
  `0xe8008018`. We know of no fix; people report that a different Apple ID works.
- No signing at all: use the web version. It runs in Safari and can be added to the Home Screen, but it only works
  while it is open on the screen.
