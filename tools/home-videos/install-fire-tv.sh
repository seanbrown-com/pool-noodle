#!/usr/bin/env bash
# Install the pinned upstream APK or a locally built PoolNoodle APK on one Android-based Fire TV via an authorized ADB connection.
set -euo pipefail
cd "$(dirname "$0")"
version=8.0.1
file="ImmichTV-$version.apk"
digest=083f9aff72104660f71dbede92ef566d01e946a7759f96eec7e7d50713b0bbd2
if [[ ${1:-} == --captions || ${1:-} == --titles ]]; then
  file="PoolNoodle-TV-${1#--}-debug.apk"
  shift
  digest=
  if [[ ! -s "downloads/$file" ]]; then
    echo "Missing local fork build at downloads/$file" >&2
    exit 1
  fi
fi
if [[ $# != 1 || ( $1 != --verify-only && ! $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ) ]]; then
  echo "Usage: bash $0 [--titles | --captions] FIRE_TV_IPV4_ADDRESS | --verify-only" >&2
  exit 2
fi
mkdir -p downloads
if [[ ! -f "downloads/$file" ]]; then
  curl --fail --location --proto '=https' --proto-redir '=https' \
    "https://github.com/giejay/Immich-Android-TV/releases/download/$version/$file" -o "downloads/$file"
fi
if [[ -z $digest ]]; then
  unzip -tq "downloads/$file" >/dev/null
  echo "Using locally built APK downloads/$file"
elif command -v sha256sum >/dev/null; then
  echo "$digest  downloads/$file" | sha256sum -c -
else
  echo "$digest  downloads/$file" | shasum -a 256 -c -
fi
if [[ $1 == --verify-only ]]; then exit 0; fi
if ! command -v adb >/dev/null; then
  echo 'Install Android SDK Platform Tools and add adb to PATH.' >&2
  exit 1
fi
device="$1:5555"
adb connect "$device"
echo "Approve this computer on the Fire TV if prompted."
sdk=$(adb -s "$device" shell getprop ro.build.version.sdk | tr -d '\r\n')
if [[ ! "$sdk" =~ ^[0-9]+$ || "$sdk" -lt 24 ]]; then
  echo "This APK requires Android API 24 or newer. Device reported '$sdk'." >&2
  exit 1
fi
adb -s "$device" install -r "downloads/$file"
adb disconnect "$device"
