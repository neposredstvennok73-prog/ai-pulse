#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=v24.24.0
archive="node-${version}-win-x64.zip"
sha=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
out="$work/AI-Pulse-Windows"
mkdir -p "$out/runtime" dist
curl -fLsS --proto '=https' --max-time 120 "https://nodejs.org/dist/$version/$archive" -o "$work/$archive"
echo "$sha  $work/$archive" | sha256sum -c -
unzip -p "$work/$archive" "node-$version-win-x64/node.exe" > "$out/runtime/node.exe"
unzip -p "$work/$archive" "node-$version-win-x64/LICENSE" > "$out/runtime/LICENSE-Node.js.txt"
cp -R desktop server licenses package.json package-lock.json Start-AI-Pulse.cmd README.md "$out"
npm --prefix "$out" ci --cache "${NPM_CONFIG_CACHE:-$work/npm-cache}" --ignore-scripts --omit=dev --no-audit --no-fund
result="$PWD/dist/AI-Pulse-3.0-beta.4-Windows-x64.zip"
if [[ -e "$result" ]]; then echo "Output already exists: $result" >&2; exit 1; fi
(cd "$work" && zip -q -r "$result" AI-Pulse-Windows)
echo "$result"
