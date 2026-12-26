"""One resumable pass over the owner's Gallery library. No writes to Gallery."""

import argparse
import html
import json
import math
import re
import os
import sqlite3
import subprocess
import sys
import tempfile
import wave
from functools import lru_cache
from pathlib import Path
from uuid import UUID, uuid4

import httpx

from catalog import VIDEO, client, database, eligible, initialize, owner_id, remove, save, version, videos, write_track
from keywords import forget, metadata, publish
from scenes import visual_labels

CHUNK = 600
INPUT = ["-protocol_whitelist", "file", "-threads", "2"]


def ffmpeg(*args):
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-nostdin", "-y", *args],
        check=True, timeout=900,
    )


def probe(source):
    info = subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-show_entries",
        "format=duration:stream=codec_type", "-of", "json", source,
    ], timeout=90)
    media = json.loads(info)
    duration = float(media["format"]["duration"])
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("Unknown duration")
    return duration, any(stream["codec_type"] == "audio" for stream in media["streams"])


def preview(source, duration, path):
    # Seek separately to avoid decoding hours of video just to make the hover loop.
    starts = [0] if duration <= 6 else [(duration - 2) * fraction for fraction in (0.08, 0.5, 0.92)]
    inputs, filters = [], []
    for i, start in enumerate(starts):
        inputs.extend([*INPUT, "-ss", str(start), "-t", "6" if len(starts) == 1 else "2", "-i", source])
        filters.append(
            f"[{i}:V:0]setpts=PTS-STARTPTS,fps=12:round=up,"
            "scale=384:384:force_original_aspect_ratio=decrease:force_divisible_by=2,"
            f"setsar=1,format=yuv420p[v{i}]"
        )
    streams = "".join(f"[v{i}]" for i in range(len(starts)))
    filters.append(f"{streams}concat=n={len(starts)}:v=1:a=0[out]")
    ffmpeg(*inputs, "-filter_complex_threads", "2", "-filter_complex", ";".join(filters), "-map", "[out]", "-an", "-map_metadata", "-1",
           "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-crf", "27",
           "-maxrate", "500k", "-bufsize", "500k", "-movflags", "+faststart", path)
    probe(path)
    return path.read_bytes()


def timestamp(ms):
    seconds, millis = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02}.{millis:03}"


def webvtt(cues):
    return "WEBVTT\n\n" + "".join(
        f"{timestamp(start)} --> {timestamp(end)}\n{html.escape(text, quote=False)}\n\n"
        for start, end, text in cues
    )


@lru_cache(maxsize=1)
def model(name):
    from faster_whisper import WhisperModel
    from huggingface_hub.errors import LocalEntryNotFoundError
    options = {"device": "cpu", "compute_type": "int8", "cpu_threads": int(os.getenv("WHISPER_THREADS", "4"))}
    try:
        return WhisperModel(name, local_files_only=True, **options)
    except (LocalEntryNotFoundError, FileNotFoundError):
        return WhisperModel(name, **options)


class Transcript(list):
    uncertain = False


def confident(segment):
    return segment.avg_logprob >= -0.75 and segment.no_speech_prob < 0.5 and segment.compression_ratio < 2.1


def credible_line(segment, text):
    # Without the first pass speech gate, silence/music can produce fluent boilerplate.
    words = segment.words or []
    normalized = " ".join(re.findall(r"[^\W_]+", text.casefold()))
    if (not confident(segment) or not words or not normalized
            or normalized in {"thank you", "thanks", "you", "music", "bye", "goodbye", "the end"}
            or re.search(r"thanks? (you )?for watching|please subscribe|subtitles by|this video is brought", normalized)):
        return False
    timed = [w for w in words if 0 < w.end - w.start <= 2.5]
    return len(timed) >= 0.75 * len(words) and sum(w.probability for w in words) / len(words) >= 0.62


