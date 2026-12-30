#!/usr/bin/env bash
# Builds and signs the Android app into ui/public/kumo.apk, where Kumo serves it from. Needs the Android SDK and a JDK.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$(cygpath -m "$LOCALAPPDATA")/Android/Sdk}"; BT="$SDK/build-tools/36.0.0"; JAR="$SDK/platforms/android-36/android.jar"
export PATH="$PATH:${JAVA_HOME:-/c/Program Files/Java/jdk-22}/bin"
rm -rf out; mkdir -p out/classes out/gen signing
# The same key has to sign every version, or phones refuse the update. Keep the signing folder.
if [ ! -f signing/kumo.keystore ]; then
  python -c "import secrets;print(secrets.token_urlsafe(24),end='')" > signing/password.txt
  keytool -genkeypair -keystore signing/kumo.keystore -storetype PKCS12 -storepass:file signing/password.txt -alias kumo -keyalg RSA -keysize 3072 -validity 20000 -dname "CN=Kumo" 2>/dev/null
fi
"$BT/aapt2.exe" compile --dir res -o out/res.zip
"$BT/aapt2.exe" link -o out/base.apk -I "$JAR" --manifest AndroidManifest.xml --java out/gen out/res.zip
javac -nowarn -Xlint:-options --release 11 -cp "$JAR" -d out/classes $(find src out/gen -name '*.java') 2>&1 | grep -v '^Note:' || true
java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$JAR" --output out $(find out/classes -name '*.class')
(cd out && jar --update --no-compress --file base.apk classes.dex)
"$BT/zipalign.exe" -f -p 4 out/base.apk out/aligned.apk
java -jar "$BT/lib/apksigner.jar" sign --ks signing/kumo.keystore --ks-key-alias kumo --ks-pass file:signing/password.txt --out ../ui/public/kumo.apk out/aligned.apk
rm -f ../ui/public/kumo.apk.idsig
java -jar "$BT/lib/apksigner.jar" verify --min-sdk-version 26 ../ui/public/kumo.apk && echo "built ui/public/kumo.apk $(stat -c %s ../ui/public/kumo.apk) bytes"
