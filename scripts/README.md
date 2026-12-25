# Deploy and update PoolNoodle on a Linux server

Run everything in the **LXC or VM that runs Docker**. The guest fetches the source, builds the images, and starts the services. Keep the terminal open during the initial build or run it in a persistent session such as `tmux`.

This creates a separate Docker Compose project named `poolnoodle`. A fresh install starts with an empty database. It does not migrate the `poolnoodle-local` test stack or a separate Immich installation. Back up any existing installation before migrating.

## 1. Clone on the server

For Proxmox, open the guest's console, or run `pct enter 102` on the host if your container ID is 102. For a VM, sign in to the guest. Use the same account for deployment and updates, with access to the local Docker daemon. The examples use a root shell (`sudo -i` on Ubuntu if needed).

You need Linux, Bash, Git, util-linux, Docker Engine with Buildx and a recent Docker Compose plugin. The [Proxmox guide](../tools/home-videos/PROXMOX.md) covers preparing a fresh VM. On Ubuntu with Docker already installed, run the following inside the guest.

```bash
apt-get update
apt-get install -y git ca-certificates util-linux curl nano
docker info >/dev/null
docker compose version
docker buildx version
git clone --branch main https://github.com/seanbrown-com/pool-noodle.git /opt/poolnoodle
cd /opt/poolnoodle
```

Use an empty destination. If the guest already has a clone of this branch from before the scripts were published, run `git pull --ff-only origin main` in that clean checkout first.

## 2. Choose one first deployment

### LXC with four NAS mounts and a shared NVIDIA GPU

Use this preset when all four video directories are mounted read-only immediately under `/mnt/home-videos`, and a separate writable volume is mounted at `/srv/poolnoodle-transcodes` with an existing `encoded-video` subdirectory. Verify the guest's GPU mapping first.

```bash
findmnt -rn -o TARGET,FSTYPE,VFS-OPTIONS | grep -E 'home-videos|poolnoodle-transcodes'
docker run --rm --device=nvidia.com/gpu=0 ubuntu:24.04 nvidia-smi -L
./scripts/deploy.sh --lxc
```

This uses [one shared CDI GPU](../tools/home-videos/proxmox.cdi.yaml) for machine learning and video transcoding. One ML worker loads models on demand. The [transcode mount](../tools/home-videos/proxmox.transcodes.yaml) holds only the generated files under `/data/encoded-video`. Other data, including previews and the database, stays in local Docker volumes.

### VM or custom LXC

For a NAS mounted at `/srv/videos`, choose one command. Replace the path with your own. Omit `--mounted` only if the media directory itself is not a mount point.

```bash
# CPU
./scripts/deploy.sh --media /srv/videos --mounted

# One shared GPU already working with Docker CDI
./scripts/deploy.sh --media /srv/videos --mounted --gpu cdi

# Two GPUs visible as 0 and 1 through the NVIDIA Docker runtime
./scripts/deploy.sh --media /srv/videos --mounted --gpu cuda
```

To use a separate transcode disk, append `--transcodes /srv/poolnoodle-transcodes/encoded-video`. Its parent must be the mounted volume. Otherwise the server stores encodes in the uploads volume. Choose this location before importing. Changing it later requires moving the existing encodes or regenerating them.

## 3. Verify and connect

The first run saves settings in `~/.config/poolnoodle/server.env`, checks storage, pulls dependencies and builds the application in Docker. Allow time for the web and CUDA builds. The script waits for service health and checks the gateway. An exited `db-password` container with status 0 is expected. The initial password lives in the private Docker credentials volume.

```bash
./scripts/poolnoodle-compose.sh ps -a
curl -fsS http://127.0.0.1:2284/api/server/ping
```

Expect `{"res":"pong"}`. The gateway starts on the guest's loopback interface. Create your administrator account privately before granting wider access.

