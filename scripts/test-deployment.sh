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
case "$*" in
    *' config --services')
        printf '%s\n' db-password database redis immich-server home-video-api home-video-gateway \
            immich-machine-learning home-video-refiner home-video-titler ;;
    *' ps --all --format {{.State}} {{.Health}} home-video-gateway')
        case ${GATEWAY_TEST:-} in
            recovering)
                case $(grep -c ' ps --all --format ' "$LOG") in
                    1) echo 'running unhealthy' ;;
                    2) echo 'running starting' ;;
                    *) echo 'running healthy' ;;
                esac ;;
            stuck) echo 'running unhealthy' ;;
            stopped) echo 'exited unhealthy' ;;
            missing) ;;
            *) echo 'running healthy' ;;
        esac ;;
    *' exec -T home-video-gateway wget '*'http://127.0.0.1:2284/api/server/ping')
        if [[ ${GATEWAY_TEST:-} == bad-response ]]; then echo 'Bad gateway'; else echo '{"res":"pong"}'; fi ;;
esac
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
grep -q 'proxmox.transcodes.yaml up -d --no-build --wait --wait-timeout 900 db-password database redis immich-server home-video-api immich-machine-learning home-video-refiner home-video-titler$' "$LOG"
grep -q ' up -d --no-build --no-deps home-video-gateway$' "$LOG"
grep -q 'home-video-gateway wget' "$LOG"
grep -q 'build immich-machine-learning' "$LOG"
grep -q 'exec -T immich-server timeout .*ffmpeg .*tonemap_cuda=.*-frames:v 1 .* -f null -$' "$LOG"
if FAIL_AT=ffmpeg ./scripts/poolnoodle-compose.sh warm-video; then exit 1; fi
FAIL_AT=ffmpeg ./scripts/deploy.sh >"$tmp/warm" 2>&1
grep -q 'Warning: NVIDIA warm-up failed' "$tmp/warm"
grep -q 'PoolNoodle is ready' "$tmp/warm"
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
: > "$LOG"
GATEWAY_TEST=recovering ./scripts/update.sh feature/test > "$tmp/update"
grep -q 'Waiting for the PoolNoodle gateway (running unhealthy)' "$tmp/update"
grep -q "PoolNoodle is ready .*$(git rev-parse --short HEAD)" "$tmp/update"
[[ $(grep -c ' up -d ' "$LOG") == 2 && $(grep -c ' ps --all --format ' "$LOG") == 3 ]]
[[ $(grep -c ' exec -T home-video-gateway wget ' "$LOG") == 1 ]]
grep -q 'new deployment script' "$LOG"
[[ $(git rev-parse HEAD) == "$(git -C "$tmp/repo" rev-parse HEAD)" ]]
cmp "$HOME/.config/poolnoodle/server.env" "$tmp/original"

# Failures still report status and never announce readiness. Only a running
# gateway gets a recovery window. Do not repeat either Compose up command.
: > "$LOG"
FAIL_AT=--wait reject ./scripts/deploy.sh
if grep -q ' --no-deps home-video-gateway' "$LOG"; then exit 1; fi
FAIL_AT=--no-deps reject ./scripts/deploy.sh
FAIL_AT=ps reject ./scripts/deploy.sh
for mode in stopped missing stuck bad-response; do
    : > "$LOG"
    GATEWAY_TEST=$mode reject ./scripts/deploy.sh
    grep -q ' ps -a$' "$LOG"
    if grep -q 'PoolNoodle is ready' "$tmp/rejected"; then exit 1; fi
    [[ $(grep -c ' up -d ' "$LOG") == 2 ]]
    case "$mode" in
        stopped|missing) [[ $(grep -c ' ps --all --format ' "$LOG") == 1 ]] ;;
        stuck) [[ $(grep -c ' ps --all --format ' "$LOG") == 37 ]] ;;
        bad-response) grep -q 'ping did not return pong' "$tmp/rejected" ;;
    esac
done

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
if grep -Eq 'build immich-machine-learning|proxmox\.(transcodes|cuda|cdi)\.yaml|ffmpeg' "$LOG"; then exit 1; fi
echo 'PoolNoodle deployment tests passed.'
