#!/usr/bin/env bash
# Compiles the host into engine/dist/kumo-host.jar. Needs tools/kotlinc and a JDK 21+.
set -euo pipefail
export PATH="$PATH:${JAVA_HOME:-/c/Program Files/Java/jdk-22}/bin"
cd "$(dirname "$0")/.."
mkdir -p engine/dist
OUT="${KUMO_JAR:-engine/dist/kumo-host.jar}"
SHIM=engine/dist/serialization-shim.jar
# The compiler plugin reads the library version from the jar's manifest, which in a fat jar is Suwayomi's own.
if [ ! -f "$SHIM" ]; then
  python - "$SHIM" <<'PY'
import sys, zipfile
src = zipfile.ZipFile("engine/vendor/Suwayomi-Server.jar")
with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as out:
    out.writestr("META-INF/MANIFEST.MF", "Manifest-Version: 1.0\nImplementation-Version: 1.11.0\n\n")
    for n in src.namelist():
        if n.startswith("kotlinx/serialization/") and n.endswith(".class"):
            out.writestr(n, src.read(n))
PY
fi
CP="$SHIM;engine/vendor/Suwayomi-Server.jar;engine/vendor/nanohttpd-2.3.1.jar"
java -Xmx3g -cp "tools/kotlinc/lib/kotlin-compiler.jar" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -nowarn -jvm-target 21 \
  -opt-in=kotlinx.serialization.ExperimentalSerializationApi \
  -Xplugin=tools/kotlinc/lib/kotlinx-serialization-compiler-plugin.jar \
  -cp "$CP" -d "$OUT" engine/aniyomi-api engine/src
rm -rf engine/dist/patches && mkdir -p engine/dist/patches
javac -nowarn --release 21 -cp "$CP" -d engine/dist/patches $(find engine/android-patches -name '*.java')
jar --update --file "$OUT" -C engine/dist/patches .
echo "built $OUT"
