# Run Immich and PoolNoodle on Proxmox

**Already have an LXC with Docker, read-only NAS mounts and a shared GPU?** Go straight to the [server deployment guide](../../scripts/README.md). It includes an LXC preset for one CDI GPU, four media mounts and a separate transcode volume. The PCI passthrough instructions below are for dedicated VM GPUs.

The shared GPU preset runs face frame extraction at normal priority and uses NVIDIA decoding for common 1080p and 4K H.264 and HEVC sources, including 10-bit HEVC. If decoding fails, the worker retries that sample on the CPU and uses software for the rest of that video. Sampling times, scene cuts and stored videos stay unchanged. To restore low-priority software extraction, set `POOLNOODLE_FACE_NVDEC=0` in the deployment environment and redeploy.

This guide sets up a **new, separate server** for an existing video library on a NAS. Immich owns accounts, the database, decoding and media access. In **Explore**, select **PoolNoodle →** to open the video interface at `/tv`. Phones and the [TV app](FIRE-TV.md) use the same gateway. All application services run in Docker inside the VM.

The example assumes a dedicated Ubuntu Server 24.04 LTS x86-64 VM, two RTX 3060s and a read-only NFS export. The example IP addresses are placeholders. Substitute your own throughout. Start with a small folder and keep any original installation until you have checked the new server. This procedure does not carry over your existing accounts, manual tags, people names, favorites or index. To keep them, restore a consistent backup of the existing stack before importing any videos. Never connect two live stacks to the same database or index.

## 1. Plan the VM and storage

| Resource | Suggested starting point |
| --- | --- |
| CPU | 8–12 vCPUs, type Host. Leave capacity for Proxmox and other guests. |
| Memory | 24–32 GiB with ballooning off while testing GPU passthrough. |
| Operating system | 64 GiB SSD, VirtIO SCSI, with QEMU Guest Agent enabled. |
| Docker data | Start with 500 GiB or more on expandable local SSD/NVMe. Measure a representative sample before indexing 4 TB. Transcodes can exceed this budget. |
| Source footage | Existing NAS export, mounted read-only at `/srv/videos`. Never put the Postgres or SQLite volumes on NFS. |
| Network | VirtIO NIC bridged to your LAN, DHCP reservation such as `192.168.1.60`. Reserve the address in the router. |

Use a single large local VM disk if easier. With a separate data disk, mount it persistently **before** installing Docker. Make sure you have local capacity for Docker and its container storage, including `/var/lib/containerd` when used. Include all data disks in VM backups. Keep a separate backup of the NAS originals.

## 2. Pass the GPUs through on the Proxmox host