def transcribe(source, duration, wav, name, language, retry_empty=False, *, refine=False):
    # Bound both Whisper's decoded PCM and temporary audio, even for a multi-hour tape.
    import numpy as np

    cues = Transcript()
    for offset in range(0, math.ceil(duration), CHUNK):
        ffmpeg(*INPUT, "-ss", str(offset), "-t", str(CHUNK), "-i", source, "-map", "0:a:0",
               "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav)
        with wave.open(str(wav), "rb") as audio:
            samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2")
        if not samples.size:
            continue
        pcm = samples.astype(np.float32) / 32768
        if retry_empty or refine:
            # Short, distant speech may be missed at the original recording level.
            peak = float(np.abs(pcm).max())
            if not peak:
                continue
            pcm *= max(1.0, min(32.0, 0.95 / peak))
        segments, _ = model(name).transcribe(
            pcm, language=language, vad_filter=not refine, beam_size=5 if refine else 3,
            word_timestamps=refine, temperature=0.0,
            vad_parameters={"threshold": 0.25 if retry_empty else 0.32, "min_silence_duration_ms": 700,
                            "min_speech_duration_ms": 120 if retry_empty else 250, "speech_pad_ms": 470},
            condition_on_previous_text=False,
        )
        seen = set()
        for segment in segments:
            start = round(1000 * (offset + segment.start))
            end = round(1000 * min(duration, offset + segment.end))
            text = " ".join(segment.text.split())
            if not text or end <= start:
                continue
            normalized = text.casefold().strip(" !?,.")
            weak = not confident(segment) or normalized in seen
            if refine and (weak or not credible_line(segment, text)):
                cues.uncertain = True
                continue
            seen.add(normalized)
            cues.uncertain |= weak
            cues.append((start, end, text))
    return cues


def source_for(api, asset, work):
    # The same read-only bind mount is visible at the same path in both containers.
    root = os.getenv("VIDEO_LIBRARY_ROOT")
    if root and asset.get("libraryId"):
        source = Path(asset["originalPath"]).resolve()
        if source.is_relative_to(Path(root).resolve()) and source.is_file():
            return source

    # Uploaded videos and other libraries are staged one at a time. Never forward the key to redirects.
    source = Path(work) / "movie"
    key = str(UUID(asset["id"]))
    with api.stream("GET", f"assets/{key}/video/playback") as response:
        response.raise_for_status()
        with source.open("wb") as output:
            for block in response.iter_bytes(1024 * 1024):
                output.write(block)
    return source


def signature(source):
    stat = source.stat()
    return f"{stat.st_size}:{stat.st_mtime_ns}"


def job_source(source, work, db):
    if source != Path(work) / "movie":
        return str(source.relative_to(Path(os.environ["VIDEO_LIBRARY_ROOT"]).resolve()))
    # The offline worker has no API key. For an upload, stage only mono audio,
    # never the full playback copy. External NAS folders never need this spool.
    directory = Path(db.execute("PRAGMA database_list").fetchone()[2]).parent / "pending-audio"
    directory.mkdir(mode=0o700, exist_ok=True)
    target = directory / f"{uuid4()}.flac"
    try:
        ffmpeg(*INPUT, "-i", source, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000",
               "-map_metadata", "-1", "-c:a", "flac", target)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return str(target)


def process(api, db, asset, profile, options):
    key = str(UUID(asset["id"]))
    with tempfile.TemporaryDirectory() as work:
        source = source_for(api, asset, work)
        if source.stat().st_size == 0:
            raise ValueError("empty file, restore a complete copy of the original")
        duration, audio = probe(source)
        row = db.execute("SELECT profile,preview,captions FROM videos WHERE id=? AND version=?",
                         (key, version(asset))).fetchone()
        clip = row[1] if row else b""
        if not options.preview_only and (not row or row[0] != profile or options.retry_empty):
            before = signature(source)
            cues = transcribe(source, duration, Path(work) / "audio.wav", options.model, options.language,
                              options.retry_empty) if audio else []
            if before != signature(source):
                raise ValueError("file changed while indexing")
            reason = None
            shorter = row and len(cues) < row[2].count(" --> ")
            if audio and (not cues or shorter or getattr(cues, "uncertain", False)):
                reason = "uncertain" if cues else "empty"
            queue = options.model == "small.en" and not options.retry_empty
            pending = job_source(source, work, db) if reason and queue else None
            status = f"{len(cues)} cues" if cues else ("check speech" if audio else "no audio track")
            with db:
                db.execute("BEGIN IMMEDIATE")
                # Keep existing captions and preview if a rerun is empty or uncertain.
                if reason and row and len(row[2]) > len(webvtt([])):
                    db.execute("UPDATE videos SET profile=? WHERE id=? AND version=?",
                               (profile, key, version(asset)))
                    status = "kept current track"
                else:
                    write_track(db, key, version(asset), profile, clip, webvtt(cues), cues)
                db.execute("DELETE FROM caption_jobs WHERE video=?", (key,))
                if pending:
                    stamp = signature(Path(pending)) if Path(pending).is_absolute() else before
                    db.execute("""INSERT INTO caption_jobs(video,version,profile,source,signature,reason)
                                  VALUES(?,?,?,?,?,?)""", (key, version(asset), profile, pending, stamp, reason))
                    status += f", queued {reason}"
            print(f"{key}: {status}", flush=True)
        if not options.captions_only and not clip:
            clip = preview(source, duration, Path(work) / "loop.mp4")
            if not row and options.preview_only:
                save(db, asset, profile, clip, webvtt([]), [])
            else:
                with db:
                    db.execute("UPDATE videos SET preview=? WHERE id=? AND version=?", (clip, key, version(asset)))
            print(f"{key}: {len(clip)} bytes preview", flush=True)


def index_keywords(db, assets, labels):
    # An atomic snapshot means a failed/partial scan cannot clear the old tag cloud.
    with db:
        db.execute("BEGIN IMMEDIATE")
        old = {row[0] for row in db.execute("SELECT video FROM scene_meta")}
        for asset in assets:
            key = asset["id"]
            old.discard(key)
            auto = labels.get((key, version(asset)), set()) if labels is not None else None
            publish(db, key, version(asset), asset["localDateTime"], *metadata(asset), auto)
        for key in old:
            forget(db, key)


def refresh_keywords(api, owner, db, *, reconcile=False):
    assets = list(videos(api, owner, with_exif=True))
    if reconcile:
        # Only a complete, owner-scoped snapshot can retire previously indexed Live Photos.
        # Cancel old speech and title tickets before the expensive scene and media passes.
        with db:
            db.execute("BEGIN IMMEDIATE")
            old = {row[0] for row in db.execute("""SELECT id FROM videos UNION SELECT video FROM scene_meta
                UNION SELECT video FROM movie_titles UNION SELECT video FROM title_inputs""")}
            for key in old.difference(asset["id"] for asset in assets):
                remove(db, key)
    labels = {}
    try:
        for asset, label in visual_labels(api, owner, VIDEO, eligible):
            labels.setdefault((asset["id"], version(asset)), set()).add(label)
    except (ValueError, KeyError, httpx.HTTPError) as error:
        print(f"Scene classification unavailable ({type(error).__name__}), keeping current labels", file=sys.stderr)
        labels = None
    index_keywords(db, assets, labels)
    print(f"{len(assets)} videos indexed for keywords", flush=True)
    return assets


def stage_titles(api, db, assets, limit=None):
    # Keep the API key in the owner scan. The offline titler consumes small thumbnails
    # independently of Whisper, without creating dummy transcript or preview rows.
    staged = unavailable = 0
    for asset in assets:
        key, stamp = str(UUID(asset["id"])), version(asset)
        if db.execute("""SELECT 1 FROM movie_titles WHERE video=?1 AND version=?2 AND length(poster)>0 AND heading!=''
            UNION ALL SELECT 1 FROM title_inputs WHERE video=?1 AND version=?2
            UNION ALL SELECT 1 FROM videos WHERE id=?1 AND version=?2 AND length(preview)>0""",
                      (key, stamp)).fetchone():
            continue
        thumbnail = b""
        try:
            response = api.get(f"assets/{key}/thumbnail", params={"size": "thumbnail"}, timeout=10)
            response.raise_for_status()
            if response.headers.get("content-type", "").startswith("image/"):
                thumbnail = response.content
        except httpx.HTTPError:
            # Scene labels can still supply a title. The preview will follow later.
            pass
        unavailable += int(not thumbnail)
        with db:
            db.execute("INSERT OR REPLACE INTO title_inputs VALUES(?,?,?)", (key, stamp, thumbnail))
        staged += 1
        if limit and staged >= limit:
            break
    print(f"{staged} early title jobs staged, {unavailable} thumbnails unavailable", flush=True)


def scan(api, options):
    # Use the same server-side Live Photo pairing and CID rules as the web library
    # for every worker search, including smart search and partial reruns.
    if api is not None:
        api.headers["x-poolnoodle-web"] = "1"
    owner = owner_id(api)
    path = database(owner)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=45)
    profile = json.dumps(["v2", options.model, options.language]) if not options.preview_only else "preview"
    processed = failed = 0
    try:
        initialize(db)
        keywords_only = getattr(options, "keywords_only", False)
        if keywords_only or not (options.preview_only or options.captions_only):
            assets = refresh_keywords(api, owner, db, reconcile=not keywords_only and not options.limit)
            if keywords_only:
                return 0
            stage_titles(api, db, assets, options.limit)
            del assets
        old = {row[0] for row in db.execute("SELECT id FROM videos")}
        for asset in videos(api, owner):
            key = asset["id"]
            old.discard(key)
            row = db.execute("SELECT profile,length(preview),length(captions) FROM videos WHERE id=? AND version=?",
                             (key, version(asset))).fetchone()
            if row and options.retry_empty and row[2] > len(webvtt([])):
                continue
            if row and not options.retry_empty and (options.preview_only or row[0] == profile) and (options.captions_only or row[1]):
                continue
            try:
                process(api, db, asset, profile, options)
                processed += 1
            except (OSError, ValueError, RuntimeError, KeyError, httpx.HTTPError, subprocess.SubprocessError) as error:
                message = str(error) if isinstance(error, ValueError) else type(error).__name__
                print(f"{key}: {message}, will retry on next scan", file=sys.stderr)
                failed += 1
            if options.limit and processed >= options.limit:
                break
        else:
            # Only reconcile after a complete, successful enumeration.
            with db:
                for key in old:
                    remove(db, key)
    finally:
        db.close()
    print(f"{processed} indexed, {failed} failed")
    return int(bool(failed))


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, help="Maximum successful updates (omit for a full pass)")
    parser.add_argument("--model", default="small.en", help="faster-whisper model name or local directory")
    parser.add_argument("--language", help="Optional audio language code, e.g. en")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--keywords-only", action="store_true", help="Refresh metadata and AI scene keywords only")
    mode.add_argument("--preview-only", action="store_true")
    mode.add_argument("--captions-only", action="store_true", help="Skip preview encoding and keep existing clips")
    mode.add_argument("--retry-empty", action="store_true", help="Retry only missing tracks with quieter and shorter speech detection")
    args = parser.parse_args()
    args.captions_only |= args.retry_empty
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    with client({"x-api-key": os.environ.pop("GALLERY_API_KEY")}) as gallery:
        sys.exit(scan(gallery, args))
