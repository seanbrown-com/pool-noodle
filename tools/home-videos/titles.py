"""Index and render short, evidence-based video headings separately from original filenames."""
import re
from keywords import TOKEN, useful

# Increment for title rule changes. Keep the versioned frame caption when only text changes.
VERSION = 2


def initialize_titles(db):
    # Insert/update the queue in the same transaction as the source. A new ticket
    # invalidates results still being generated from an older transcript or tag set.
    db.executescript("""
        CREATE TABLE IF NOT EXISTS movie_titles (
            video TEXT PRIMARY KEY, version TEXT NOT NULL, heading TEXT NOT NULL,
            visual TEXT NOT NULL, poster BLOB NOT NULL, algorithm INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS title_queue (
            ticket INTEGER PRIMARY KEY AUTOINCREMENT, video TEXT UNIQUE NOT NULL,
            available INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS title_inputs (
            video TEXT PRIMARY KEY, version TEXT NOT NULL, thumbnail BLOB NOT NULL
        );
    """)
    for table, column, event, source in (
        ("title_inputs", "video", "INSERT", "new"),
        ("videos", "id", "INSERT", "new"),
        ("videos", "id", "UPDATE OF preview,captions,version", "new"),
        ("scene_labels", "video", "INSERT", "new"),
        ("scene_labels", "video", "DELETE", "old"),
        ("scene_labels", "video", "UPDATE", "new"),
    ):
        db.execute(f"""
            CREATE TRIGGER IF NOT EXISTS title_{table}_{event.split()[0]} AFTER {event} ON {table}
            BEGIN
              DELETE FROM title_queue WHERE video={source}.{column};
              INSERT INTO title_queue(video) VALUES({source}.{column});
            END
        """)
    with db:
        db.execute("""INSERT OR IGNORE INTO title_queue(video)
            SELECT id FROM videos v WHERE NOT EXISTS (
                SELECT 1 FROM movie_titles t WHERE t.video=v.id AND t.version=v.version AND t.algorithm=?
            ) ORDER BY (SELECT taken FROM scene_meta WHERE video=v.id) DESC""", (VERSION,))


def forget_title(db, key):
    db.execute("DELETE FROM title_inputs WHERE video=?", (key,))
    db.execute("DELETE FROM title_queue WHERE video=?", (key,))
    db.execute("DELETE FROM movie_titles WHERE video=?", (key,))


def headings(db, assets):
    if not assets:
        return []
    marks = ",".join("?" for _ in assets)
    rows = db.execute(f"SELECT video,version,heading FROM movie_titles WHERE video IN ({marks})", tuple(assets))
    return [{"id": key, "title": heading, "name": assets[key][1], "date": assets[key][2]}
            for key, stamp, heading in rows if stamp == assets[key][0] and heading]


def line_for_title(lines, context):
    # Quote a complete short cue. Never splice different phrases or invent dialogue.
    best, score = "", 0
    for line in lines:
        line = " ".join(line.split()).strip(' "“”')
        words = TOKEN.findall(line.casefold())
        terms = {w for w in words if len(w) > 1 and useful(w)}
        if not terms or len(line) > 39 or len(words) > 8 or len(set(words)) * 2 < len(words):
            continue
        if re.search(r"subscribe|for watching|subtitles by|www\.|https?://|all rights reserved|amara.org", line, re.I):
            continue
        if terms <= {"okay", "good", "sorry", "music", "think", "little", "time", "thank", "thanks",
                     "bye", "bye-bye", "goodbye", "remember", "heck", "oh", "wow", "talking"}:
            continue
        # Give short isolated fragments less weight than a clear line related to the action.
        related = len(terms & context)
        if not related and len(terms) < 2 and not (len(words) >= 2 and line.endswith("!")):
            continue
        weight = 4 * related + min(3, len(terms)) + int(line.endswith(("!", "?")))
        if weight > score:
            best, score = line, weight
    return best


THEMES = [
    ("Concert", "Live Concert"), ("Recital", "On Stage at the Recital"), ("Birthday", "Birthday Party"),
    ("Christmas", "Christmas"), ("Halloween", "Halloween"), ("Swimming", "Swimming"),
    ("Trampoline", "Jumping on the Trampoline"), ("Swing", "On the Swings"), ("Slide", "On the Slide"),
    ("Playground", "At the Playground"), ("Pool", "By the Pool"), ("Beach", "At the Beach"),
    ("Snow", "In the Snow"), ("Dancing", "Dancing"), ("Bath", "Bath Time"),
]


def compose(visual, labels, lines):
    scene = " ".join(visual.split()).strip(" .")
    scene = re.sub(r"^(?:a|an|the) ", "", scene, flags=re.I)
    scene = re.sub(r"\b(?:is|are) (\w+ing)\b", r"\1", scene)
    scene = re.sub(r"\b(?:laying) (in|on|down)\b", r"lying \1", scene)
    scene = re.sub(r"\btv\b", "TV", scene, flags=re.I)
    scene = re.sub(r"^(?:young|small) (baby|child|boy|girl)\b", r"\1", scene)
    scene = scene[:1].upper() + scene[1:]
    if len(scene) > 60:
        scene = scene[:61].rsplit(" ", 1)[0].rstrip(" ,")
    tags = set(labels)
    theme = next((name for tag, name in THEMES if tag in tags), "")
    if {"Swimming", "Pool"} <= tags:
        theme = "Swimming in the Pool"
    quote = line_for_title(lines, {w.casefold() for s in [scene, *tags] for w in TOKEN.findall(s)})
    if theme and not quote and "Singing" in tags:
        theme = {"Live Concert": "Singing at the Concert", "On Stage at the Recital": "Singing at the Recital"}.get(theme, theme)
    base = theme or scene or next(iter(sorted(tags)), "")
    if quote and base and len(base) + len(quote) <= 62:
        return f"{base} · “{quote}”"
    return base or (f"“{quote}”" if quote else "")
