# Build and publish PoolNoodle TV, then install it on a Fire TV Stick 4K

This guide is for the **Android-based Fire OS sticks in your home** and the [PoolNoodle TV fork](https://github.com/seanbrown-com/PoolNoodle-Android-TV/tree/codex/video-captions). It covers a signed APK, an optional GitHub Release, and installation from a Mac over your local network. You can install directly without uploading anything. The [server guide](PROXMOX.md) covers the separate Immich and PoolNoodle deployment.

## 1. Choose the right package

| What you want | File | Android package |
| --- | --- | --- |
| Try the current build immediately | `pool-noodle/tools/home-videos/downloads/PoolNoodle-TV-launcher-debug.apk` on this Mac | `nl.giejay.android.tv.immich.debug` |
| Publish or maintain a stable household build | Your signed release APK from step 4 | `nl.giejay.android.tv.immich` |

Both launch as **PoolNoodle**. The project retains its original Android package ID for upgrades. Renaming the APK is safe. Changing the ID or signing key changes the update path. Do not use an AAB for an ADB install. The older `install-fire-tv.sh` downloads an upstream release by default. These instructions install the exact file you select.

**Quick test on this Mac.** In Terminal, run `bash` and set the following variables, then go to **step 6**. Android’s platform tools from the existing emulator installation are sufficient. This debug APK lives outside version control.

```bash
export ANDROID_HOME="$HOME/Library/Application Support/PoolNoodle TV/sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
APK="$HOME/Documents/git/seanbrown-com/pool-noodle/tools/home-videos/downloads/PoolNoodle-TV-launcher-debug.apk"
PACKAGE=nl.giejay.android.tv.immich.debug
test -s "$APK" && shasum -a 256 "$APK"
adb version
```

## 2. Prepare the release build

1. On the Mac use the **TV checkout**, a sibling of the server repo. It contains the PoolNoodle changes and the player code in `mediaslider/`. The PoolNoodle work is on `codex/video-captions`. For a fresh checkout, use `git clone --branch codex/video-captions https://github.com/seanbrown-com/PoolNoodle-Android-TV.git` from the parent directory.
2. Open that folder in Android Studio. Use its SDK Manager to install Android SDK Platform 37, Build Tools 37.0.0, SDK Platform-Tools and Command-line Tools. The current project uses Gradle’s wrapper and Java 17 bytecode. JDK 21 worked for the debug build. If Gradle asks for a platform revision, install the exact requested revision. The emulator-only SDK from step 1 may lack build tools. These are Android build tools only. The media server stays in Docker.
3. Open a Bash shell in Terminal. Adjust the SDK and JDK paths to match your installation. The example uses Android Studio’s bundled JDK. See [Android SDK tools](https://developer.android.com/tools/releases/platform-tools).

```bash
cd ~/Documents/git/seanbrown-com/PoolNoodle-Android-TV
git remote get-url origin
git status --short
test -f mediaslider/mediaslider/build.gradle
grep -E 'applicationId |versionCode |versionName |minSdkVersion |compileSdk ' app/build.gradle
grep 'name="app_name"' app/src/main/res/values/strings.xml
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/37.0.0:$PATH"
java -version
adb version
apksigner version
bash gradlew --version
```

4. Supply the two local resource files the Gradle project expects. For a private email/password build the project’s examples cover these inputs. If you have your own Firebase setup, use your own matching configuration. Keep existing files. Never bake your home server password, real API key, session or signing password into resources.

```bash
test -f app/google-services.json || cp app/google-services.example app/google-services.json
test -f app/src/main/res/values/strings_other.xml ||
  test -f app/src/main/res/values/strings-other.xml ||
  cp app/strings_other.xml.example app/src/main/res/values/strings_other.xml
```

5. Before publishing a new version, edit `defaultConfig` in `app/build.gradle`. Increase the integer `versionCode` above every build of this package you have distributed. Choose a unique `versionName`. For example, a checkout still at `159` and `8.1.0` could use `160` and `8.1.1`. Keep the same package ID for future upgrades. Review your changes and include the new source and version in the release commit. Do not commit generated files or signing material.
6. Build a test APK and run the checks. The wrapper downloads dependencies on the first run. On a memory-constrained Mac use `--max-workers=2`. Check the first failed task if Gradle exits unsuccessfully.

```bash
bash gradlew --max-workers=2 :app:assembleDebug :app:testDebugUnitTest :app:detekt
ls -lh app/build/outputs/apk/debug/
```

## 3. Create a release key once

Skip key generation if you already distributed a signed release. Reuse its original keystore and alias. Android verifies signing identity when installing an update. Losing the private key can force a reinstall and loss of local app settings. See [Android app signing](https://developer.android.com/studio/publish/app-signing).

For a new household signing identity, choose a strong password and save it in your password manager. Keep an encrypted backup of the keystore separate from the Mac. The following uses one password for both the PKCS12 store and key.

```bash
umask 077
mkdir -p "$HOME/.config/poolnoodle-signing"
export RELEASE_KEYSTORE_PATH="$HOME/.config/poolnoodle-signing/tv-release.p12"
export RELEASE_KEY_ALIAS=poolnoodle-tv
if [[ ! -e "$RELEASE_KEYSTORE_PATH" ]]; then
  keytool -genkeypair -storetype PKCS12 -keystore "$RELEASE_KEYSTORE_PATH" \
    -alias "$RELEASE_KEY_ALIAS" -keyalg RSA -keysize 3072 -validity 10000
fi
keytool -list -keystore "$RELEASE_KEYSTORE_PATH" -alias "$RELEASE_KEY_ALIAS"
```

## 4. Sign, verify and name the release APK

Run in the TV repository with the paths and alias from steps 2 and 3. For an existing keystore with a separate key password, prompt for `RELEASE_KEY_PASSWORD` separately. These four environment variable names match the project’s Gradle signing configuration.

```bash
build_pool_tv_release() (
  set -e
  : "${RELEASE_KEYSTORE_PATH:?Set the absolute signing key path first}"
  : "${RELEASE_KEY_ALIAS:?Set the signing alias first}"
  read -rsp 'Keystore password: ' RELEASE_KEYSTORE_PASSWORD
  echo
  export RELEASE_KEYSTORE_PASSWORD
  export RELEASE_KEY_PASSWORD="$RELEASE_KEYSTORE_PASSWORD"
  bash gradlew --no-daemon --max-workers=2 :app:assembleRelease
)
build_pool_tv_release
```

Proceed only after **BUILD SUCCESSFUL**. The signing passwords leave scope when the function exits. Copy the APK corresponding to the exact Gradle version and create a portable checksum file.

```bash
VERSION=$(awk -F'"' '/^[[:space:]]*versionName "/ {print $2; exit}' app/build.gradle)
PACKAGE=nl.giejay.android.tv.immich
OUT="$HOME/PoolNoodle-releases/$VERSION"
mkdir -p "$OUT"
APK="$OUT/PoolNoodle-TV-$VERSION.apk"
cp "app/build/outputs/apk/release/PoolNoodle-TV-$VERSION.apk" "$APK"
apksigner verify --verbose --print-certs "$APK"
aapt dump badging "$APK" | grep -E "^package:|^sdkVersion:|^native-code:|^application-label:"
(cd "$OUT" && shasum -a 256 "PoolNoodle-TV-$VERSION.apk" > "PoolNoodle-TV-$VERSION.apk.sha256")
(cd "$OUT" && shasum -a 256 -c "PoolNoodle-TV-$VERSION.apk.sha256")
```

Confirm a valid signature, your expected certificate fingerprint, the release package ID, version code, minimum API and ARM support. Save the signer SHA-256 fingerprint privately with your release records. Check it against every future release. [Android’s APK signature verifier](https://developer.android.com/tools/apksigner) documents the verification output. Install on one stick and complete step 8 before publishing to the rest.

## 5. Optionally publish the signed build on GitHub

For home use you can keep the files in the private output directory and go straight to step 6. A GitHub release inherits repository visibility. A public fork makes the published APK, release notes and source public. Exclude home addresses, account information, API keys, logs and private videos. Keep the license and source corresponding to the distributed build available.

**Important for this fork.** Inspect `.github/workflows/release.yml` before publishing. Its `v*` tag trigger includes a Google Play upload path. Its manual workflow also defaults to Play publishing. Use a distinct `poolnoodle-tv-…` tag and the signed local APK below for a GitHub-only release. This procedure avoids the inherited store workflow.

1. Confirm the correct GitHub account and repository. Commit and push the reviewed code and version bump to your fork. Confirm the release commit includes the local changes and is on GitHub. Do not create a release from an unrelated default branch or with uncommitted changes.
2. With [GitHub CLI](https://cli.github.com/manual/gh_release_create) installed and authenticated, prepare a draft. Run these commands in the TV repository using the variables from step 4.

```bash
gh auth status
git status --short
git remote get-url origin
git log -1 --oneline
TAG="poolnoodle-tv-$VERSION"
REPO=seanbrown-com/PoolNoodle-Android-TV
gh release create "$TAG" "$APK" "$APK.sha256" \
  --repo "$REPO" --target "$(git rev-parse HEAD)" --draft \
  --title "PoolNoodle TV $VERSION" \
  --notes "Signed Android TV and Fire OS APK. Verify the checksum before installing."
```

3. Open **GitHub → your fork → Releases**. Check the draft’s tag, commit, APK, checksum and visibility. Add any update notes. Select **Publish release** only when ready. The [GitHub release editor](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository) can also create the same draft without the CLI.
4. To install a downloaded release, download both files into one directory. Verify the checksum and compare the signer against your saved fingerprint. In Terminal set `APK` to the downloaded APK’s absolute path and `PACKAGE=nl.giejay.android.tv.immich`. Keep the keystore off the stick.

## 6. Enable ADB on one Fire TV Stick 4K

1. Connect the Mac and Fire Stick to the same trusted LAN. Avoid guest Wi-Fi with client isolation. Make sure the stick can reach the PoolNoodle gateway from its own network.
2. On the TV open **Settings → My Fire TV → About**. If **Developer Options** is hidden, highlight the device name and press the center/select button seven times. Go back one level.
3. Under **Developer Options** turn on **ADB Debugging**. Use the network ADB method in [Amazon’s connection guide](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device.html). You do not need to enable installation permissions for an unrelated downloader app.
4. Find the stick’s IPv4 address at **Settings → My Fire TV → About → Network**. Use the stick’s IP for ADB. The server address is used later inside PoolNoodle.

## 7. Install or update the exact APK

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
adb -s "$TV" shell pm list packages | grep 'nl.giejay.android.tv.immich'
ls -lh "$APK"
```

The release package shares its ID with upstream Immich TV. An existing upstream installation can have a different signer. Do not automatically uninstall it. Use the separate debug package for a side-by-side test if necessary.

```bash
if [[ "$PACKAGE" == nl.giejay.android.tv.immich.debug ]]; then
  adb -s "$TV" install -r -t "$APK"
else
  adb -s "$TV" install -r "$APK"
fi
```

Expect **Success**. The `-r` flag requests an in-place update that keeps app data for a compatible package and signer. The debug branch permits test APKs. Review [Amazon’s install instructions](https://developer.amazon.com/docs/fire-tv/installing-and-running-your-app.html). Verify the installed version and launch it.

```bash
adb -s "$TV" shell dumpsys package "$PACKAGE" | grep -E 'versionCode=|versionName='
adb -s "$TV" shell am start -n "$PACKAGE/nl.giejay.android.tv.immich.MainActivity"
```

You can also use **Settings → Applications → Manage Installed Applications → PoolNoodle → Launch application**. Sideloaded apps can take time to appear in the home row.

## 8. Sign in, verify playback and finish

1. Enter the gateway’s **base URL**, for example `https://video.example.net` or `http://192.168.1.60:2284` on a trusted home network. Replace the address with your server. Omit `/api` and `/tv`. The Mac emulator address `10.0.2.2` and `localhost` do not point to your server from a physical stick. The default Mac Docker test stack binds to loopback. Use the [VM gateway setup](PROXMOX.md#9-create-the-owner-account-and-enable-home-access) for access from other devices.
2. Sign in with your Immich email and password. Check that the account can see your videos. Close and reopen PoolNoodle to confirm it remembers the session. No API key is needed for this TV sign-in.
3. Open **Timeline**, **Seasonal**, **Events → Concerts**, **Search** and a video album. Look for rectangular previews with durations, text below the picture and no play overlay. Pause the remote on a tile for a moment, then move Right and confirm the silent preview follows. Press OK to play. Test captions on a recording with a known transcript and check that Back returns to browsing.
4. Disconnect and turn **ADB Debugging** off on the stick. Repeat steps 6–8 with the next stick’s IP.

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
