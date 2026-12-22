# PoolNoodle for a NAS and Android Fire TV

Use **Explore → Home videos** or open `/tv` in PoolNoodle. Try one small folder before scanning a multi-terabyte collection. The [Android TV fork](https://github.com/seanbrown-com/Immich-Android-TV) reads the same PoolNoodle albums as the web app.

| What you want | Where to start |
| --- | --- |
| Play or shuffle | Use **Play all** for the current order or **Shuffle all** to play the loaded videos in random order. Both stop at the end of the loaded results. Shuffle plays each video once, starting at its first matching cue in spoken results. Use **Load more** before starting to include another page. Arrow keys move focus. Enter selects, Space pauses and Escape closes the player. |
| Revisit a year or a day | Select **Timeline** to show the date strip. It stays hidden in the other views. Each bar represents a recording day and its height shows the number of videos. Scroll sideways, select a bar or use the arrows to step through days. Use the year selector to narrow the range. **Date** also accepts an exact date. **Clear** removes the filter. |
| Browse by face | Open **People** and choose a portrait to see that person’s videos. Use **Select people**, choose several faces and press **Done** to find recordings that include everyone selected, even at different times. |
| Browse albums | Open **Albums**. Each tile shows a still from the latest available video. Hover to fade through random video stills from that album. Select a tile to open the album’s videos. Use the arrow beside the title to return to the grid. |
| Browse places | **Map** opens PoolNoodle's map filtered to videos and the selected date. It needs location metadata and an enabled map. Use the map's filters for additional criteria. |
| Find food, animals, landmarks or events | Use **Search scenes** for indexed words such as `concerts`, `swimming`, a city or a filename. Each word must have a match. **Events** has a second row with **Birthdays**, **Holidays**, **Concerts** and **Recitals**. Each starts with a minimum similarity. Birthdays also checks the word “birthday” in indexed subtitles. Holidays includes recordings made on the local calendar dates of major US celebrations. |
| Find concert recordings | **Concerts** starts with strong matches. Turn on **Include weaker matches** to review other performances or look for a recording the filter missed. Turn it off again before **Play all** or **Create album** if you only want the strongest matches. |
| Read a title | The first line describes the recording. The second shows the original filename in parentheses, then the recording date. Spoken results keep their matching line. On Android TV, focus a video for its label. The updated mobile apps show these lines in the video viewer. |
| Manage a recording | Open **⋮** at the bottom right of a card. **Add/Edit tags** shows assigned tags. Start typing to see matching suggestions. Select a suggestion or press Enter to stage a tag. **Save tags** includes text still in the field and verifies the assignment. **Search scenes** can find saved tags immediately. **Hide video** moves your recording to Archive, including on the main timeline. Use **Undo** or open Archive to restore it. |
| Save favorites | **Favorite** sets the per-user heart and adds the recording to your private **Favorites** album, creating it on first use. **Remove from favorites** reverses both changes. **Favorites** below Search shows your starred timeline videos. Changes through other Gallery clients can change the heart without editing the album. |
| Explore subtitles | **Word Cloud** shows up to 75 frequent words after filtering common English words and contractions. Larger words occur more often. Choose one to see each matching video once. Playback starts at its first matching caption. |
| Explore tags | **Tag Cloud** sizes tags by the number of videos they match. Each tag opens the exact set of recordings carrying that automatic label. Labels come from metadata and the scene index. Manual Gallery tags stay separate. |
| Find dialogue | After indexing, choose **Spoken words** and enter a word or phrase. Select a result to play at the start of that caption with captions enabled. A phrase must fit in one caption. |
| Make a TV playlist | Load the results you want, press **Create album**, select cards to exclude them, name the album and save. Repeated dialogue hits count once per video. Open the album on the TV. |

Albums are snapshots of the loaded videos. They keep references to full videos, without search time offsets or automatic updates. Use **Play all** for the current result order. The TV app can apply its own sort.

Both clouds cover the collection independently of the current search. Hover over a term to see its count. Open a link in a new tab to keep the cloud open. The subtitle indexer maintains word counts as it saves and removes videos. On the first scan after upgrading it also counts existing captions, without having to transcribe them again. Home videos checks current access and file versions before displaying either cloud. It prepares both layouts in memory. Reload the page after making changes.

## Test locally with Docker

Start Docker Desktop or a Docker Engine with Compose v2 and BuildKit. Run the following command from the repository root. The first build downloads images and compiles this checkout's server and web app inside Docker. It reuses the matching Gallery v6.0.0-rc.0 native runtime, plugins and CPU machine-learning image.

```bash
docker compose -f tools/home-videos/local.yaml up -d --build --wait
```

Open [PoolNoodle](http://127.0.0.1:2284), create the first administrator account, and upload a few test videos or connect an existing folder below. Once thumbnails appear, open [Home videos](http://127.0.0.1:2284/tv). Try the timeline, date filters and playback. The first machine-learning jobs may need to download models.

This test runs as the `poolnoodle-local` Compose project. Only the gateway listens on the Mac's loopback address. Uploads, the catalog, a generated database password, previews and model caches live in Docker volumes. An exited `db-password` container with exit code 0 is expected. The separate Fire TV devices cannot reach this loopback-only instance.

The default setup uses SigLIP 2 (`ViT-B-16-SigLIP2__webli`) in the local `immich-machine-learning` container. The server averages up to eight frame vectors per video. During indexing, the companion compares those vectors with scene prompts and stores the matching keywords. **Search scenes** looks up the stored keywords and metadata. It can return zero results even for a video with a similar appearance. Whisper runs separately in the indexer to produce captions. The containers download model files on first use and cache them in Docker volumes. The local test preloads the text model at startup so the first search can finish within the server's 15-second limit. This uses extra memory while Docker is running. If you change the search model, update `MACHINE_LEARNING_PRELOAD__CLIP__TEXTUAL` in `local.yaml` to match.

### Use an existing folder in the local test

Set `POOLNOODLE_MEDIA_PATH` in the ignored `tools/home-videos/.env` file to the absolute path of the folder containing your videos. For example, use `POOLNOODLE_MEDIA_PATH=/Volumes/Media/HomeVideos` on a Mac. The default is the empty `tools/home-videos/samples` folder. Docker mounts the selected folder read-only at `/mnt/home-videos` in the server, indexer and background refiner. Connect the drive before starting Docker or scanning. Docker will refuse to create a missing source folder.

After changing the path, run `docker compose -f tools/home-videos/local.yaml up -d --no-build --wait`. Open [External Libraries](http://127.0.0.1:2284/admin/library-management) as an administrator. Create a library for the intended owner if needed and add `/mnt/home-videos` as the import path. Scan after copying finishes. PoolNoodle indexes the files in place. Keep the drive connected for playback. Avoid changing this path to an unrelated folder while the library is active.

### Local previews and subtitles

For scene keywords, previews and spoken-word search, create an API key in the library owner's account with `user.read`, `asset.read` and `asset.view`. Run this in Bash or zsh. The indexer runs once and exits. The low-priority refiner runs separately in Docker. Repeat the scan after adding more videos. Use `--keywords-only` to update both metadata and scene labels without processing audio or video.

```bash
printf 'PoolNoodle indexer API key: '
read -rs GALLERY_API_KEY
echo
export GALLERY_API_KEY
docker compose -f tools/home-videos/local.yaml run --rm --build -e GALLERY_API_KEY home-video-indexer --limit 10
unset GALLERY_API_KEY
```

Reload Home videos after indexing. To inspect, stop, or start the local stack again, use these commands individually. Stopping preserves the test library.

```bash
docker compose -f tools/home-videos/local.yaml ps -a
docker compose -f tools/home-videos/local.yaml logs --tail=60
docker compose -f tools/home-videos/local.yaml stop
docker compose -f tools/home-videos/local.yaml up -d --wait
```

## Prepare a separate NAS deployment

These steps target a fresh deployment from this checkout. Run the commands from the repository root in Bash. For an existing installation, review the version and database upgrade path, back up the database and configuration and test separately first. The base Compose file uses fixed container names and publishes port 2283. Avoid starting a second stack with conflicting names or storage.

If you are transferring the initial local changes to a separate home server, copy `pool-noodle-home-videos.patch` there. In a fresh full clone, apply the patch to the matching base using the commands below. Skip this step if your checkout already contains Home videos.

```bash
git clone https://github.com/seanbrown-com/pool-noodle.git
cd pool-noodle
git switch -c codex/home-videos 7f9e991bb29199123c5baa805c7abdcfc4fb6cbe
git apply --check ../pool-noodle-home-videos.patch
git apply ../pool-noodle-home-videos.patch
```

1. Mount the NAS on the Docker host. Set the share to read-only where possible. Keep a separate backup of your originals. Check that the mount is live before a scan, especially after a reboot.
2. Use Docker with Compose v2 and BuildKit, Git with release tags, Bash, GNU sed, coreutils, tar, Node.js, jq and ImageMagick. On macOS the build helper looks for Homebrew's GNU sed and coreutils. It applies PoolNoodle's release branding in a temporary copy, then builds matching local server and CPU machine-learning images. Allow room for the temporary source tree and Docker build cache.
3. Prepare a private `docker/.env` and adjust the storage and password settings. The example below preserves any existing file.

```bash
test -f docker/.env || cp docker/example.env docker/.env
FORK_VERSION=v6.0.0-rc.0 bash tools/home-videos/build.sh
```

The version above matches the latest release tag reachable from this patch's base. For a later tagged checkout, omit the override to use Git's version detection. Set these values in `docker/.env` using your real host paths. Keep `DB_DATA_LOCATION` on local storage. Set a strong, unique alphanumeric `DB_PASSWORD` before the first startup. The overlay selects the two local images regardless of the sample `IMMICH_VERSION`.

```dotenv
HOME_VIDEO_PATH=/srv/nas/family-movies
UPLOAD_LOCATION=/srv/gallery/data
DB_DATA_LOCATION=/srv/gallery/postgres
HOME_VIDEO_BIND=127.0.0.1
```

`HOME_VIDEO_PATH` becomes `/mnt/home-videos` read-only inside PoolNoodle and the batch worker. The worker runs as UID/GID 10001. Give it read and directory traversal access to the mounted videos. The host path must exist. Keep the upload, database and cache paths outside the library.

```bash
gallery_compose() {
  docker compose --env-file docker/.env -f docker/docker-compose.yml \
    -f tools/home-videos/compose.yaml "$@"
}
gallery_compose --profile index config --quiet
gallery_compose up -d --build
gallery_compose ps
```

Open [the local gateway](http://127.0.0.1:2284) on the server. For other devices, point a trusted HTTPS reverse proxy at this gateway, forwarding the whole site including WebSockets. Use a hostname and certificate the sticks trust. Keep PoolNoodle's original port 2283 behind the firewall. It bypasses the caption and preview service. The gateway binds to loopback by default. A proxy running on another machine needs a reachable, protected bind address. Keep the worker and its database private.

## Scan a sample

In **Administration → External Libraries** create a library for the intended owner. Add a representative subfolder such as `/mnt/home-videos/2020` and scan it. Use the container path. [External libraries](https://docs.immich.app/features/libraries/) let PoolNoodle index existing files in place. If photos live alongside videos they can appear in PoolNoodle's regular timeline. The Home videos page filters for video.

- PoolNoodle's [format list](../../server/src/utils/mime-types.ts) includes MOV, MP4, M4V, AVI, MKV, MTS/M2TS, MPEG, 3GP, WMV and WebM. Test older iPhone H.264, portrait MOV, HEVC, 4K/HDR, slow motion and longer recordings from your own collection. Check orientations, dates, GPS, sound and seeking. Container recognition alone cannot guarantee decoding.
- In PoolNoodle's video transcoding settings, choose H.264 video and AAC audio in MP4 for broad playback compatibility. Configure it to transcode incompatible sources, including HEVC where necessary, and check color on HDR material. Let encoding jobs finish before testing the TV. Encoded copies can dominate storage. Measure disk use on the sample before scaling up.
- Enable Smart Search and facial recognition under **Administration → Settings → Machine Learning Settings**. Enable [Detect faces across the whole video](../../docs/docs/features/video-faces.md) before scanning. For previously scanned files use **Administration → Jobs → Face Detection → Missing**. **Reset** removes faces and names. Pet detection has its own whole-video setting.
- Wait for metadata extraction, thumbnails, Smart Search and face recognition to finish. Check both a named person and a scene query. Add more existing folders gradually and schedule PoolNoodle library rescans. A batch limit below only controls the extra indexer.

## Add previews and spoken-word search

In the library owner's account, create a dedicated API key limited to `user.read`, `asset.read` and `asset.view`. Use the same Bash session as above. Only the one-shot indexer receives the key. Keep it out of `docker/.env`, source control and the TV.

```bash
read -rs -p 'PoolNoodle indexer API key: ' GALLERY_API_KEY
echo
export GALLERY_API_KEY
gallery_compose run --rm --build -e GALLERY_API_KEY home-video-indexer --limit 10
unset GALLERY_API_KEY
```

### Automatic scene keywords

The default scan refreshes keywords for the collection before processing new recordings. It uses the existing local Smart Search index and the English prompts and maximum distances in [scenes.py](scenes.py), tuned for SigLIP 2. A server that ignores distance bounds cannot assign these labels. Metadata still works without visual classification. Refresh after Smart Search finishes or after editing metadata. Run `--keywords-only` for just this step.

The keyword index includes filenames, descriptions, locations, camera information and qualifying visual labels. Typed scene searches also match the signed-in user’s current Gallery tags. They use Gallery’s tag assignments directly, so additions and removals work without a scan. Tag Cloud remains limited to automatic labels. Search uses whole tokens and English stemming, so `concerts` can find `Concert`. A missing concept returns no videos. Visual labels have a fixed vocabulary and can be inaccurate. Add prompts to [scenes.py](scenes.py) and rebuild to expand it. Dates, albums and people still narrow the results. Event presets keep their dedicated thresholds. Word Cloud filtering has no effect on spoken-word search.

### Local video titles and poster recovery

A full companion scan also prepares titles. The separate **home-video-titler** container runs at low priority on one CPU and picks up existing videos automatically. It uses strong scene labels for recognizable activities. For other recordings it captions a frame from the middle of the existing preview with [ViT-GPT2](https://huggingface.co/Xenova/vit-gpt2-image-captioning) running locally in ONNX Runtime. It can quote a short subtitle line, with preference for a phrase related to the scene. These are machine suggestions. Both objects in the frame and words in background audio can be misidentified.

The model downloads to the shared Docker model cache the first time it is needed. The service has no Gallery key or originals mount. New or revised previews, subtitle tracks and automatic scene labels queue a title assessment. Previously generated visual descriptions can be reused when only the text changes. Title changes never rename a file or overwrite a description. Manual Gallery tags remain separate from automatic scene labels.

During generation and on clients without access to the owner's companion index, the original label remains available. The web grid refreshes visible titles periodically. To inspect progress, use `docker compose -f tools/home-videos/local.yaml logs --tail=20 home-video-titler`. If Gallery has no thumbnail, the card tries the larger Gallery preview, then a JPEG saved by the title worker. When no frame can be decoded, the card displays a placeholder. An empty source file needs to be recopied.

### Two-pass subtitles

The default first pass uses [faster-whisper](https://github.com/SYSTRAN/faster-whisper) `small.en` with voice detection. For a file with audio and no cues, unusually weak or repetitive cues, or fewer cues than its existing track, it saves a job to the owner's SQLite index. A video without an audio track is skipped. The worker commits this job before encoding a preview.

The separate `home-video-refiner` service runs Whisper `large-v3-turbo` with English decoding, level adjustment and no first-pass speech gate. It checks word timing, confidence and repeated text and rejects common filler phrases. Weak or empty output cannot erase a longer existing track. A successful replacement updates the player, word counts and searchable subtitles together. Uncertain results remain machine estimates. The two models download into a Docker volume on first use. Recordings stay local.

The refiner has one CPU thread, a one-CPU ceiling, CPU shares of 64 and a nice level of 15. It processes one file at a time and retries interrupted jobs. It checks the source and index version before publishing. Mounted originals remain read-only. For uploads outside the mount, the first pass temporarily stores compressed mono audio in the private index volume. It is removed after completion. The refiner needs no account key.

For the local stack, inspect or pause this worker independently of playback. A stopped job restarts the current video when the service starts again. A log entry marked `refined` means Turbo published a track. `review` means it found too little credible speech to replace the current result. Refresh Home videos to see updated captions and word counts.

```bash
docker compose -f tools/home-videos/local.yaml logs --tail=25 home-video-refiner
docker compose -f tools/home-videos/local.yaml stop home-video-refiner
docker compose -f tools/home-videos/local.yaml start home-video-refiner
```

`--preview-only` skips speech. `--captions-only` skips keyword and preview generation. A custom first model such as `--model base` selects a single-pass scan for other languages. Changing the model or language triggers reprocessing. Keep options consistent between batches.

Reload `/tv` after a batch. Hover over a card or focus it with the remote for a muted preview. Generated loops run for up to six seconds. Home videos and the standard web thumbnails can stream the playback URL while a loop is unavailable. Leaving the thumbnail stops playback.

Use **CC** to toggle a generated track in Home videos, the standard web viewer or the updated mobile and TV players. The button appears for an eligible recording with a track. Browser fullscreen controls also support the track. Open the regular viewer directly or start from a spoken-word result, which enables captions automatically. The apps need a connection to the gateway for captions. External players need their own subtitle support.

To process the entire test library, omit `--limit 10` from the local Docker command. For a manual single-pass retry of empty tracks use `--retry-empty --model base`. Run `--preview-only` separately for missing loops. A video with no audio stream has no spoken track. Quiet dialogue or music can confuse automatic speech detection. A zero-byte file needs a complete copy from the source.

For larger runs repeat the key entry and command with `--limit 100` or omit the limit for a complete pass. Run one first-pass indexer per owner at a time, after PoolNoodle has finished scanning. The background service can run alongside it. A scheduled run can use the same command with a securely supplied environment variable. Each completed file is committed separately. An interrupted run resumes by skipping unchanged files. Errors report the asset ID and retry on the next run. A complete enumeration removes obsolete entries. A scan that stops at its batch limit leaves unseen entries alone.

The worker covers **all eligible videos owned by that account**. It reads files under the mounted root directly. Other libraries and uploads use PoolNoodle playback, temporarily staging one movie at a time. Budget local space for the largest such movie, thumbnails, playback transcodes, models and the index. The `video-index` volume contains private previews, captions and searchable speech. Protect its contents and backups like the originals. The API reads it without a worker key and rechecks access in PoolNoodle. Archived, hidden, locked, trashed, offline, edited and other people's videos are excluded from this extra index.

## Install on Android-based Fire TV Sticks

The [upstream 8.0.1 APK](https://github.com/giejay/Immich-Android-TV/releases/tag/8.0.1) requires Android API 24 or newer. [Amazon's version table](https://developer.amazon.com/docs/fire-tv/fire-os-overview.html) places Fire OS 6 at API 25 and Fire OS 5 at API 22. Check each stick independently.

1. Install [Android SDK Platform Tools](https://developer.android.com/tools/releases/platform-tools) on a computer on the same trusted network. Follow [Amazon's ADB setup](https://developer.amazon.com/docs/fire-tv/connecting-adb-to-device.html) to enable debugging and find the stick's IP.
2. Run the commands below, replacing the example IP. The helper downloads the pinned upstream APK if needed, verifies its SHA-256 against the release digest and targets only that address. Approve the computer on the TV. If authorization was pending, rerun the command. Disable debugging after installation.

```bash
bash tools/home-videos/install-fire-tv.sh --verify-only
bash tools/home-videos/install-fire-tv.sh 192.168.1.50
```

3. Open Immich TV and enter the reachable PoolNoodle server URL. Use an account with access to the desired albums. If using a key, create a separate revocable key per stick following the [TV client's permission list](https://github.com/seanbrown-com/Immich-Android-TV#required-api-permissions).
4. Test a saved album, audio and seeking on each stick before expanding the scan. For a family account, share the album in PoolNoodle. Anyone with album access can view the full videos.

The pinned release plays albums and videos. For **video titles and CC**, use the updated Android TV fork. Place its debug APK at `tools/home-videos/downloads/PoolNoodle-TV-titles-debug.apk` and run `bash tools/home-videos/install-fire-tv.sh --titles 192.168.1.50` with the stick's address. The older `--captions` option still selects the previous build. The debug build uses its own app ID. Android only accepts an in-place update if the installed build and its replacement share a signing key. These local captions and titles APKs use different debug keys. If the captions build is already installed, removing it clears the TV app's local settings and sign-in. Keep your connection details available before switching. Point the app at the gateway and sign in with the library owner's TV key, including `user.read`, `asset.read` and `asset.view`. During a video, open the controls and select **CC**, or press the captions key on a supported remote. The remote's navigation pad moves between controls. The same player can hide captions again. Titles and transcripts are private to the library owner.

### Test the TV app against the Mac

For a temporary test on an Android device that supports ADB reverse port forwarding, leave Docker on loopback. Replace the example IP below with the address of your stick. Authorize this computer on the device and keep the connection open during the test.

```bash
bash tools/home-videos/install-fire-tv.sh --captions 192.168.1.50
adb connect 192.168.1.50:5555
adb -s 192.168.1.50:5555 reverse tcp:2284 tcp:2284
```

Enter `http://127.0.0.1:2284` as the server address in the test TV app. Open a captioned recording, show the playback controls and select **CC** twice. Also check that seeking changes the line and that switching videos clears it. When finished, remove the temporary forwarding rule, disconnect and turn off debugging.

```bash
adb -s 192.168.1.50:5555 reverse --remove tcp:2284
adb disconnect 192.168.1.50:5555
```

If the stick lacks reverse port forwarding, use the reachable HTTPS gateway described in the NAS setup.

See the [design and compatibility notes](../../specs/2026-12-21-home-videos-design.md) for the API, access matrix and test strategy.
