#!/usr/bin/env bash
# The release and debug launchers have separate name sources. Check them together.
set -euo pipefail
cd "$(dirname "$0")/../.."
name=$(jq -r .name branding/config.json)
test "$name" = PoolNoodle
test "$(jq -r .name_short branding/config.json)" = "$name"
grep -Fq ">$name</string>" gallery-android/app/src/main/res/values/strings.xml
grep -Fq ">$name Debug</string>" gallery-android/app/src/debug/res/values/strings.xml
grep -Fxq "DISPLAY_NAME_gallery = $name" gallery-ios/Config/Signing.xcconfig
grep -Fxq "DISPLAY_NAME_preview = $name Preview" gallery-ios/Config/Signing.xcconfig
grep -Fq "kAppTitle = '$name'" mobile/lib/constants/constants.dart
grep -Fq "android:label=\"$name\"" mobile/android/app/src/main/AndroidManifest.xml
grep -Fq "android:label=\"$name-Debug\"" mobile/android/app/src/debug/AndroidManifest.xml
echo "$name launcher names agree"
