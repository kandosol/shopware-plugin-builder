#!/usr/bin/env bash
# End-to-end test of the image, with the same docker commands the README shows.
# Checks that the output equals a plain shopware-cli build byte for byte, measures build
# times, packs a ZIP and runs the MCP smoke test. Times go to test/tmp/timings.txt.
#
#   bash test/e2e.sh                 # uses image shopware-plugin-builder:dev
#   IMAGE=... SKIP_STOCK=1 bash test/e2e.sh
#   PREPARE_VERSION=6.7.1.0 bash test/e2e.sh   # also time a version that is not baked in
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=${IMAGE:-shopware-plugin-builder:dev}
STOCK=${STOCK:-ghcr.io/shopware/shopware-cli:0.22.1}
VOL=swb-e2e-$$
WORK=$PWD/test/tmp/work
OUT=$PWD/test/tmp
mkdir -p "$OUT"
: > "$OUT/timings.txt"

cleanup() { docker volume rm -f "$VOL" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fresh_example() {
  docker run --rm -v "$OUT:/t" alpine rm -rf /t/work >/dev/null
  mkdir -p "$WORK"
  cp -r example/SwbExample "$WORK/"
}
outputs() { (cd "$WORK/SwbExample" && find src/Resources/public/administration src/Resources/app/storefront/dist -type f 2>/dev/null | sort | xargs md5sum); }
timed() { # label, command...
  local label=$1; shift
  local s e
  s=$(date +%s%N)
  "$@" > "$OUT/last.log" 2>&1 || { cat "$OUT/last.log"; echo "FAILED: $label"; exit 1; }
  e=$(date +%s%N)
  printf '%-40s %6.1f s\n' "$label" "$(( (e - s) / 1000000 ))e-3" | tee -a "$OUT/timings.txt"
}
swb() { docker run --rm -v "$WORK:/ext" -v "$VOL:/cache" "$IMAGE" "$@"; }
swb_novol() { docker run --rm -v "$WORK:/ext" "$IMAGE" "$@"; }

echo "== unit tests"
docker run --rm -v "$PWD/test:/opt/swb/test" --entrypoint node "$IMAGE" --test '/opt/swb/test/unit/*.test.js'

if [[ -z ${SKIP_STOCK:-} ]]; then
  echo "== reference build with plain shopware-cli (clones Shopware, takes minutes)"
  fresh_example
  timed "plain shopware-cli build" docker run --rm -v "$WORK:/ext" "$STOCK" extension build /ext/SwbExample
  outputs > "$OUT/stock.md5"
fi

echo "== builder"
fresh_example
timed "builder, fresh cache volume" swb build SwbExample
outputs > "$OUT/swb.md5"
if [[ -z ${SKIP_STOCK:-} ]]; then
  diff "$OUT/stock.md5" "$OUT/swb.md5" && echo "output identical to plain shopware-cli"
fi
grep -q 'swb-example.js' "$OUT/swb.md5" || { echo "storefront JS missing"; exit 1; }
grep -q 'administration/assets/swb-example' "$OUT/swb.md5" || { echo "admin JS missing"; exit 1; }
no_root_files() {
  local left
  left=$(find "$WORK" -user 0 | head -5)
  [[ -z $left ]] || { echo "files left owned by root:"; echo "$left"; exit 1; }
}
no_root_files

timed "builder, second build" swb build SwbExample
sed -i "s/Hello from SwbExample/Hello again $$/" "$WORK/SwbExample/src/Resources/app/storefront/src/hello-plugin/hello-plugin.plugin.js"
sed -i "s/admin script loaded/admin script loaded $$/" "$WORK/SwbExample/src/Resources/app/administration/src/main.js"
timed "builder, after a JS change" swb build SwbExample
grep -q "Hello again $$" "$WORK/SwbExample/src/Resources/app/storefront/dist/storefront/js/swb-example/swb-example.js" || { echo "storefront change not built"; exit 1; }
grep -rq "admin script loaded $$" "$WORK/SwbExample/src/Resources/public/administration/assets/" || { echo "admin change not built"; exit 1; }
timed "builder, no cache volume" swb_novol build SwbExample

timed "package as ZIP" swb package SwbExample
zip=$(ls "$WORK"/dist/SwbExample*.zip)
unzip -l "$zip" | grep -q 'src/Resources/public/administration/assets/swb-example' || { echo "ZIP lacks admin JS"; exit 1; }
unzip -l "$zip" | grep -q 'src/Resources/app/storefront/dist/storefront/js/swb-example/swb-example.js' || { echo "ZIP lacks storefront JS"; exit 1; }
timed "validate" bash -c "docker run --rm -v '$WORK:/ext' -v '$VOL:/cache' '$IMAGE' validate SwbExample || true"
no_root_files

echo "== MCP"
node test/mcp-smoke.mjs "$IMAGE" "$WORK" "$VOL" | tee -a "$OUT/timings.txt"

if [[ -z ${SKIP_STOCK:-} ]]; then
  # esbuild mode (no Shopware clone): file names carry a hash of paths relative to the cwd
  echo "== equivalence with esbuild enabled"
  fresh_example
  printf 'build:\n  zip:\n    assets:\n      enable_es_build_for_admin: true\n      enable_es_build_for_storefront: true\n' > "$WORK/SwbExample/.shopware-extension.yml"
  timed "plain shopware-cli, esbuild" docker run --rm -v "$WORK:/ext" "$STOCK" extension build /ext/SwbExample
  outputs > "$OUT/stock-esbuild.md5"
  docker run --rm -v "$WORK/SwbExample:/p" alpine rm -rf /p/src/Resources/public /p/src/Resources/app/storefront/dist
  timed "builder, esbuild" swb build SwbExample
  outputs > "$OUT/swb-esbuild.md5"
  diff "$OUT/stock-esbuild.md5" "$OUT/swb-esbuild.md5" && echo "output identical with esbuild"
fi

if [[ -n ${TEST_OTHER_CONSTRAINT:-} ]]; then
  # Byte-for-byte check for another Shopware line, e.g. TEST_OTHER_CONSTRAINT='~6.6.0'
  echo "== equivalence for $TEST_OTHER_CONSTRAINT"
  fresh_example
  printf "build:\n  shopwareVersionConstraint: '%s'\n" "$TEST_OTHER_CONSTRAINT" > "$WORK/SwbExample/.shopware-extension.yml"
  timed "plain shopware-cli, $TEST_OTHER_CONSTRAINT" docker run --rm -v "$WORK:/ext" "$STOCK" extension build /ext/SwbExample
  outputs > "$OUT/stock-other.md5"
  docker run --rm -v "$WORK/SwbExample:/p" alpine rm -rf /p/src/Resources/public /p/src/Resources/app/storefront/dist
  timed "builder, $TEST_OTHER_CONSTRAINT, first (prepares)" swb build SwbExample
  outputs > "$OUT/swb-other.md5"
  diff "$OUT/stock-other.md5" "$OUT/swb-other.md5" && echo "output identical for $TEST_OTHER_CONSTRAINT"
  timed "builder, $TEST_OTHER_CONSTRAINT, second" swb build SwbExample
fi

if [[ -n ${PREPARE_VERSION:-} ]]; then
  timed "build against $PREPARE_VERSION, first time" swb build SwbExample --version "$PREPARE_VERSION"
  timed "build against $PREPARE_VERSION, second time" swb build SwbExample --version "$PREPARE_VERSION"
fi

docker image inspect "$IMAGE" --format '{{.Size}}' | awk '{printf "image size (uncompressed)               %6.2f GB\n", $1/1e9}' | tee -a "$OUT/timings.txt"
echo "== all good"
