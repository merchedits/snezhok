#!/usr/bin/env bash
set -euo pipefail
: "${ANDROID_JAR:?Set ANDROID_JAR to an Android 23+ platform jar}"
: "${JSON_JAR:?Set JSON_JAR to a JVM org.json implementation}"
project_root=$(cd "$(dirname "$0")/.." && pwd)
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
mapfile -t sources < <(find "$project_root/SnezhokCore/src/main/java" "$project_root/SnezhokCore/src/test/java" -name '*.java')
javac --release 8 -cp "$JSON_JAR:$ANDROID_JAR" -d "$build_dir" "${sources[@]}"
java -cp "$build_dir:$JSON_JAR:$ANDROID_JAR" xyz.merchedits.snezhok.core.SessionManagerTest
