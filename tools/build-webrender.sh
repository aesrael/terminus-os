#!/bin/bash
# Package the Android app's thread renderer for the server (server/src/render.ts), so the web app draws
# threads with the same Kotlin as the phone. Run after changing the renderer or its assets; android's
# build-local.sh runs it. Output: .run/webrender/{*.jar,assets/}
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ ! -x "${JAVA_HOME:-}/bin/jar" ]]; then
  for j in /opt/homebrew/opt/openjdk@17 /usr/local/opt/openjdk@17; do [[ -x "$j/bin/jar" ]] && export JAVA_HOME="$j" && break; done
fi
if [[ -z "${ANDROID_SDK_ROOT:-}" ]]; then
  for s in /opt/homebrew/share/android-commandlinetools /usr/local/share/android-commandlinetools "$HOME/Library/Android/sdk"; do
    [[ -d "$s/platforms" ]] && export ANDROID_SDK_ROOT="$s" && break
  done
fi
export ANDROID_HOME="${ANDROID_SDK_ROOT:-}"

classpath="$(cd "$ROOT/android" && ./gradlew --offline -q :app:webRenderClasspath | sed -n 's/^CLASSPATH=//p')"
[[ -n "$classpath" ]] || { echo "build-webrender: no classpath from gradle" >&2; exit 1; }

out="$ROOT/.run/webrender"
tmp="$out.tmp"
rm -rf "$tmp" && mkdir -p "$tmp/assets"
n=0
IFS=: read -ra parts <<< "$classpath"
for p in "${parts[@]}"; do
  [[ -e "$p" ]] || continue
  n=$((n + 1))
  # Numbered so the server can keep gradle's order: the real org.json must come before android.jar's stub.
  jar="$tmp/$(printf '%03d' "$n").jar"
  if [[ -d "$p" ]]; then "$JAVA_HOME/bin/jar" --create --file "$jar" -C "$p" .; else cp "$p" "$jar"; fi
done
for f in pb-card.js pb-card.css worker-card.js worker-card.css thread-cards.css thread-ui.js; do
  cp "$ROOT/android/app/src/main/assets/$f" "$tmp/assets/"
done
printf '%s\n' "$JAVA_HOME/bin/java" > "$tmp/java"
rm -rf "$out" && mv "$tmp" "$out"
echo "web renderer: $out ($n jars)"
