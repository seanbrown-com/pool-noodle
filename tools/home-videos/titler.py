"""Resumable CPU worker for local video titles. Requires no Gallery credentials."""
import fcntl
import html
import os
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from uuid import UUID

import vision
from titles import THEMES, VERSION, compose, initialize_titles


def process_one(db):
    job = db.execute("""SELECT q.ticket,q.video,v.version,v.preview,v.captions,t.visual,t.poster
        FROM title_queue q LEFT JOIN videos v ON v.id=q.video
        LEFT JOIN movie_titles t ON t.video=v.id AND t.version=v.version
        WHERE q.available<=unixepoch() ORDER BY q.ticket LIMIT 1""").fetchone()
    if not job:
        return False
    ticket, key, stamp, clip, track, visual, poster = job
    try:
        if not stamp:
            with db:
                db.execute("DELETE FROM title_queue WHERE ticket=?", (ticket,))
            return True
        tags = [row[0] for row in db.execute("SELECT label FROM scene_labels WHERE video=? AND source='ai'", (key,))]
        lines = (html.unescape(block.partition("\n")[2]) for block in track.strip().split("\n\n")[1:])
        if clip and not poster:
            # Both operations reuse the small, locally staged preview. Never read a NAS path here.
            poster = vision.frame(clip, poster=True)
        # A confident event label already describes the full video. A single frame
        # can mistake a school performance for a game, so prefer the indexed theme.
        if clip and not visual and not any(tag in tags for tag, _ in THEMES):
            visual = vision.caption(clip)
        heading = compose(visual or "", tags, lines)
        with db:
            if not db.execute("DELETE FROM title_queue WHERE ticket=? AND video=?", (ticket, key)).rowcount:
                return True
            db.execute("INSERT OR REPLACE INTO movie_titles VALUES(?,?,?,?,?,?)",
                       (key, stamp, heading, visual or "", poster or b"", VERSION))
        print(f"{key}: title assessed", flush=True)
    except Exception as error:
        with db:
            db.execute("UPDATE title_queue SET available=unixepoch()+300 WHERE ticket=?", (ticket,))
        print(f"{key}: {type(error).__name__}, retrying title later", flush=True)
    return True


def serve(directory, once=False):
    with (directory / ".titles.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        initialized = set()
        while True:
            worked = False
            for path in sorted(directory.glob("*.sqlite")):
                try:
                    if path.stem != str(UUID(path.stem)):
                        continue
                    with closing(sqlite3.connect(path, timeout=45)) as db:
                        identity = (path, path.stat().st_ino)
                        if identity not in initialized:
                            initialize_titles(db)
                            initialized.add(identity)
                        worked |= process_one(db)
                except (sqlite3.Error, ValueError, OSError) as error:
                    print(f"Title index unavailable: {type(error).__name__}", flush=True)
            if not worked:
                vision.load.cache_clear()
                if once:
                    return
                time.sleep(15)


if __name__ == "__main__":
    os.umask(0o077)
    os.nice(12)
    serve(Path(os.getenv("VIDEO_INDEX", "/index")), os.getenv("TITLES_ONCE") == "1")
