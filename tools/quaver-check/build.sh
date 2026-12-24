#!/usr/bin/env bash
# Builds the checker on Quaver's own map library (Quaver.API, MPL-2.0), at a pinned commit. Test
# only: nothing of this ships. Needs the .NET 10 SDK.
# Usage: build.sh <output folder> [existing Quaver.API checkout]
set -euo pipefail
commit=da97eba4b4ab566a4234b6c81aa2d39613dc1d6d
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath -m "$1")
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git init -q "$work/api"
git -C "$work/api" fetch -q --depth 1 "${2:-https://github.com/Quaver/Quaver.API}" "$commit"
git -C "$work/api" checkout -q FETCH_HEAD
cp "$here"/*.csproj "$here"/*.cs "$work"
mkdir "$work/check" && mv "$work"/*.csproj "$work"/*.cs "$work/check"
dotnet publish "$work/check" -c Release -o "$out" -p:QuaverApi="$work/api" -v quiet
