"""The two clouds have separate sources. Manual Gallery tags are matched only at query time."""
import re
from pathlib import Path

# Display filter only. All subtitle words remain in the searchable transcript and FTS index.
STOP = frozenset("""
a about above across after again against ah all am an and another any anybody anyone anything anyway are
around as at away back be because been before being below between both but by can cannot could did do
does doing done down during each eh else enough even ever every everybody everyone everything few for
from further get gets getting go goes going gone gonna got gotta had has have having he hello her here
hers herself hey hi him himself his how huh i if in into is it its itself just know knows let lets like
look looking make made many may me might more most much must my myself need no nor not now of off oh
on once one only or other our ours ourselves out over own please put really right same say said says see
she should so some somebody someone something still such take than that the their theirs them themselves
then there these they this those through to too under until up us very wanna want wants was we well were
what when where which while who whom why will with would yeah yep yes you your yours yourself yourselves
ha haha hahaha heh hm hmm m mm ooh uh um wow yup ya yo na la ahh gonna kinda also just doing getting
ain aren couldn didn doesn don hasn haven isn wasn weren wouldn shouldn couldn d ll re s t ve
""".split())
CONTRACTIONS = re.compile(r"^(?:i|you|he|she|it|we|they|that|there|here|what|who|where|when|why|how|let|y)'(?:s|ll|re|m|ve|d|all)$")
NEGATIVE = re.compile(r"^(?:is|are|was|were|do|does|did|has|have|had|could|would|should|ca|wo|must|need|ai|might|sha)n['’]t$")
TOKEN = re.compile(r"[^\W_]+(?:['’][^\W_]+)*")
GENERIC = {"img", "dsc", "dscn", "vid", "pict", "movie", "video", "clip", "image", "hd", "mov", "mp4", "mvi", "pxl", "copy", "edited"}


def useful(term):
    word = term.casefold().replace("’", "'")
    return bool(word and word not in STOP and not CONTRACTIONS.match(word) and not NEGATIVE.match(word)
                and not re.fullmatch(r"(?:ha|he|ho){2,}|[oua]h+|h+m+|m+|u+m+", word))


def initialize_keywords(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS scene_meta (
            video TEXT PRIMARY KEY, version TEXT NOT NULL, taken TEXT NOT NULL, metadata TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS scene_labels (
            video TEXT NOT NULL, label TEXT NOT NULL COLLATE NOCASE, source TEXT NOT NULL,
            PRIMARY KEY (video,label,source)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS by_label ON scene_labels(label,video);
        CREATE VIRTUAL TABLE IF NOT EXISTS scene_text USING fts5(
            terms, tokenize='porter unicode61 remove_diacritics 2'
        );
    """)


def metadata(asset):
    info = asset.get("exifInfo") or {}
    stem = Path(asset["originalFileName"]).stem
    labels = set()
    for key in ("city", "state", "country"):
        value = " ".join((info.get(key) or "").split())
        if value and len(value) <= 160 and TOKEN.search(value):
            labels.add(value)
    # Camera metadata is searchable, but device names, extensions and serial counters
    # should not dominate the cloud.
    parts = [stem, info.get("description"), asset.get("description"), asset.get("title")]
    for part in parts:
        for token in TOKEN.findall(part or ""):
            if 2 <= len(token) <= 80 and token.isalpha() and useful(token) and token.casefold() not in GENERIC:
                labels.add(token.capitalize())
    corpus = " ".join(filter(None, [*parts, info.get("make"), info.get("model"), *sorted(labels)]))
    return corpus, labels


def forget(db, key):
    db.execute("DELETE FROM scene_text WHERE rowid=(SELECT rowid FROM scene_meta WHERE video=?)", (key,))
    db.execute("DELETE FROM scene_labels WHERE video=?", (key,))
    db.execute("DELETE FROM scene_meta WHERE video=?", (key,))


def publish(db, key, stamp, date, corpus, labels, automatic):
    previous = db.execute("SELECT rowid,version,taken,metadata FROM scene_meta WHERE video=?", (key,)).fetchone()
    old = set(db.execute("SELECT label,source FROM scene_labels WHERE video=?", (key,)))
    # An unavailable ML server must not discard current labels or carry them to a replaced video.
    if automatic is None:
        automatic = {label for label, source in old if source == "ai" and previous and previous[1] == stamp}
    rows = {(label, "metadata") for label in labels} | {(label, "ai") for label in automatic}
    if previous and previous[1:] == (stamp, date, corpus) and old == rows:
        return
    forget(db, key)
    rowid = db.execute("INSERT INTO scene_meta VALUES(?,?,?,?)", (key, stamp, date, corpus)).lastrowid
    db.executemany("INSERT INTO scene_labels VALUES(?,?,?)", ((key, label, kind) for label, kind in rows))
    db.execute("INSERT INTO scene_text(rowid,terms) VALUES(?,?)", (rowid, corpus + " " + " ".join(sorted(automatic))))


def tag_matches(db, phrase, tags):
    # Apply the same whole-word and English inflection rules to the viewer's live
    # Gallery tags. Keep the temporary text outside the persistent scene index.
    tokens = TOKEN.findall(phrase)
    if not tokens or not tags:
        return []
    db.execute("CREATE VIRTUAL TABLE temp.manual_tags USING fts5(id UNINDEXED, value, tokenize='porter unicode61 remove_diacritics 2')")
    db.executemany("INSERT INTO manual_tags VALUES(?,?)", ((tag["id"], tag["value"]) for tag in tags))
    match = " AND ".join('"' + token + '"' for token in tokens)
    return [row[0] for row in db.execute("SELECT id FROM manual_tags WHERE manual_tags MATCH ?", (match,))]


def keyword_hits(db, phrase, tag, ascending, manual=()):
    # Only literal, whole-token variants. Quote each token individually so FTS operators
    # cannot turn a search into an OR, a prefix match or a match-all expression.
    tokens = TOKEN.findall(phrase)
    if not tokens:
        return []
    if tag:
        clause = "EXISTS (SELECT 1 FROM scene_labels l WHERE l.video=m.video AND l.label=?)"
        value = phrase
    else:
        clause = "m.rowid IN (SELECT rowid FROM scene_text WHERE scene_text MATCH ?)"
        value = " AND ".join('"' + token + '"' for token in tokens)
    order = "ASC" if ascending else "DESC"
    rows = db.execute(f"SELECT video,version,taken FROM scene_meta m WHERE {clause} ORDER BY taken {order},video", (value,))
    if not manual:
        return [(key, stamp) for key, stamp, _ in rows]
    # An asset may match both sources. Live matches already passed Gallery's
    # current visibility filters and carry its latest version and capture date.
    hits = {key: (stamp, taken) for key, stamp, taken in rows}
    hits.update(manual)
    ordered = sorted(sorted(hits), key=lambda key: hits[key][1], reverse=not ascending)
    return [(key, hits[key][0]) for key in ordered]
