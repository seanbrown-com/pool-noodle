"""Gallery is authoritative for both visibility and the current file version."""

import os
import re
import sqlite3
from itertools import groupby
from pathlib import Path
from uuid import UUID

import httpx

from keywords import forget, initialize_keywords, useful
from titles import forget_title, initialize_titles

VIDEO = {"type": {"eq": "VIDEO"}, "visibility": {"eq": "timeline"}, "isOffline": {"eq": False}}
PAGE = 40
CLOUD_SIZE = 75
WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)*")


def client(headers):
    url = os.environ["GALLERY_URL"].rstrip("/") + "/api/"
    return httpx.Client(base_url=url, headers=headers, timeout=90, follow_redirects=False, trust_env=False)


def owner_id(api):
    return str(UUID(api.get("users/me").raise_for_status().json()["id"]))


def eligible(asset, owner):
    # Also exclude trims. A pending render can still serve the pre-trim file.
    return (
        asset.get("ownerId") == owner
        and asset.get("type") == "VIDEO"
        and asset.get("visibility") == "timeline"
        and asset.get("isTrashed") is False
        and asset.get("isEdited") is False
        and asset.get("isOffline") is False
        and bool(asset.get("checksum") and asset.get("fileModifiedAt"))
    )


def videos(api, owner, ids=None, *, conditions=None, with_exif=False):
    filters = {**(conditions or {}), **VIDEO}
    if ids is not None:
        if not ids:
            return
        filters["or"] = [{"id": {"eq": key}} for key in set(ids)]
    request = {"filter": filters, "size": 250}
    if with_exif:
        request["withExif"] = True
    while True:
        page = api.post("search/metadata", json=request).raise_for_status().json()["assets"]
        for asset in page["items"]:
            if eligible(asset, owner) and (ids is None or asset["id"] in ids):
                yield asset
        cursor = page.get("nextCursor")
        if not cursor:
            break
        if cursor == request.get("cursor"):
            raise ValueError("Gallery repeated a search cursor")
        request["cursor"] = cursor


def version(asset):
    return asset["checksum"] + ":" + asset["fileModifiedAt"]


def database(owner):
    return Path(os.environ.get("VIDEO_INDEX", "/index")).resolve() / f"{UUID(owner)}.sqlite"


