#!/bin/bash
# Builds hyttehits-tv.apk in the project folder. Works on ARM (Raspberry Pi) too,
# where the normal Android build tools do not run. Needs only Docker.
#
# The app is signed with android/release.keystore, which is not in git. Keep a
# copy: Android only installs an update signed with the same key.
set -euo pipefail
cd "$(dirname "$0")/.."

docker build -q -t hyttehits-android-build android >/dev/null
docker run --rm -u "${SUDO_UID:-$(id -u)}:${SUDO_GID:-$(id -g)}" -e HOME=/tmp -v "$PWD:/project" -w /project hyttehits-android-build bash -euc '
    out=$(mktemp -d)
    keystore=android/release.keystore
    if [ ! -f $keystore ]; then
        echo "Creating a new signing key: $keystore"
        keytool -genkeypair -keystore $keystore -storepass hyttehits -alias hyttehits \
            -keyalg RSA -keysize 3072 -validity 20000 -dname "CN=Hytte Hits" 2>/dev/null
        chmod 600 $keystore
    fi
    mkdir $out/gen $out/classes
    aapt package -f -m -J $out/gen -M android/AndroidManifest.xml -S android/res -I $ANDROID_JAR -F $out/app.apk
    javac -nowarn -source 11 -target 11 -Xlint:-options -classpath $ANDROID_JAR -d $out/classes \
        $(find $out/gen android/src -name "*.java")
    java -cp $R8_JAR com.android.tools.r8.D8 --release --min-api 23 --lib $ANDROID_JAR --output $out \
        $(find $out/classes -name "*.class")
    (cd $out && aapt add app.apk classes.dex >/dev/null)
    zipalign -f 4 $out/app.apk $out/aligned.apk
    apksigner sign --ks $keystore --ks-pass pass:hyttehits --out hyttehits-tv.apk $out/aligned.apk
    rm -f hyttehits-tv.apk.idsig
    apksigner verify --verbose hyttehits-tv.apk
'
ls -l hyttehits-tv.apk
