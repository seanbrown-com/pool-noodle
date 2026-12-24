#!/usr/bin/env bash
# Exercise real branch changes in a throwaway clone. No Docker daemon or NAS needed.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home" PATH="$tmp/bin:$PATH" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$tmp/gitconfig"
export LOG="$tmp/docker.log" COMPOSE_PROFILES=index
media="$tmp/test library"
mkdir -p "$HOME" "$tmp/bin" "$tmp/repo/scripts" "$tmp/repo/tools/home-videos" "$media"
cp scripts/{deploy,update,poolnoodle-compose}.sh "$tmp/repo/scripts/"
cp -R scripts/systemd "$tmp/repo/scripts/"
cp tools/home-videos/{local,proxmox*}.yaml "$tmp/repo/tools/home-videos/"
cat > "$tmp/bin/docker" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ -z ${COMPOSE_PROFILES:-} && $1 == compose || $1 == info ]] || exit 42
echo "$*" >> "$LOG"
if [[ -n ${FAIL_AT:-} && " $* " == *" $FAIL_AT "* ]]; then exit 7; fi
if [[ " $* " == *" --entrypoint sh home-video-indexer -ec "* ]]; then
    [[ -z ${GALLERY_API_KEY:-} && " $* " == *" -T "* ]] || exit 8
    while [[ $1 != -ec ]]; do shift; done
    exec sh "$@"
fi
STUB
cat > "$tmp/bin/nice" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$*" == '-n 10 python worker.py'* && $GALLERY_API_KEY == 'test-nightly-key' ]] || exit 9
echo "worker $*" >> "$LOG"
case ${SCENE_TEST:-} in
    unavailable) echo 'Scene classification unavailable (HTTPStatusError), keeping current labels' >&2 ;;
    cold) [[ $* == *--keywords-only ]] || echo 'Scene classification unavailable (HTTPStatusError), keeping current labels' >&2 ;;
esac
echo '54 videos indexed for keywords'
STUB
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/sleep"
if [[ $(uname -s) == Darwin ]]; then
    printf '%s\n' '#!/bin/sh' 'exec /usr/bin/stat -f "%u:%Lp" "$3"' > "$tmp/bin/stat"
fi
cat > "$tmp/bin/findmnt" <<'STUB'
#!/usr/bin/env bash
case "$3" in
    */disk) echo rw,relatime ;;
    */offline) exit 1 ;;
    *) echo ro,relatime ;;
esac
STUB
# macOS lacks util-linux. On Linux exercise real descriptor locking.
if ! command -v flock >/dev/null; then
    printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/flock"
fi
chmod +x "$tmp/bin/"*
git config --global user.name Test
git config --global user.email test@example.org
git init -q -b pilot "$tmp/repo"
git -C "$tmp/repo" add .
git -C "$tmp/repo" commit -qm initial
git clone -q --single-branch "$tmp/repo" "$tmp/server"
cd "$tmp/server"

reject() {
    if "$@" >"$tmp/rejected" 2>&1; then
        echo "Unexpected success: $*" >&2
        exit 1
    fi
    grep -q 'PoolNoodle:' "$tmp/rejected" || { cat "$tmp/rejected" >&2; exit 1; }
}

# A missing mount must block Docker, even when its directory still exists.
mkdir -p "$media"/{one,two,three,offline} "$tmp/disk/encoded-video"
reject ./scripts/deploy.sh --lxc --media "$media" --transcodes "$tmp/disk/encoded-video"
[[ ! -e $LOG ]]
mv "$media/offline" "$media/four"
./scripts/deploy.sh
grep -q 'compose -p poolnoodle .*proxmox.cdi.yaml .*proxmox.transcodes.yaml --profile index build' "$LOG"
grep -q 'proxmox.transcodes.yaml up -d --no-build --wait' "$LOG"
grep -q 'home-video-gateway wget' "$LOG"
grep -q 'build immich-machine-learning' "$LOG"
printf 'example-key\n' | ./scripts/poolnoodle-compose.sh index --limit 10
grep -q 'run --rm --no-deps -e GALLERY_API_KEY home-video-indexer --limit 10' "$LOG"
if grep -q 'example-key' "$LOG"; then exit 1; fi

# Exercise the installed job with a simulated Docker stdin and real shell entrypoint.
nightly=./scripts/systemd/poolnoodle-index
key="$HOME/.config/poolnoodle/index.key"
reject "$nightly"
printf '%s\n' test-nightly-key > "$key"
chmod 644 "$key"
reject "$nightly"
chmod 600 "$key"
mv "$media/four" "$media/offline"
reject "$nightly"
mv "$media/offline" "$media/four"
if grep -q 'home-video-indexer -ec' "$LOG"; then exit 1; fi
SCENE_TEST=cold "$nightly"
[[ $(grep -c '^worker ' "$LOG") == 2 ]]
grep -q '^worker -n 10 python worker.py --keywords-only$' "$LOG"
if grep -q 'test-nightly-key' "$LOG"; then exit 1; fi
if SCENE_TEST=unavailable "$nightly"; then exit 1; else [[ $? == 75 ]]; fi
[[ $(grep -c '^worker ' "$LOG") == 5 ]]
FAIL_AT=run reject "$nightly"
cp "$HOME/.config/poolnoodle/server.env" "$tmp/original"
reject ./scripts/deploy.sh --media "$media"

# Fetch a different branch, even from a single-branch clone, and run its script.
git -C "$tmp/repo" switch -qc feature/test
cat >> "$tmp/repo/scripts/deploy.sh" <<'MARKER'
echo "new deployment script" >> "$LOG"
MARKER
git -C "$tmp/repo" commit -qam release
./scripts/update.sh feature/test
grep -q 'new deployment script' "$LOG"
[[ $(git rev-parse HEAD) == "$(git -C "$tmp/repo" rev-parse HEAD)" ]]
cmp "$HOME/.config/poolnoodle/server.env" "$tmp/original"

# Default to that branch. A failed build must never try to replace the services.
git -C "$tmp/repo" commit --allow-empty -qm next
: > "$LOG"
if FAIL_AT=build ./scripts/update.sh; then exit 1; fi
[[ $(git rev-parse HEAD) == "$(git -C "$tmp/repo" rev-parse HEAD)" ]]
grep -q 'build immich-server' "$LOG"
if grep -Eq ' (up|stop|down|run) ' "$LOG"; then exit 1; fi
./scripts/update.sh
grep -q ' up -d ' "$LOG"
./scripts/update.sh pilot
[[ $(git branch --show-current) == pilot ]]

: > "$LOG"
reject ./scripts/update.sh --force
reject ./scripts/update.sh '@{-1}'
touch untracked
reject ./scripts/update.sh feature/test
mv untracked "$tmp/"
git -C "$tmp/repo" switch -qc incompatible
git -C "$tmp/repo" mv scripts/deploy.sh scripts/other.sh
git -C "$tmp/repo" commit -qm incompatible
reject ./scripts/update.sh incompatible
git commit --allow-empty -qm local
reject ./scripts/update.sh pilot
[[ $(git log -1 --format=%s) == local && ! -s $LOG ]]

# The generic VM configuration has no GPU build or extra transcode mount.
export HOME="$tmp/cpu"
./scripts/deploy.sh --media "$media"
grep -q 'proxmox.yaml up -d --no-build --wait' "$LOG"
if grep -Eq 'build immich-machine-learning|proxmox\.(transcodes|cuda|cdi)\.yaml' "$LOG"; then exit 1; fi
echo 'PoolNoodle deployment tests passed.'
