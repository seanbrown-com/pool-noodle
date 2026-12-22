"""Persistent low-priority consumer for uncertain or missing first-pass captions."""
import fcntl
import os
import sqlite3
import tempfile
import time
from contextlib import closing
from pathlib import Path
from uuid import UUID

from catalog import write_track
from worker import model, probe, signature, transcribe, webvtt

MODEL = "large-v3-turbo"


def resolve(source, directory):
    path = Path(source)
    spool = (directory / "pending-audio").resolve()
    if path.is_absolute():
        if path.parent != spool or path.suffix != ".flac" or path.stem != str(UUID(path.stem)) or path.is_symlink():
            raise ValueError("Invalid staged audio")
        return path
    root = Path(os.environ["VIDEO_LIBRARY_ROOT"]).resolve()
    path = (root / path).resolve()
    if not path.is_relative_to(root):
        raise ValueError("Invalid media path")
    return path


def process_one(db, directory):
    # No lock or transaction during inference. A stopped container leaves the job pending.
    job = db.execute("""SELECT j.rowid,j.video,j.version,j.profile,j.source,j.signature,j.attempts
        FROM caption_jobs j JOIN videos v ON v.id=j.video AND v.version=j.version AND v.profile=j.profile
        WHERE j.state='pending' AND j.available<=unixepoch()
        ORDER BY j.available,j.rowid LIMIT 1""").fetchone()
    if not job:
        return False
    rowid, key, stamp, profile, source, identity, attempts = job
    guard = "rowid=? AND video=? AND version=? AND profile=? AND source=? AND signature=? AND state='pending'"
    params = job[:6]
    try:
        path = resolve(source, directory)
        if signature(path) != identity:
            raise ValueError("Source changed")
        duration, audio = probe(path)
        if not audio:
            raise ValueError("No audio")
        print(f"{key}: refining with {MODEL}", flush=True)
        with tempfile.TemporaryDirectory() as work:
            cues = transcribe(path, duration, Path(work) / "audio.wav", MODEL, "en", refine=True)
        if signature(path) != identity:
            raise ValueError("Source changed")
        with db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM caption_jobs WHERE " + guard, params).fetchone():
                return True
            current = db.execute("""SELECT preview,captions FROM videos WHERE id=? AND version=? AND profile=?""",
                                 (key, stamp, profile)).fetchone()
            if not current:
                return True
            # Retain a prior track if the larger model returns less of the recording.
            old_count = current[1].count(" --> ")
            if cues and len(cues) >= old_count:
                write_track(db, key, stamp, profile, current[0], webvtt(cues), cues)
                state = "refined"
            else:
                state = "review"
            db.execute("UPDATE caption_jobs SET state=? WHERE " + guard, (state, *params))
        print(f"{key}: {state} ({len(cues)} accepted cues)", flush=True)
        if Path(source).is_absolute():
            path.unlink(missing_ok=True)
    except Exception as error:
        # Back off on a disconnected NAS, decoder failure or model download interruption.
        delay = min(86400, 300 * 2 ** min(8, attempts))
        with db:
            db.execute("UPDATE caption_jobs SET attempts=attempts+1, available=unixepoch()+? WHERE " + guard,
                       (delay, *params))
        print(f"{key}: {type(error).__name__}, will retry in {delay}s", flush=True)
    return True


def drain(directory):
    active = set()
    worked = False
    for file in sorted(directory.glob("*.sqlite")):
        try:
            if file.stem != str(UUID(file.stem)):
                continue
            with closing(sqlite3.connect(file, timeout=45)) as db:
                if not db.execute("SELECT 1 FROM sqlite_master WHERE name='caption_jobs'").fetchone():
                    continue
                # At most one video per owner per turn, even with a large backlog.
                worked |= process_one(db, directory)
                active.update(x[0] for x in db.execute("SELECT source FROM caption_jobs WHERE state='pending'"))
        except sqlite3.Error as error:
            print(f"Index unavailable: {type(error).__name__}", flush=True)
            return False
        except ValueError:
            continue
    if not worked:
        # Clean up orphaned staging files after a removed asset or interrupted enqueue.
        for file in (directory / "pending-audio").glob("*.flac"):
            if str(file) not in active and file.stat().st_mtime < time.time() - 86400:
                file.unlink(missing_ok=True)
    return worked


if __name__ == "__main__":
    os.umask(0o077)
    os.environ["WHISPER_THREADS"] = "1"
    priority = os.nice(15)
    directory = Path(os.getenv("VIDEO_INDEX", "/index"))
    with (directory / ".refine.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        print(f"Caption refinement ready, nice={priority}, threads=1", flush=True)
        while True:
            if not drain(directory):
                model.cache_clear()
                time.sleep(30)
