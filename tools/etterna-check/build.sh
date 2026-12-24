#!/usr/bin/env bash
# Builds the checker from Etterna's own sources (MIT), at a pinned commit. Test only: nothing of
# this ships. Usage: build.sh <output file> [existing Etterna checkout]
set -euo pipefail
commit=cba44efd2af89c0d44396fee0799be2d57f11091
here=$(cd "$(dirname "$0")" && pwd)
out=$1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [ $# -gt 1 ]; then
	etterna=$2
else
	etterna=$work/etterna
	git init -q "$etterna"
	git -C "$etterna" fetch -q --depth 1 https://github.com/etternagame/etterna "$commit"
	git -C "$etterna" checkout -q FETCH_HEAD
fi
mkdir "$work/include"
# What CMake would find on Linux.
sed -E '/^#cmakedefine (HAVE__MKDIR|HAVE__SNPRINTF|HAVE_STRICMP|HAVE__STRICMP|NEED_WINDOWS|WITH_LOGGING|HAVE_PB)/d; s/^#cmakedefine/#define/' \
	"$etterna/src/Etterna/config.in.hpp" >"$work/include/config.hpp"
flags=(-std=c++20 -w -O1 -ffunction-sections -fdata-sections "-I$work/include" "-I$etterna/src"
	"-I$etterna/src/Etterna" "-I$etterna/src/RageUtil" "-I$etterna/extern/boost")
for dir in "$etterna"/extern/*/ "$etterna"/extern/*/include "$etterna"/extern/*/src; do
	if [ -d "$dir" ]; then flags+=("-I$dir"); fi
done
sources=(Etterna/Models/Misc/{TimingSegments,TimingData,NoteTypes} Etterna/FileTypes/MsdFile
	Etterna/Models/NoteData/{NoteData,NoteDataUtil} RageUtil/Utils/RageUtil
	Etterna/Models/NoteLoaders/{NotesLoaderSSC,NotesLoaderSM})
printf '%s\n' "${sources[@]}" |
	xargs -P "${JOBS:-4}" -I{} sh -c 'g++ "$@" -c "$0/src/{}.cpp" -o "'"$work"'/$(basename {}).o"' "$etterna" "${flags[@]}"
g++ "${flags[@]}" -c "$here/main.cpp" -o "$work/main.o"
# The files also hold code for the rest of the game, which is never called: leave it unresolved.
g++ "$work"/*.o -no-pie -Wl,--gc-sections -Wl,--unresolved-symbols=ignore-all -o "$out"
