#!/usr/bin/env bash
# Build in Docker on the server. Reuse the same project and data on every run.
set -euo pipefail
# shellcheck source=scripts/poolnoodle-compose.sh
source "$(dirname "$0")/poolnoodle-compose.sh"

usage() {
    cat <<'HELP'
First deployment (choose one)
  ./scripts/deploy.sh --lxc
  ./scripts/deploy.sh --media /srv/videos [--gpu cpu|cdi|cuda] [--transcodes /mnt/disk/encoded-video] [--mounted]

--lxc expects four read-only mounts under /mnt/home-videos, a shared CDI GPU 0
and a mounted /srv/poolnoodle-transcodes with an encoded-video directory.
--mounted requires the media directory itself to be a mount point.
--gpu defaults to cpu. Use cdi for shared GPU 0 or cuda for two NVIDIA GPUs.

Rebuild with saved settings in ~/.config/poolnoodle/server.env
  ./scripts/deploy.sh
HELP
}

create_settings() {
    local media='' gpu=cpu transcodes='' mounts=0
    if [[ $1 == --lxc ]]; then
        media=/mnt/home-videos
        gpu=cdi
        mounts=4
        transcodes=/srv/poolnoodle-transcodes/encoded-video
        shift
    fi
    while (( $# )); do
        case "$1" in
            --mounted) mounts=root; shift; continue ;;
            --media|--gpu|--transcodes)
                [[ $# -ge 2 && -n $2 && $2 != *$'\n'* ]] || fail "Missing or invalid value for $1."
                case "$1" in
                    --media) media=$2 ;;
                    --gpu) gpu=$2 ;;
                    --transcodes) transcodes=$2 ;;
                esac
                shift 2 ;;
            *) fail "Unknown option $1. See ./scripts/deploy.sh --help." ;;
        esac
    done
    [[ $media == /* && $media != / ]] || fail 'Use --media with an absolute directory.'
    [[ $gpu =~ ^(cpu|cdi|cuda)$ ]] || fail 'GPU must be cpu, cdi or cuda.'
    [[ -z $transcodes || $transcodes == /* ]] || fail 'Use an absolute transcode directory.'
    ( umask 077; set -C; cat > "$config" <<SETTINGS
POOLNOODLE_MEDIA_PATH=$media
POOLNOODLE_MEDIA_MOUNTS=$mounts
POOLNOODLE_TRANSCODES=$transcodes
POOLNOODLE_GPU=$gpu
POOLNOODLE_BIND=127.0.0.1
SETTINGS
    )
    echo "Saved settings in $config."
}

startup_failed() {
    pool_compose ps -a >&2 || true
    fail "$1 Inspect ./scripts/poolnoodle-compose.sh logs --tail=100"
}

wait_for_gateway() {
    local attempt state reply previous=''
    # Caddy probes Immich every five seconds. Allow 36 retries after the
    # backends are ready, without restarting containers or rerunning jobs.
    for attempt in {0..36}; do
        if (( attempt > 0 )); then sleep 5; fi
        state=$(pool_compose ps --all --format '{{.State}} {{.Health}}' home-video-gateway) ||
            startup_failed 'Could not check gateway health.'
        case "$state" in
            'running healthy')
                if reply=$(pool_compose exec -T home-video-gateway wget -qO- -T 3 http://127.0.0.1:2284/api/server/ping) &&
                    [[ ${reply//[[:space:]]/} == '{"res":"pong"}' ]]; then
                    printf '%s\n' "$reply"
                    return 0
                fi
                state='ping did not return pong' ;;
            'running starting'|'running unhealthy') ;;
            *) startup_failed "Unexpected gateway state (${state:-missing})." ;;
        esac
        if [[ $state != "$previous" ]]; then
            printf 'Waiting for the PoolNoodle gateway (%s).\n' "$state"
            previous=$state
        fi
    done
    startup_failed "Gateway did not recover after 36 retries ($state)."
}

case "${1:-}" in -h|--help) usage; exit ;; esac
lock_deployment
if (( $# )); then
    [[ ! -e $config ]] || fail "Settings already exist. Edit $config and run ./scripts/deploy.sh without arguments."
    create_settings "$@"
elif [[ ! -f $config ]]; then
    usage >&2
    exit 1
fi
load_settings
check_storage
docker info >/dev/null
pool_compose --profile index config --quiet
revision=$(git rev-parse --short HEAD)
printf 'Building PoolNoodle %s with %s.\n' "$revision" "${POOLNOODLE_GPU:-cpu}"
# Finish pulls and builds before Compose can change the running containers.
export COMPOSE_PARALLEL_LIMIT=1
pool_compose --profile index pull --ignore-buildable
# Keep the CUDA and web builds separate on small servers, even with Buildx Bake.
pool_compose build immich-server
if [[ ${POOLNOODLE_GPU:-cpu} != cpu ]]; then
    pool_compose build immich-machine-learning
fi
pool_compose --profile index build home-video-api home-video-indexer home-video-refiner home-video-titler
check_storage
# An existing gateway can already be unhealthy while Immich is being replaced.
# Compose --wait would fail immediately on that stale result. Let Compose check
# the other active services first, including the one-shot db-password job.
services=$(pool_compose config --services)
backends=()
while IFS= read -r service; do
    [[ $service == home-video-gateway ]] || backends+=("$service")
done <<< "$services"
pool_compose up -d --no-build --wait --wait-timeout 900 "${backends[@]}" ||
    startup_failed 'Backend startup failed.'
pool_compose up -d --no-build --no-deps home-video-gateway ||
    startup_failed 'Gateway startup failed.'
wait_for_gateway
warm_video_filters || echo 'Warning: NVIDIA warm-up failed. Check GPU access before relying on real-time video.' >&2
printf 'PoolNoodle is ready at http://%s:2284/tv (revision %s)\n' "$POOLNOODLE_BIND" "$revision"
