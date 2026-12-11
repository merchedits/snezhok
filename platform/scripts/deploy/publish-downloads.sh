#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 022

# Publishes freshly built Windows desktop (.exe) and Native Android (.apk) installers
# to /etc/snezhok/downloads/ (served at https://chat.merchedits.xyz/downloads/)
# and creates a GitHub prerelease (preserving GitHub's Latest tag for legacy Android 4.6.x).

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
PLATFORM_ROOT=${PLATFORM_ROOT:-$(cd "$SCRIPT_DIR/../.." && pwd -P)}
DOWNLOAD_DIR=${SNEZHOK_DOWNLOAD_DIR:-/etc/snezhok/downloads}
WINDOWS_INSTALLER=${1:-$PLATFORM_ROOT/apps/desktop/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/Snezhok_3.0.0_x64-setup.exe}
ANDROID_APK=${2:-$PLATFORM_ROOT/apps/android/app/build/outputs/apk/debug/app-debug.apk}
PUBLISH_GH=${SNEZHOK_PUBLISH_GH:-1}
DEPLOY_USER=${SNEZHOK_DEPLOY_USER:-merchedits}

run_gh() {
  if [[ $EUID -eq 0 ]] && id "$DEPLOY_USER" >/dev/null 2>&1; then
    runuser -u "$DEPLOY_USER" -- gh "$@"
  else
    gh "$@"
  fi
}

for command in install mv sha256sum sync; do
  command -v "$command" >/dev/null || { echo "required command missing: $command" >&2; exit 1; }
done

[[ -f "$WINDOWS_INSTALLER" ]] || { echo "Windows installer not found: $WINDOWS_INSTALLER" >&2; exit 1; }
[[ -f "$ANDROID_APK" ]] || { echo "Android APK not found: $ANDROID_APK" >&2; exit 1; }

install -d -m 0755 "$DOWNLOAD_DIR"

win_tmp="$DOWNLOAD_DIR/.snezhok-windows-setup.exe.tmp"
apk_tmp="$DOWNLOAD_DIR/.snezhok-android-5.0.0-alpha.1.apk.tmp"
sum_tmp="$DOWNLOAD_DIR/.SHA256SUMS.txt.tmp"
cleanup() { rm -f -- "$win_tmp" "$apk_tmp" "$sum_tmp"; }
trap cleanup EXIT

install -m 0644 "$WINDOWS_INSTALLER" "$win_tmp"
install -m 0644 "$ANDROID_APK" "$apk_tmp"
sync -f "$win_tmp" "$apk_tmp"
mv -f -- "$win_tmp" "$DOWNLOAD_DIR/snezhok-windows-setup.exe"
mv -f -- "$apk_tmp" "$DOWNLOAD_DIR/snezhok-android-5.0.0-alpha.1.apk"
(
  cd "$DOWNLOAD_DIR"
  sha256sum snezhok-windows-setup.exe snezhok-android-5.0.0-alpha.1.apk >"$sum_tmp"
)
sync -f "$sum_tmp"
mv -f -- "$sum_tmp" "$DOWNLOAD_DIR/SHA256SUMS.txt"
sync -f "$DOWNLOAD_DIR"
trap - EXIT

echo "published installers to $DOWNLOAD_DIR"

if [[ "$PUBLISH_GH" == "1" ]] && command -v gh >/dev/null && run_gh auth status >/dev/null 2>&1; then
  rev=$(git -c safe.directory="$PLATFORM_ROOT" -C "$PLATFORM_ROOT" rev-parse HEAD)
  short_rev=$(git -c safe.directory="$PLATFORM_ROOT" -C "$PLATFORM_ROOT" rev-parse --short=7 HEAD)
  tag="platform-v3.0.0-${short_rev}"
  notes_file=$(mktemp /tmp/snezhok-release-notes.XXXXXX)
  chmod 0644 "$notes_file"
  {
    echo "Automated Snezhok client release for revision \`$rev\`."
    echo ""
    echo "## Checksums (SHA-256)"
    echo '```'
    cat "$DOWNLOAD_DIR/SHA256SUMS.txt"
    echo '```'
  } >"$notes_file"
  if run_gh release view "$tag" --repo merchedits/snezhok >/dev/null 2>&1; then
    run_gh release upload "$tag" \
      "$DOWNLOAD_DIR/snezhok-windows-setup.exe#Snezhok_3.0.0_x64-setup.exe" \
      "$DOWNLOAD_DIR/snezhok-android-5.0.0-alpha.1.apk#snezhok-android-5.0.0-alpha.1.apk" \
      "$DOWNLOAD_DIR/SHA256SUMS.txt" \
      --repo merchedits/snezhok --clobber
  else
    run_gh release create "$tag" \
      "$DOWNLOAD_DIR/snezhok-windows-setup.exe#Snezhok_3.0.0_x64-setup.exe" \
      "$DOWNLOAD_DIR/snezhok-android-5.0.0-alpha.1.apk#snezhok-android-5.0.0-alpha.1.apk" \
      "$DOWNLOAD_DIR/SHA256SUMS.txt" \
      --repo merchedits/snezhok \
      --target "$rev" \
      --title "Snezhok Desktop & Android ($short_rev)" \
      --notes-file "$notes_file" \
      --prerelease
  fi
  rm -f -- "$notes_file"
  echo "published GitHub release $tag"
fi
