# Publish PoolNoodle TV and install it on an Android-based Fire TV Stick 4K

The [TV fork](https://github.com/seanbrown-com/PoolNoodle-Android-TV/tree/codex/video-captions) builds the app.
The [server guide](PROXMOX.md) covers the separate Immich and PoolNoodle deployment.
To install an existing release, skip to step 2.

## 1. Publish a new version with GitHub Actions

Complete the [one-time signing setup](https://github.com/seanbrown-com/PoolNoodle-Android-TV/blob/codex/video-captions/RELEASING.md)
in the TV fork. Keep an encrypted backup of the original PKCS12 file and store its password separately.
Only the signing job needs the two secrets. Keep all home server addresses and credentials out of the app.

In the TV checkout, start from the reviewed branch with a clean working tree. For example, to prepare the next patch release after 1.0.0, run these commands in Bash.

```bash
cd ~/Documents/git/seanbrown-com/PoolNoodle-Android-TV
git switch codex/video-captions
git fetch origin --tags
git pull --ff-only
./create-release.sh 1.0.1
git show HEAD
```

Use the version you intend to publish. The helper increments the Android version code for a new version and creates a local tag.
Check the changes, then run the atomic push command printed by the helper.
Follow **Publish PoolNoodle TV** in [Actions](https://github.com/seanbrown-com/PoolNoodle-Android-TV/actions).
The workflow tests, builds, signs, checks the certificate and publishes the APK and checksum to GitHub.
It does not upload to app stores.

## 2. Download and verify the signed APK

Use the [release page](https://github.com/seanbrown-com/PoolNoodle-Android-TV/releases) or run this in a Mac Bash terminal.
These commands use the latest full release. To pin a version, replace `latest/download` with `download/poolnoodle-tv-1.0.0`.
The older `install-fire-tv.sh` defaults to upstream Immich TV.

```bash
BASE=https://github.com/seanbrown-com/PoolNoodle-Android-TV/releases/latest/download
OUT=$(mktemp -d)
PACKAGE=com.seanbrown.poolnoodle.tv
APK="$OUT/PoolNoodle-TV.apk"
curl -fSL "$BASE/PoolNoodle-TV.apk" -o "$APK" &&
  curl -fSL "$BASE/PoolNoodle-TV.apk.sha256" -o "$APK.sha256" &&
  (cd "$OUT" && shasum -a 256 -c PoolNoodle-TV.apk.sha256)
```

Proceed only when verification prints `PoolNoodle-TV.apk: OK`. With Android Build Tools installed,
`apksigner verify --print-certs "$APK"` should also show this signer certificate SHA-256 digest.

```text
22d2ca2e86ceb199fd653e04e082dfb959fe79f741199b6002269f1f7d9fa8fa
```

The release uses `com.seanbrown.poolnoodle.tv`. The new debug package uses
`com.seanbrown.poolnoodle.tv.debug`. Both install alongside earlier test builds and Immich TV.
Install [Android SDK Platform Tools](https://developer.android.com/tools/releases/platform-tools) if needed.
On the Mac with the PoolNoodle TV emulator, reuse its tools in the same shell.

```bash
export PATH="$HOME/Library/Application Support/PoolNoodle TV/sdk/platform-tools:$PATH"
adb version
```

## 3. Enable ADB on one Fire TV Stick 4K

1. Connect the Mac and Fire Stick to the same trusted LAN. Avoid guest Wi-Fi with client isolation. Make sure the stick can reach the PoolNoodle gateway from its own network.
2. On the TV open **Settings → My Fire TV → About**. If **Developer Options** is hidden, highlight the device name and press the center/select button seven times. Go back one level.
3. Under **Developer Options** turn on **ADB Debugging**. Use the network ADB method in [Amazon’s connection guide](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device.html). You do not need to enable installation permissions for an unrelated downloader app.
4. Find the stick’s IPv4 address at **Settings → My Fire TV → About → Network**. Use the stick’s IP for ADB. The server address is used later inside PoolNoodle.

## 4. Install or update the exact APK

Keep the TV awake and visible. Substitute the stick’s IP. Target it explicitly so the Mac emulator and other sticks are unaffected.

```bash
TV=192.168.1.91:5555
adb connect "$TV"
```

Approve the debugging prompt on the TV only for your computer. Run `adb connect "$TV"` again if necessary. Check that `adb devices -l` shows this IP as `device`. The current checkout requires API 24 or newer. Check that the supported ABI list includes an ARM ABI in the APK.

```bash
adb devices -l
adb -s "$TV" shell getprop ro.build.version.sdk
adb -s "$TV" shell getprop ro.product.cpu.abilist
adb -s "$TV" shell pm list packages "$PACKAGE"
ls -lh "$APK"
```

An empty package list is normal on first install. Keep the existing apps in place.

```bash
adb -s "$TV" install -r "$APK"
```

Expect **Success**. The `-r` flag requests an in-place update that keeps app data for a compatible package and signer. Review [Amazon’s install instructions](https://developer.amazon.com/docs/fire-tv/installing-and-running-your-app.html). Verify the installed version and launch it.

```bash
adb -s "$TV" shell dumpsys package "$PACKAGE" | grep -E 'versionCode=|versionName='
adb -s "$TV" shell am start -n "$PACKAGE/nl.giejay.android.tv.immich.MainActivity"
```

You can also use **Settings → Applications → Manage Installed Applications → PoolNoodle → Launch application**. Sideloaded apps can take time to appear in the home row.

## 5. Sign in, verify playback and finish

1. Enter the gateway’s **base URL**, for example `https://video.example.net` or `http://192.168.1.60:2284` on a trusted home network. Replace the address with your server. Omit `/api` and `/tv`. The Mac emulator address `10.0.2.2` and `localhost` do not point to your server from a physical stick. The default Mac Docker test stack binds to loopback. Use the [VM gateway setup](PROXMOX.md#9-create-the-owner-account-and-enable-home-access) for access from other devices.
2. Sign in with your Immich email and password. Check that the account can see your videos. Close and reopen PoolNoodle to confirm it remembers the session. No API key is needed for this TV sign-in.
3. Open **Timeline**, **Seasonal**, **Events → Concerts**, **Search** and a video album. Look for rectangular previews with durations, text below the picture and no play overlay. Pause the remote on a tile for a moment, then move Right and confirm the silent preview follows. Press OK to play. Test captions on a recording with a known transcript and check that Back returns to browsing.
4. Disconnect and turn **ADB Debugging** off on the stick. Repeat steps 3–5 with the next stick’s IP.

```bash
adb disconnect "$TV"
```

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `unauthorized` or `offline` | Wake the stick, verify its IP, disconnect and reconnect, then approve the TV prompt. Check LAN isolation and local firewall rules. Never expose ADB to the internet. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The installed package uses another signing key. Recover the old key, use the separate debug ID or plan a deliberate migration. Uninstalling deletes local settings and remembered login. |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | Raise `versionCode`, rebuild and sign with the same key. |
| `NO_MATCHING_ABIS` or `OLDER_SDK` | Compare the APK’s `aapt dump badging` output to the stick’s reported ABI and API level. An x86-only emulator build cannot run on an ARM stick. |
| Login works but clouds or clips are missing | Check the gateway port, the signed-in library owner, companion API and indexer status. Verify the same video at `/tv` in a browser. |
| Black picture, audio only or stuttering | Check the original codec, transcode job status and LAN throughput. Try an H.264/AAC compatibility encode on the server. |
| Certificate error | Check the hostname, device time and full certificate chain. Use a certificate trusted by the Fire Stick. |
