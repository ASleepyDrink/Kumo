#!/usr/bin/env bash
# Downloads the third-party parts Kumo is built from, checks them, and installs the npm packages.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p engine/vendor tools
get() { # file, sha256, url
  if ! echo "$2 *$1" | sha256sum -c --status 2>/dev/null; then
    echo "downloading $1"
    curl -fL --retry 3 -o "$1.part" "$3"
    echo "$2 *$1.part" | sha256sum -c --status || { echo "checksum mismatch: $1" >&2; exit 1; }
    mv "$1.part" "$1"
  fi
}
get engine/vendor/Suwayomi-Server.jar dd05d523cc785b7acf90c9feac0bc84c53d5fb3af5ab2a33653646e2076e5217 \
  https://github.com/Suwayomi/Suwayomi-Server/releases/download/v2.4.2373/Suwayomi-Server-v2.4.2373.jar
get engine/vendor/nanohttpd-2.3.1.jar de864c47818157141a24c9acb36df0c47d7bf15b7ff48c90610f3eb4e5df0e58 \
  https://repo1.maven.org/maven2/org/nanohttpd/nanohttpd/2.3.1/nanohttpd-2.3.1.jar
get tools/kotlinc.zip 473dd66c7a3ef4b182065b3da670466c1bf2773a9dbb0ed8b33a39fe9d4f876d \
  https://github.com/JetBrains/kotlin/releases/download/v2.4.10/kotlin-compiler-2.4.10.zip
[ -f tools/kotlinc/lib/kotlin-compiler.jar ] || unzip -q tools/kotlinc.zip -d tools
npm ci
echo "ready: now run  npm run engine  and then  npm start"
