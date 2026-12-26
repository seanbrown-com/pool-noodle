# Direct playback and temporary streams

In Administration → Settings → Video Transcoding, enable **Real-time Transcoding**. Keep H.264 at 480p in the available combinations. Offer 720p and 1080p for TVs. The server can also offer HEVC. Use NVENC when available. This experimental setting also affects the stock Immich web viewer. Check GPU capacity alongside other services.

PoolNoodle web and TV 1.0.3 try the original for unedited videos. On a decoder failure or eight seconds of continuous buffering they request Immich's adaptive HLS stream. If streaming fails, they try the normal Immich playback URL, which can serve a saved conversion. Edited videos use normal playback. On TV, turn off **Force original video** for automatic fallback. Preview tiles never start a streaming session.

A real-time stream reads the original on demand. Immich removes idle session files after roughly five minutes plus a cleanup interval. A paused **Transcode Videos** queue stops new background conversions while the live streaming service continues to operate. In-flight work can finish. Leave the queue paused during the transition.

The Proxmox Compose override sets `POOLNOODLE_DIRECT_HEVC=1`. This skips background conversion for ordinary, nonfragmented 10-bit 4:2:0 HEVC MOVs under `/mnt/home-videos/` with streamable metadata under the **Required** policy. HEVC, MOV and the source audio must be accepted, real-time H.264 at 480p must be available, and edited derivatives are excluded. The skip leaves existing files and database records intact. Other media still follow the normal policy when jobs resume. Changing this environment variable to `0` and redeploying restores the normal conversion rule.

On NVIDIA deployments, the deploy script runs a single synthetic HDR frame through the GPU in the server container. This prepares the CUDA filters before the first viewer requests a segment. No library assets are used. If you recreate the server outside the deploy script, run `./scripts/poolnoodle-compose.sh warm-video` once. A warm-up warning leaves the server available. Check GPU access and retry before relying on adaptive playback.

## Retiring older copies

1. Keep originals mounted read-only and verify a current database backup. Record the asset ID, original path, original checksum, and generated path and size for each candidate. Exclude edited or trimmed assets, missing or unreadable sources, missing keyframes, unexpected paths, or files referenced elsewhere.
2. First test several recordings with **no** saved conversion. Include HDR, portrait, long 4K and older recordings. Try seeking, captions, sound, pause and resume, and a slower connection on each Fire Stick and browser. Check any older or native clients separately. A successful fallback to a saved file can mask a streaming problem.
3. Use a small reversible pilot. Under maintenance, detach only the verified unedited encoded-file records using an audited maintenance operation with an exact manifest. Retain the files and full original rows for rollback outside the managed media tree. Check the ordinary playback endpoint with a range request and decode both direct and adaptive playback. Restore the rows and files on failure.
4. After the pilot and a retention period, retire only verified generated files in small batches. Monitor disk usage and streaming errors. Never remove originals or edited files. Moving files on the same volume does not free space.

There is no selective removal command in this release. Deleting files by hand can leave the playback URL pointing to missing data. Disabling conversion and running all jobs can delete unrelated fallback copies. Neither operation is part of the upgrade.
