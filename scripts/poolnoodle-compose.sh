#!/usr/bin/env bash
# Shared server settings for deployment, updates and day-to-day Compose commands.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
config_dir="$HOME/.config/poolnoodle"
config="$config_dir/server.env"
base=tools/home-videos

fail() {
    printf 'PoolNoodle: %s\n' "$*" >&2
    exit 1
}

lock_deployment() {
    # update.sh execs the newly checked out deploy.sh with this lock still held.
    if [[ ${POOLNOODLE_LOCK_PID:-} != "$$" ]]; then
        command -v flock >/dev/null || fail 'Install util-linux on the Linux guest first.'
        (umask 077; mkdir -p "$config_dir")
        exec 9>"$config_dir/deploy.lock"
        flock -n 9 || fail 'Another deployment is running.'
        export POOLNOODLE_LOCK_PID=$$
    fi
}

load_settings() {
    [[ -f "$config" ]] || fail "Missing $config. Run ./scripts/deploy.sh --help first."
    # Only parse literal values. Never execute the settings file as a script.
    local key value
    POOLNOODLE_MEDIA_PATH=
    POOLNOODLE_BIND=127.0.0.1
    POOLNOODLE_GPU=
    POOLNOODLE_MEDIA_MOUNTS=0
    POOLNOODLE_TRANSCODES=
    while IFS='=' read -r key value || [[ -n "$key" ]]; do
        case "$key" in
            ''|'#'*) continue ;;
            POOLNOODLE_MEDIA_PATH|POOLNOODLE_BIND|POOLNOODLE_GPU|POOLNOODLE_MEDIA_MOUNTS|POOLNOODLE_TRANSCODES)
                printf -v "$key" '%s' "$value" ;;
            *) fail "Unknown setting in $config: $key" ;;
        esac
    done < "$config"
    # Support the separate GPU mode file from the original VM instructions.
    if [[ -z $POOLNOODLE_GPU && -f $config_dir/mode ]]; then
        POOLNOODLE_GPU=$(cat "$config_dir/mode")
    fi
    files=("$base/local.yaml" "$base/proxmox.yaml")
    case "${POOLNOODLE_GPU:-cpu}" in
        cpu) ;;
        cuda|cdi) files+=("$base/proxmox.$POOLNOODLE_GPU.yaml") ;;
        *) fail 'GPU must be cpu, cdi or cuda.' ;;
    esac
    if [[ -n $POOLNOODLE_TRANSCODES ]]; then
        files+=("$base/proxmox.transcodes.yaml")
    fi
    [[ $POOLNOODLE_MEDIA_PATH == /* && $POOLNOODLE_MEDIA_PATH != / ]] || fail "Check the absolute media path in $config."
    [[ $POOLNOODLE_BIND =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "Use a server IPv4 address in $config."
    export POOLNOODLE_MEDIA_PATH POOLNOODLE_BIND POOLNOODLE_TRANSCODES
    # Neither an interactive shell nor a local development .env should enable indexing.
    unset COMPOSE_PROFILES COMPOSE_ENV_FILES
}

check_storage() {
    local folder count=0
    [[ -d $POOLNOODLE_MEDIA_PATH && -r $POOLNOODLE_MEDIA_PATH && -x $POOLNOODLE_MEDIA_PATH ]] ||
        fail "Cannot read $POOLNOODLE_MEDIA_PATH."
    case "$POOLNOODLE_MEDIA_MOUNTS" in
        0) ;;
        root) mountpoint -q "$POOLNOODLE_MEDIA_PATH" || fail "Mount $POOLNOODLE_MEDIA_PATH first." ;;
        *)
            [[ $POOLNOODLE_MEDIA_MOUNTS =~ ^[1-9][0-9]*$ ]] || fail 'Expected root or a mount count.'
            for folder in "$POOLNOODLE_MEDIA_PATH"/*; do
                [[ -d $folder ]] || continue
                findmnt -rn -M "$folder" -o VFS-OPTIONS | grep -qw ro ||
                    fail "Expected a read-only mount at $folder."
                count=$((count + 1))
            done
            [[ $count == "$POOLNOODLE_MEDIA_MOUNTS" ]] ||
                fail "Expected $POOLNOODLE_MEDIA_MOUNTS library mounts, found $count."
            ;;
    esac
    if [[ -n $POOLNOODLE_TRANSCODES ]]; then
        [[ $POOLNOODLE_TRANSCODES == /* && -d $POOLNOODLE_TRANSCODES && -w $POOLNOODLE_TRANSCODES ]] ||
            fail "Missing or unwritable transcode directory at $POOLNOODLE_TRANSCODES."
        findmnt -rn -M "$(dirname "$POOLNOODLE_TRANSCODES")" -o VFS-OPTIONS | grep -qw rw ||
            fail 'Mount the writable transcode volume first.'
    fi
}

pool_compose() {
    local file
    local -a args=(-p poolnoodle --env-file /dev/null)
    for file in "${files[@]}"; do
        args+=(-f "$file")
    done
    docker compose "${args[@]}" "$@"
}

warm_video_filters() {
    [[ ${POOLNOODLE_GPU:-cpu} != cpu ]] || return 0
    # A cold CUDA compiler can take longer than Immich's 15-second HLS
    # segment deadline. Compile in the server's own cache with one fake frame.
    local filters='format=p010le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc'
    filters+=',hwupload_cuda,scale_cuda=-2:240,tonemap_cuda=desat=0:matrix=bt709:primaries=bt709'
    filters+=':transfer=bt709:tonemap=hable:tonemap_mode=lum:peak=100:format=nv12'
    echo 'Warming NVIDIA video filters...'
    pool_compose exec -T immich-server timeout -k 5s 90s ffmpeg -nostdin -hide_banner -loglevel error \
        -f lavfi -i color=s=640x360:d=0.1 -vf "$filters" -frames:v 1 -c:v h264_nvenc -preset p1 -f null -
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
    load_settings
    case "${1:-}" in
        warm-video) warm_video_filters; exit ;;
        ps|logs|config|stop|down|exec) ;;
        index)
            shift
            lock_deployment
            check_storage
            read -rsp 'Library owner API key: ' GALLERY_API_KEY
            echo
            [[ -n $GALLERY_API_KEY ]] || fail 'An API key is required.'
            export GALLERY_API_KEY
            pool_compose run --rm --no-deps -e GALLERY_API_KEY home-video-indexer "$@"
            exit
            ;;
        *) check_storage ;;
    esac
    pool_compose "$@"
fi
