#!/usr/bin/env bash
# Builds the Android app: android/build.sh <keystore> <password file> [out.apk]
# Needs Java, ANDROID_HOME with platform 35 and build-tools 35, and clips/ (see tools/build.py).
# Updates only install over an older copy if they are signed with the same keystore.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY=$1 PASS=$2 OUT=${3:-android/out/workout.apk}
BT=$ANDROID_HOME/build-tools/35.0.0 JAR=$ANDROID_HOME/platforms/android-35/android.jar
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
mkdir -p "$W"/{assets,gen,classes,dex} "$(dirname "$OUT")"
cp app.js app.css program.js android/fonts/* "$W/assets/"
cp -r clips "$W/assets/clips"
sed 's#https://fonts.googleapis.com/[^"]*#fonts.css#' index.html > "$W/assets/index.html"
! grep -q 'https://' "$W/assets/index.html" || { echo "index.html still loads something from the web"; exit 1; }
"$BT/aapt2" compile --dir android/res -o "$W/res.zip"
"$BT/aapt2" link -I "$JAR" --manifest android/AndroidManifest.xml -A "$W/assets" -0 mp4 -0 jpg -0 woff2 \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "$(date -u +%y%m%d%H)" --version-name "$(date -u +%Y.%m.%d)" \
  --java "$W/gen" -o "$W/a.apk" "$W/res.zip"
javac -nowarn --release 11 -cp "$JAR" -d "$W/classes" $(find android/src "$W/gen" -name '*.java')
"$BT/d8" --release --min-api 26 --lib "$JAR" --output "$W/dex" $(find "$W/classes" -name '*.class')
(cd "$W/dex" && zip -q ../a.apk classes.dex)
"$BT/zipalign" -f 4 "$W/a.apk" "$W/b.apk"
"$BT/apksigner" sign --ks "$KEY" --ks-pass "file:$PASS" --out "$OUT" "$W/b.apk"
"$BT/apksigner" verify --min-sdk-version 26 "$OUT"
ls -lh "$OUT"
