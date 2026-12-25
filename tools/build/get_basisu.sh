#!/bin/zsh
# Makes the texture encoder of the build: basisu (Basis Universal), from its source at a fixed version.
# The build uses it for the GPU texture files of the levels (tools/build/assets.json, `ktx2`).
# Result: art/vendor/basis-universal/basisu (not in git). Needs git and cmake (`brew install cmake`).
set -e
TAG=v1_60
COMMIT=323239a6a5ffa57d6570cfc403be99156e33a8b0
root=${0:A:h}/../..
# In a project, the kit is a folder of it.
[[ -f $root/kit.json ]] && root=$root/..
target=$root/art/vendor/basis-universal
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
command -v cmake >/dev/null || { echo "cmake is not installed. Run: brew install cmake" >&2; exit 1; }
git clone --depth 1 --branch $TAG https://github.com/BinomialLLC/basis_universal.git "$work/src"
found=$(git -C "$work/src" rev-parse HEAD)
[[ $found == $COMMIT ]] || { echo "The tag $TAG is commit $found, not $COMMIT. Stop: the source changed." >&2; exit 1; }
cmake -S "$work/src" -B "$work/out" -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build "$work/out" --target basisu -j 6 >/dev/null
mkdir -p "$target"
cp "$work/src/bin/basisu" "$target/basisu.new"
mv "$target/basisu.new" "$target/basisu"
cp "$work/src/LICENSE" "$target/LICENSE"
"$target/basisu" -version | head -1