def initialize(db):
    initialize_keywords(db)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS videos (
            id TEXT PRIMARY KEY, version TEXT NOT NULL, profile TEXT NOT NULL,
            preview BLOB NOT NULL, captions TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS caption_jobs (
            video TEXT PRIMARY KEY, version TEXT NOT NULL, profile TEXT NOT NULL,
            source TEXT NOT NULL, signature TEXT NOT NULL, reason TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
            available INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS pending_captions ON caption_jobs(state,available);
        CREATE TABLE IF NOT EXISTS cues (
            id INTEGER PRIMARY KEY, video TEXT NOT NULL, start INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS by_video ON cues(video);
        CREATE VIRTUAL TABLE IF NOT EXISTS speech USING fts5(words);
        CREATE TABLE IF NOT EXISTS video_words (
            video TEXT NOT NULL, term TEXT NOT NULL, occurrences INTEGER NOT NULL, cue INTEGER NOT NULL,
            PRIMARY KEY(video,term)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS word_hits ON video_words(term,cue);
        CREATE TABLE IF NOT EXISTS word_totals (term TEXT PRIMARY KEY, occurrences INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS frequent_words ON word_totals(occurrences DESC,term);
        CREATE TRIGGER IF NOT EXISTS add_word AFTER INSERT ON video_words BEGIN
            INSERT INTO word_totals VALUES(new.term,new.occurrences)
            ON CONFLICT(term) DO UPDATE SET occurrences=occurrences+excluded.occurrences;
        END;
        CREATE TRIGGER IF NOT EXISTS drop_word AFTER DELETE ON video_words BEGIN
            UPDATE word_totals SET occurrences=occurrences-old.occurrences WHERE term=old.term;
            DELETE FROM word_totals WHERE term=old.term AND occurrences=0;
        END;
    """)
    initialize_titles(db)
    # One-time upgrade of existing subtitle indexes. No model or source files required.
    if db.execute("PRAGMA user_version").fetchone()[0] == 0:
        with db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM video_words")
            rows = db.execute("""
                SELECT cues.video, cues.id, speech.words FROM cues JOIN speech ON speech.rowid=cues.id
                ORDER BY cues.video,cues.start,cues.id
            """)
            for key, group in groupby(rows, key=lambda row: row[0]):
                index_words(db, key, ((cue, text) for _, cue, text in group))
            db.execute("PRAGMA user_version=1")


def index_words(db, key, lines):
    counts, first = {}, {}
    for cue, text in lines:
        for term in WORD.findall(text.casefold().replace("’", "'")):
            if len(term) <= 160:
                counts[term] = counts.get(term, 0) + 1
                first.setdefault(term, cue)
    db.executemany("INSERT INTO video_words VALUES(?,?,?,?)",
                   ((key, term, count, first[term]) for term, count in counts.items()))


def remove(db, key):
    forget(db, key)
    forget_title(db, key)
    db.execute("DELETE FROM caption_jobs WHERE video=?", (key,))
    clear_track(db, key)


def clear_track(db, key):
    db.execute("DELETE FROM video_words WHERE video=?", (key,))
    db.execute("DELETE FROM speech WHERE rowid IN (SELECT id FROM cues WHERE video=?)", (key,))
    db.execute("DELETE FROM cues WHERE video=?", (key,))
    db.execute("DELETE FROM videos WHERE id=?", (key,))


def write_track(db, key, stamp, profile, preview, captions, cues):
    # Caller owns the transaction so queue state, searchable terms and timestamps advance together.
    db.execute("DELETE FROM title_inputs WHERE video=? AND version!=?", (key, stamp))
    clear_track(db, key)
    db.execute("INSERT INTO videos VALUES(?,?,?,?,?)", (key, stamp, profile, preview, captions))
    lines = []
    for start, _, text in cues:
        row = db.execute("INSERT INTO cues(video,start) VALUES(?,?)", (key, start))
        db.execute("INSERT INTO speech(rowid,words) VALUES(?,?)", (row.lastrowid, text))
        lines.append((row.lastrowid, text))
    index_words(db, key, lines)


def save(db, asset, profile, preview, captions, cues):
    with db:
        write_track(db, asset["id"], version(asset), profile, preview, captions, cues)


def tag_cloud(db, api, owner):
    ids = [row[0] for row in db.execute("SELECT video FROM scene_meta")]
    if not ids:
        return []
    current = [(a["id"], version(a)) for a in videos(api, owner, ids if len(ids) <= PAGE else None)]
    with db:
        db.execute("CREATE TEMP TABLE visible (video TEXT PRIMARY KEY, version TEXT)")
        db.executemany("INSERT OR REPLACE INTO visible VALUES(?,?)", current)
        return db.execute("""
            SELECT label, count(DISTINCT video) AS n FROM scene_labels
            JOIN scene_meta USING(video) JOIN visible USING(video,version)
            GROUP BY label ORDER BY n DESC,label LIMIT ?
        """, (CLOUD_SIZE,)).fetchall()


def word_cloud(db, api, owner):
    db.create_function("cloud_term", 1, useful, deterministic=True)
    # Revalidate versions before exposing even a single word from a private caption.
    ids = [row[0] for row in db.execute("SELECT id FROM videos WHERE EXISTS "
                                      "(SELECT 1 FROM video_words WHERE video=videos.id)")]
    if not ids:
        return []
    current = {a["id"]: version(a) for a in videos(api, owner, ids if len(ids) <= PAGE else None)}
    with db:
        db.execute("BEGIN")
        stale = [(key,) for key, stamp in db.execute("SELECT id,version FROM videos")
                 if current.get(key) != stamp]
        if not stale:
            return db.execute("SELECT term,occurrences FROM word_totals WHERE cloud_term(term) ORDER BY occurrences DESC,term LIMIT ?",
                              (CLOUD_SIZE,)).fetchall()
        # A deleted, changed or hidden video must not influence the ranking, even before the next scan.
        db.execute("CREATE TEMP TABLE IF NOT EXISTS excluded (id TEXT PRIMARY KEY)")
        db.execute("DELETE FROM excluded")
        db.executemany("INSERT INTO excluded VALUES(?)", stale)
        return db.execute("""
            SELECT term,sum(occurrences) AS n FROM video_words
            WHERE video NOT IN (SELECT id FROM excluded) AND cloud_term(term)
            GROUP BY term ORDER BY n DESC,term LIMIT ?
        """, (CLOUD_SIZE,)).fetchall()


def word_matches(db, term, before):
    return db.execute("""
        SELECT w.cue,w.video,cues.start,speech.words,videos.version
        FROM video_words w JOIN videos ON videos.id=w.video
        JOIN cues ON w.cue=cues.id JOIN speech ON speech.rowid=w.cue
        WHERE w.term=? AND w.cue<? ORDER BY w.cue DESC LIMIT ?
    """, (term.casefold().replace("’", "'"), before, PAGE + 1)).fetchall()


def matches(db, phrase, before):
    # A literal phrase. User text is neither SQL nor an FTS expression.
    query = '"' + phrase.replace('"', '""') + '"'
    return db.execute("""
        SELECT cues.id, cues.video, cues.start, speech.words, videos.version
        FROM speech JOIN cues ON cues.id = speech.rowid JOIN videos ON videos.id = cues.video
        WHERE speech MATCH ? AND speech.rowid < ?
        ORDER BY speech.rowid DESC LIMIT ?
    """, (query, before, PAGE + 1)).fetchall()


def reader(owner):
    return sqlite3.connect(database(owner).as_uri() + "?mode=ro", uri=True)