Skip this section and step 5 for a CPU-only installation. Schedule a host maintenance window if you need firmware or kernel changes. Make sure you have another management path and a working console before assigning either GPU. Each assigned card becomes unavailable to the host and other guests. Follow the [Proxmox PCI passthrough guide](https://github.com/proxmox/pve-docs/blob/master/qm-pci-passthrough.adoc).

1. In the motherboard firmware enable Intel VT-d or AMD IOMMU/AMD-Vi, hardware virtualization and, where available, Above 4G Decoding for multiple cards.
2. In **Proxmox → node → Shell**, identify the individual cards by PCI address. Two identical cards can have identical vendor and device IDs.

```bash
lspci -nnk | grep -A3 -i nvidia
dmesg | grep -Ei 'DMAR|IOMMU|interrupt remapping'
find /sys/kernel/iommu_groups/ -type l | sort -V
proxmox-boot-tool status
```

3. If the IOMMU groups exist and interrupt remapping works, keep the boot settings. Otherwise check firmware first. On an Intel host that needs it, **append** `intel_iommu=on` to the existing kernel command line. AMD normally enables IOMMU automatically once firmware permits it. For GRUB, edit `GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub` and run `update-grub`. For systemd-boot, edit the existing single line in `/etc/kernel/cmdline` and run `proxmox-boot-tool refresh`. Use only the method for your bootloader. See [Proxmox boot configuration](https://github.com/proxmox/pve-docs/blob/master/system-booting.adoc).
4. Ensure `vfio`, `vfio_pci` and `vfio_iommu_type1` are available. If needed, add each on its own line in `/etc/modules-load.d/poolnoodle-vfio.conf` and run `update-initramfs -u -k all`. Reboot the host after changes and repeat the checks. Stop if a group includes a host-critical device such as the storage controller or NIC. Try a different slot. Avoid global device-ID binding for identical cards and unsafe isolation overrides.
5. Create the VM using **q35**, **OVMF (UEFI)**, an EFI disk and the Ubuntu Server ISO. Install Ubuntu with OpenSSH. Keep a virtual display for the Proxmox console. Shut down the VM.
6. Select **VM → Hardware → Add → PCI Device → Raw Device**. Select one RTX by PCI address, enable **All Functions** and **PCI-Express**, leave **Primary GPU** off. Repeat for the second card using its own address. Boot the VM. If a device is busy, check `lspci -nnk` on the host for the driver using that exact address before changing binding rules. A host using one of the cards for display may need another display adapter.
7. In Ubuntu run `lspci -nn | grep -i nvidia`. Expect two graphics controllers plus their associated functions. The guest PCI addresses may differ from the host.

## 3. Mount the existing videos in Ubuntu

Run all remaining server commands in the **Ubuntu VM**, in Bash, as your normal sudo-capable user.

```bash
sudo apt update
sudo apt install -y ca-certificates curl gnupg git util-linux nfs-common pciutils qemu-guest-agent
sudo systemctl enable --now qemu-guest-agent
sudo mkdir -p /srv/videos
sudoedit /etc/fstab
```

Grant this VM read-only access to the NAS export. Add **one** line to `/etc/fstab` with the real NAS address and export name. If you already have a persistent local or SMB mount, use its absolute path instead and skip the NFS line. See [Ubuntu NFS setup](https://documentation.ubuntu.com/server/how-to/networking/install-nfs/).

```fstab
192.168.1.20:/exports/home-videos /srv/videos nfs ro,hard,_netdev,nofail,nosuid,nodev,noexec 0 0
```

```bash
sudo systemctl daemon-reload
sudo mount /srv/videos
findmnt -M /srv/videos -o SOURCE,TARGET,FSTYPE,OPTIONS
ls -la /srv/videos | head
sudo -u '#10001' -g '#10001' find /srv/videos -type f -readable -print -quit
```

Confirm the correct source, `ro` and a readable file. Give the indexer UID/GID `10001:10001` read and directory traversal permissions on the NAS. Do not change ownership of the whole collection. With a dedicated VM, guard Docker startup against an unmounted NAS. This drop-in applies to **every Docker service in this VM**. Adjust both paths if you chose a different mount point.

```bash
sudo mkdir -p /etc/systemd/system/docker.service.d
printf '%s\n' '[Unit]' 'RequiresMountsFor=/srv/videos' 'ConditionPathIsMountPoint=/srv/videos' |
  sudo tee /etc/systemd/system/docker.service.d/videos.conf >/dev/null
sudo systemctl daemon-reload
```

If the NAS is offline, restore the mount and start Docker again before scanning. A directory existing at the mount point alone does not prove the share is present.

## 4. Install Docker Engine and Compose

These commands are for a fresh Ubuntu VM using [Docker’s apt repository](https://docs.docker.com/engine/install/ubuntu/). Use Compose 2.24.4 or newer for [`!override`](https://docs.docker.com/reference/compose-file/merge/). The commands below use `sudo docker`.

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
sudo docker run --rm hello-world
sudo docker info --format '{{.DockerRootDir}}'
df -h /var/lib/docker /var/lib/containerd /srv/videos
```

## 5. Install NVIDIA drivers and the container toolkit inside the VM

Install the [Ubuntu NVIDIA driver](https://ubuntu.com/server/docs/how-to/graphics/install-nvidia-drivers/) in the guest. If Secure Boot asks for key enrollment, finish that step in the VM console during reboot.

```bash
sudo apt install -y ubuntu-drivers-common linux-headers-$(uname -r)
sudo ubuntu-drivers list
sudo ubuntu-drivers install
sudo reboot
```

Reconnect over SSH. Verify both cards are visible before configuring containers. Use the current supported driver for your cards and the CUDA 12 runtime used by this checkout.

```bash
nvidia-smi -L
nvidia-smi --query-gpu=index,name,uuid,memory.total,driver_version --format=csv
```

Follow [NVIDIA’s toolkit instructions](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). Restarting Docker interrupts any containers already running in this VM.

```bash
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey |
  sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list |
  sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' |
  sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list >/dev/null
sudo apt update
sudo apt install -y nvidia-container-toolkit
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
sudo docker run --rm --gpus all ubuntu:24.04 nvidia-smi -L
```

The last command should list the same GPUs as the guest. Resolve missing devices here before building the stack. See [NVIDIA’s sample workload](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/sample-workload.html).

## 6. Clone PoolNoodle inside the guest

The following example uses a root shell inside the Ubuntu VM for Docker access. Use the same account for later maintenance. On subsequent logins, run `sudo -i` and `cd /opt/poolnoodle` again. All application builds run in Docker.

```bash
sudo -i
git clone --branch main https://github.com/seanbrown-com/pool-noodle.git /opt/poolnoodle
cd /opt/poolnoodle
```

## 7. Build and start the VM stack

For the VM from steps 1–5, use the two-GPU preset below. Omit `--gpu cuda` for a CPU-only build. A single GPU exposed through Docker CDI uses `--gpu cdi`. See [other layouts](../../scripts/README.md#2-choose-one-first-deployment) for the LXC preset and separate transcode storage.

```bash
./scripts/deploy.sh --media /srv/videos --mounted --gpu cuda
```

The script uses [local.yaml](local.yaml) and [proxmox.yaml](proxmox.yaml) with project name `poolnoodle`. The [two-GPU overlay](proxmox.cuda.yaml) builds ML from this checkout with `DEVICE=cuda`, runs two workers on cards 0 and 1, and exposes card 0 to the server for NVENC. The script saves settings under `~/.config/poolnoodle/server.env`. After the first configuration, run `./scripts/deploy.sh` without arguments to rebuild. The separate `docker/docker-compose.yml` setup has different settings and volume names.

## 8. Verify the gateway and GPU access

```bash
./scripts/poolnoodle-compose.sh ps -a
curl -fsS http://127.0.0.1:2284/api/server/ping
./scripts/poolnoodle-compose.sh run --rm --no-deps --entrypoint sh home-video-indexer \
  -c 'id && find /mnt/home-videos -type f -readable -print -quit'
```

Stop at a failed step and inspect `./scripts/poolnoodle-compose.sh logs --tail=100`. The ping should return `{"res":"pong"}`. The one-shot `db-password` service should exit successfully. The indexer runs on demand. Wait for initial model downloads. Check the selected directory contains your own files, and check the read-only bind in `./scripts/poolnoodle-compose.sh config`.

**For CUDA**, run these additional checks with the services running.

```bash
./scripts/poolnoodle-compose.sh exec immich-machine-learning nvidia-smi -L
./scripts/poolnoodle-compose.sh exec immich-machine-learning python -c \
  'import onnxruntime as ort; print(ort.get_available_providers())'
./scripts/poolnoodle-compose.sh exec immich-server nvidia-smi -L
./scripts/poolnoodle-compose.sh logs --tail=100 immich-machine-learning
```

Look for `CUDAExecutionProvider`, two cards in ML and one card in the server. Provider availability alone cannot prove a job ran on GPU. While processing several videos, run `watch -n 2 nvidia-smi` in another VM terminal. Check per-card memory, utilization and logs for fallback or library load errors. Use `Ctrl+C` to stop watching.

## 9. Create the owner account and enable home access

1. Keep the initial admin setup private. From a client with SSH access to the VM, run `ssh -N -L 12284:127.0.0.1:2284 vmuser@192.168.1.60`. Leave the SSH session open and visit [the forwarded setup page](http://127.0.0.1:12284). Create the administrator and, if desired, a separate library owner. Save the owner’s credentials.
2. Prefer a trusted HTTPS reverse proxy on this VM forwarding **the entire site**, including WebSockets, to `http://127.0.0.1:2284`. Use a hostname and certificate trusted by the phones and TVs. Keep the loopback setting for this option. Another option is an existing LAN proxy pointing to the private address in the next step, with access restricted to that proxy.
3. For a direct trusted-LAN test, allow TCP 2284 only from your home subnet in the Proxmox firewall before changing the binding. Edit `~/.config/poolnoodle/server.env` and set `POOLNOODLE_BIND=192.168.1.60` to **the VM’s reserved LAN address**. Run `./scripts/poolnoodle-compose.sh up -d --no-deps home-video-gateway`. Test `curl -fsS http://192.168.1.60:2284/api/server/ping` from a client on the LAN. The old loopback tunnel no longer applies. Plain HTTP exposes traffic to the network. Avoid router port forwarding and public exposure. Review [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/).
4. Visit the gateway in a browser and choose **PoolNoodle →** in **Explore**. The direct path is `/tv`. Give the TV app the **base URL** such as `https://video.example.net` or `http://192.168.1.60:2284`. Port 2283 goes directly to Immich and bypasses the companion API. Never publish the database, Valkey or ML ports.

## 10. Import a representative batch and tune the GPUs

1. Open **Administration → Settings → Machine Learning**. Enable Smart Search, facial recognition and any desired OCR. Keep the SigLIP 2 model `ViT-B-16-SigLIP2__webli` for the supplied event thresholds. Enable [whole-video face detection](../../docs/docs/features/video-faces.md) if you want faces from later in recordings. It costs more processing. Avoid resetting existing people.
2. Under **Video Transcoding** select NVIDIA NVENC for the GPU setup. Use H.264/AAC in MP4 for broad compatibility and start with incompatible sources only. Test a portrait iPhone MOV, HEVC, HDR and a long recording. Compare the original with playback, especially color and audio sync. Review [Immich hardware transcoding](https://docs.immich.app/features/hardware-transcoding/).
3. Go to **Administration → External Libraries**. Create a library owned by the intended user. Add an existing subfolder such as `/mnt/home-videos/2020` and scan. This is the **container path**. Immich indexes files in place. Avoid overlapping imports. Metadata and album membership live in the database. See [external libraries](https://docs.immich.app/features/libraries/).
4. Watch **Administration → Jobs** for metadata extraction, thumbnail generation, Smart Search, face detection, recognition and transcoding. Try two concurrent Smart Search jobs first. Increase one setting at a time while watching each GPU, CPU load, VM memory, disk space and NAS throughput. Lower concurrency on out-of-memory errors or if interactive searches stall.
5. Check that the sample is searchable, then measure actual local storage with `sudo docker system df -v` and `df -h`. Estimate total derivative storage by multiplying the measured additional storage per sample GB by your collection size in GB. Allow headroom for model caches, previews, future uploads and backups. Add the remaining folders gradually.

| Workload | What speeds it up |
| --- | --- |
| Smart Search, face and supported OCR models | One ML process per exposed GPU. This fork’s [worker launcher](../../machine-learning/immich_ml/gunicorn_conf.py) assigns devices round-robin. Each worker loads its own models. More cards improve throughput across concurrent jobs. A single request uses one worker. See [Immich ML acceleration](https://docs.immich.app/features/ml-hardware-acceleration/). |
| Video playback transcodes | NVENC on the GPU exposed to `immich-server`. For fewer competing jobs, reserve one GPU for transcoding and expose the others to ML. |
| Scene labels | The keyword pass queries the existing Smart Search index. Let Smart Search finish first. |
| Speech and short clips | [The indexer](worker.py) uses CPU int8 faster-whisper and CPU FFmpeg x264. First-pass transcription defaults to four threads. Allow CPU headroom for playback and the other workers. |
| Second-pass captions and titles | [The refiner](refine.py) uses one low-priority CPU thread. [ViT-GPT2](vision.py) uses a CPU ONNX session. Adding GPU reservations alone leaves those code paths unchanged. |

## 11. Generate previews, subtitles, keywords and titles

1. Sign in as the library owner. Under **Account Settings → API Keys** create a dedicated indexer key with `user.read`, `asset.read` and `asset.view`. The TV uses an email session separately. Keep the key out of Git, saved shell history and URLs. The shortcut prompts each time and passes it only to the temporary worker. Docker administrators can inspect a running container’s environment.
2. Run these commands in the VM. The limit counts successful media updates. The keyword refresh can still visit the whole owner library.

```bash
cd /opt/poolnoodle
./scripts/poolnoodle-compose.sh index --limit 10
./scripts/poolnoodle-compose.sh logs --tail=40 home-video-refiner home-video-titler
```

3. In PoolNoodle, check **Timeline**, hover playback, a title and the **⋮ → Download** menu. Play a known dialogue clip with captions enabled. Search a line under **Search → Spoken Word**. Check **Word Cloud** and **Tag Cloud** after refreshing. Some recordings have no audio or intelligible speech.
4. When satisfied, run `./scripts/poolnoodle-compose.sh index` without the limit. Use one first-pass worker per owner. The first pass uses `small.en`. Uncertain audio is queued for `large-v3-turbo`. A custom first-pass model changes this workflow. Subsequent runs resume by file version and settings. Review failures such as incomplete MOV files and restore clean originals from backup when available.
5. For later additions, first rescan the external library, wait for Immich jobs, then rerun `./scripts/poolnoodle-compose.sh index`. Use `./scripts/poolnoodle-compose.sh index --keywords-only` to refresh labels without redoing the media work. Immich library scanning and this companion step are separate. [Worker options and limitations](README.md#two-pass-subtitles) include handling of offline, edited and non-owned files.
6. To automate the companion pass, follow [nightly indexing](../../scripts/README.md#optional-nightly-indexing) inside the Docker guest. The timer uses a dedicated read-only key and shares the deployment lock with manual indexing and updates.

## 12. Back up, update and recover

- Back up the NAS independently. For a consistent cold VM backup, finish any running indexer, run `./scripts/poolnoodle-compose.sh stop`, and use **Proxmox → VM → Backup → Backup now** with all local data disks included and storage outside this VM. Preserve the source revision, `~/.config/poolnoodle/` and the named volumes, especially `postgres`, `credentials`, `uploads` and `video-index`. Keep a database dump as described in [Immich backup and restore](https://docs.immich.app/administration/backup-and-restore/). Protect backups like your original videos.
- After backup, verify the mount and run `./scripts/poolnoodle-compose.sh up -d --no-build --wait --wait-timeout 900`. Test restoring a backup to a separate, isolated VM before relying on it. Keep the same container paths and do not run two writers on the same volumes.
- For updates, record the running revision with `git rev-parse HEAD`, take a fresh backup and run `./scripts/update.sh main`. Substitute another trusted deployment branch or omit the branch to follow the current one. See [update behavior and recovery](../../scripts/README.md#4-update-from-github). Test playback, downloads, login and search. Restore a matching backup if you need to roll back a database migration.
- For GPU trouble, turn off hardware transcoding in Immich. Set `POOLNOODLE_GPU=cpu` in `~/.config/poolnoodle/server.env` and rerun `./scripts/deploy.sh`. Keep the same project and data volumes. To retry, restore the original GPU setting and deploy again.
- Do not use `docker compose down -v` for maintenance. It deletes the project’s persistent volumes. If the NAS disappears, pause scanning, stop the stack, restore the mount and verify it before resuming.

For on-demand playback and retiring existing conversions, see [Direct playback and temporary streams](PLAYBACK.md).