- With SSH access to the **guest**, use a browser over a tunnel such as `ssh -N -L 12284:127.0.0.1:2284 user@guest-ip` and open [the forwarded setup page](http://127.0.0.1:12284).
- With only a Proxmox console, restrict inbound TCP 2284 to your own device in the guest firewall first. Set `POOLNOODLE_BIND` in the settings file to the guest's reserved LAN IPv4 address. Apply the gateway change below, then open the guest address on port 2284 from that device for setup. Plain HTTP sends credentials over the network. Use a trusted network or HTTPS.

```bash
nano ~/.config/poolnoodle/server.env
./scripts/poolnoodle-compose.sh up -d --no-deps --no-build --wait home-video-gateway
```

For long-term access, prefer a trusted HTTPS reverse proxy to the entire gateway, including WebSockets. Keep the binding on loopback for a proxy on this guest. Give the TV app the gateway base URL. Open **Explore → PoolNoodle →** in Immich or visit `/tv`.

The scripts never create an external library or start a bulk import. In **Administration → External Libraries**, create one library owned by your account. Start with one small folder under `/mnt/home-videos` inside the server container. After testing, add all four non-overlapping folder paths to that same library. Keep sharing off for private access. Avoid importing both a parent and its children.

After the Immich jobs finish, [create a limited library owner API key](../tools/home-videos/PROXMOX.md#11-generate-previews-subtitles-keywords-and-titles). The following command prompts for it and limits the first pass to ten successful media updates. The keyword refresh can still examine the full imported library.

```bash
./scripts/poolnoodle-compose.sh index --limit 10
```

### Optional nightly indexing

On a systemd guest deployed as root in `/opt/poolnoodle`, you can run the [indexer](systemd/poolnoodle-index) daily at **4 a.m. Pacific**. The [timer](systemd/poolnoodle-index.timer) follows daylight saving time and catches up after downtime when the guest starts. Keep scheduled external library scans enabled in Immich. Those scans discover files on the NAS. This job refreshes keywords across the owner's eligible videos and skips completed media work when the version and settings match. It never adds library paths. A file discovered after the job runs will be picked up on the next pass.

1. In the library owner's **Account Settings → API Keys**, create a separate key for nightly indexing with only `user.read`, `asset.read` and `asset.view`. These permissions apply to the account and are not limited to the pilot folder. Store the key inside the guest using this hidden prompt. This command refuses to overwrite an existing key.

```bash
cd /opt/poolnoodle
(
  set -euC
  umask 077
  keyfile=/root/.config/poolnoodle/index.key
  test ! -e "$keyfile"
  IFS= read -rs -p 'Nightly PoolNoodle key (hidden): ' key
  echo
  test -n "$key"
  printf '%s\n' "$key" > "$keyfile"
  stat -c '%a %U:%G %n' "$keyfile"
)
```

2. Confirm `600 root:root`. After any pilot run finishes, install and test the service. A manual start runs a full incremental pass and may take hours on a large library. Omit the last command to wait for the scheduled run.

```bash
install -Dm755 scripts/systemd/poolnoodle-index /usr/local/libexec/poolnoodle-index
install -m644 scripts/systemd/poolnoodle-index.{service,timer} /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/poolnoodle-index.{service,timer}
systemctl daemon-reload
systemctl enable --now poolnoodle-index.timer
systemctl list-timers poolnoodle-index.timer
systemctl start --no-block poolnoodle-index.service
```

3. Check the last run with `journalctl -u poolnoodle-index.service -n 30 --no-pager`. A successful one-shot service returns to inactive. The timer stays active. The worker uses two Whisper threads at reduced CPU priority. An unavailable scene model triggers up to two keyword-only retries. A missing mount, a busy deployment lock or a failed run blocks that pass. After correcting the issue, start the service again or wait for the next scheduled run.

The key stays outside Git and travels to the temporary worker over standard input. Treat guest backups as confidential. Only run trusted code in this checkout. Reinstall the files above after updating the scheduler, then run `systemctl restart poolnoodle-index.timer` to apply schedule changes. To disable future runs, use `systemctl disable --now poolnoodle-index.timer`, let any active run finish and revoke the specific nightly key in Immich. If rotating the key, replace the private file with the new value before re-enabling the timer.

## 4. Update from GitHub

Finish any active indexing run and [back up the database and volumes](../tools/home-videos/PROXMOX.md#12-back-up-update-and-recover) first. Run this in the same guest as the original deployment.

```bash
cd /opt/poolnoodle
./scripts/update.sh main
```

If you originally cloned `codex/home-videos`, the command above switches that checkout to `main` in place. For a different deployment branch, use its trusted name from `origin` in place of `main`, or run `./scripts/update.sh` to follow the currently checked-out branch. The selected branch must contain the deployment scripts and compatible Compose files. The updater fetches its head, switches branches if needed, fast-forwards an existing branch, and runs the **new checkout's** deploy script. It refuses local changes, missing deployment files and divergent commits. It never resets a branch or deletes volumes.

The server keeps the same project name, paths, GPU settings and volumes. To change settings, edit `~/.config/poolnoodle/server.env` using one unquoted `KEY=value` per line. `POOLNOODLE_MEDIA_MOUNTS` accepts `root` for a mounted media directory, a positive count for read-only child mounts or `0` for a local folder. Use `./scripts/deploy.sh` with no arguments to rebuild the checked-out revision using the saved settings.

During an update, the existing gateway can report `unhealthy` while Immich restarts. The script gives Compose up to 15 minutes to check the backend services, then starts or reuses the gateway. It checks the gateway immediately and retries up to 36 times at five-second intervals. These checks leave the containers running. Look for **PoolNoodle is ready** and the deployed Git revision after Docker reports a healthy gateway and the server responds with `pong`.

## Troubleshooting

```bash
git status -sb
./scripts/poolnoodle-compose.sh config --quiet
./scripts/poolnoodle-compose.sh logs --tail=100
./scripts/poolnoodle-compose.sh ps -a
```

- A failed pull or build stops before replacing running services. The checkout may already be at the new revision. Correct the problem and rerun `./scripts/deploy.sh`.
- If the gateway fails to recover, check `./scripts/poolnoodle-compose.sh logs --tail=100 home-video-gateway immich-server home-video-api`. The script prints the container status and exits with an error. It leaves the new containers in place for diagnosis.
- If startup fails, inspect logs before switching versions. Migrations may have run. Restore the matching backup if required. Avoid `down -v`, which deletes volumes.
- If a mount is missing, restore it before starting or indexing. The scripts check mounts at deployment time. Also ensure the host mounts storage before Docker restarts the services at boot.
- To check the update workflow in a disposable Git clone with simulated Docker commands, run `./scripts/test-deployment.sh`.
