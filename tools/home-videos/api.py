"""Read-only, same-origin companion. This process has no indexer credentials."""

import html
import sqlite3
from contextlib import closing
from typing import Literal
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field

from catalog import PAGE, client, database, matches, owner_id, reader, tag_cloud, version, videos, word_cloud, word_matches
from keywords import keyword_hits, tag_matches
from titles import headings

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
ROOT = "/api/home-videos"


@app.middleware("http")
async def private(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    return response


def session(request: Request):
    token = request.cookies.get("immich_access_token")
    if not token or any(not 33 <= ord(c) <= 126 or c in ';,"' for c in token):
        raise HTTPException(401)
    headers = {"cookie": "immich_access_token=" + token}
    # Recheck the same web-only exclusions when resolving cloud and speech hits.
    if request.headers.get("x-poolnoodle-web") == "1":
        headers["x-poolnoodle-web"] = "1"
    yield from authenticated(headers)


def authenticated(headers):
    try:
        with client(headers) as api:
            owner = owner_id(api)
            if not database(owner).is_file():
                raise HTTPException(404)
            yield api, owner
    except httpx.HTTPStatusError as error:
        raise HTTPException(401 if error.response.status_code in (401, 403) else 502) from None
    except (httpx.HTTPError, sqlite3.Error, KeyError, ValueError):
        raise HTTPException(503) from None


@app.get(ROOT + "/status")
def status(context=Depends(session)):
    return {"version": 1}


@app.get(ROOT + "/words")
def words(context=Depends(session)):
    api, owner = context
    with closing(reader(owner)) as db:
        return [{"label": label, "count": count} for label, count in word_cloud(db, api, owner)]


@app.get(ROOT + "/tags")
def tags(context=Depends(session)):
    api, owner = context
    with closing(reader(owner)) as db:
        return [{"id": label, "label": label, "count": count} for label, count in tag_cloud(db, api, owner)]


class DateRange(BaseModel):
    gte: str = Field(max_length=48)
    lt: str = Field(max_length=48)


class SceneSearch(BaseModel):
    phrase: str = Field(min_length=1, max_length=160)
    tag: bool = False
    ascending: bool = False
    favorites: bool = False
    before: int = Field(default=0, ge=0)
    people: list[str] = Field(default_factory=list, max_length=100)
    album: UUID | None = None
    takenAt: DateRange | None = None
    day: str | None = Field(default=None, pattern=r"^\d{4}-\d\d-\d\d$")


@app.post(ROOT + "/scenes")
def scenes(search: SceneSearch, context=Depends(session)):
    api, owner = context
    filters = {}
    if search.favorites:
        filters["isFavorite"] = {"eq": True}
    if search.people:
        filters["personIds"] = {"all": search.people}
    if search.album:
        filters["albumIds"] = {"all": [str(search.album)]}
    if search.takenAt:
        filters["takenAt"] = search.takenAt.model_dump()

    phrase = search.phrase.strip()
    with closing(reader(owner)) as db:
        manual = {}
        if not search.tag:
            # Cloud links are deliberately automatic only. Typed searches also
            # include current tag assignments, without needing a rescan.
            tags = api.get("tags").raise_for_status().json()
            ids = tag_matches(db, phrase, tags)
            for start in range(0, len(ids), PAGE):
                tagged = {**filters, "tagIds": {"any": ids[start:start + PAGE]}}
                for asset in videos(api, owner, conditions=tagged):
                    manual[asset["id"]] = (version(asset), asset.get("localDateTime") or "")
        hits = keyword_hits(db, phrase, search.tag, search.ascending, manual)

    # Fill a page after checking current access, file versions and the other Home videos filters.
    items, cursor = [], search.before
    while cursor < len(hits):
        batch = hits[cursor:cursor + PAGE]
        current = {a["id"]: a for a in videos(api, owner, [k for k, _ in batch], conditions=filters)}
        for key, stamp in batch:
            asset = current.get(key)
            if asset and version(asset) == stamp:
                date = (asset.get("localDateTime") or "")[:10]
                if not search.day or date == search.day:
                    if len(items) == PAGE:
                        return {"items": items, "before": cursor}
                    items.append({"id": key, "name": asset["originalFileName"], "date": date,
                                  "duration": asset.get("duration"), "isEdited": asset.get("isEdited")})
            cursor += 1
    return {"items": items, "before": None}


def derivative(asset_id, kind, context):
    api, owner = context
    key = str(asset_id)
    asset = next(videos(api, owner, [key]), None)
    if not asset:
        raise HTTPException(404)
    with closing(reader(owner)) as db:
        query = {
            "preview": "SELECT preview FROM videos WHERE id=? AND version=?",
            "captions": "SELECT captions FROM videos WHERE id=? AND version=?",
            "poster": "SELECT poster FROM movie_titles WHERE video=? AND version=?",
        }[kind]
        row = db.execute(query, (key, version(asset))).fetchone()
    if not row or not row[0] or row[0] == "WEBVTT\n\n":
        raise HTTPException(404)
    return row[0]


def player_session(request: Request):
    # Only the two per-video player endpoints accept a TV key. Never accept a key in a URL.
    key = request.headers.get("x-api-key")
    if key is None:
        yield from session(request)
        return
    if (not key or request.cookies.get("immich_access_token") or len(request.headers.getlist("x-api-key")) != 1
            or any(not 33 <= ord(c) <= 126 or c in ';,"' for c in key)):
        raise HTTPException(401)
    yield from authenticated({"x-api-key": key})


def milliseconds(value):
    hours, minutes, seconds = value.split(":")
    return (int(hours) * 60 + int(minutes)) * 60000 + int(seconds.replace(".", ""))


def require_playback(request, asset_id, context):
    if "x-api-key" in request.headers:
        # In addition to user.read and asset.read, a restricted TV key must have asset.view.
        api, _ = context
        with api.stream("GET", f"assets/{asset_id}/video/playback", headers={"Range": "bytes=0-0"}) as check:
            if check.status_code not in (200, 206):
                raise HTTPException(404)


def title_rows(ids, context):
    api, owner = context
    assets = {a["id"]: (version(a), a["originalFileName"], (a.get("localDateTime") or "")[:10])
              for a in videos(api, owner, ids)}
    with closing(reader(owner)) as db:
        return headings(db, assets)


class TitlePage(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=PAGE)


@app.post(ROOT + "/titles")
def titles(page: TitlePage, context=Depends(session)):
    return title_rows([str(key) for key in page.ids], context)


@app.get(ROOT + "/{asset_id}/title")
def player_title(asset_id: UUID, request: Request, context=Depends(player_session)):
    rows = title_rows([str(asset_id)], context)
    if not rows:
        raise HTTPException(404)
    require_playback(request, asset_id, context)
    return rows[0]


@app.get(ROOT + "/{asset_id}/cues")
def player_cues(asset_id: UUID, request: Request, context=Depends(player_session)):
    """Timed plain text for native controls. Only parse the indexer's own WebVTT format."""
    vtt = derivative(asset_id, "captions", context)
    require_playback(request, asset_id, context)
    cues = []
    for block in vtt.strip().split("\n\n")[1:]:
        timing, text = block.split("\n", 1)
        start, end = timing.split(" --> ")
        cues.append({"startMs": milliseconds(start), "endMs": milliseconds(end), "text": html.unescape(text)})
    return cues


@app.get(ROOT + "/{asset_id}/{kind}")
def media(asset_id: UUID, kind: Literal["preview", "captions", "poster"], context=Depends(session)):
    formats = {"preview": "video/mp4", "captions": "text/vtt", "poster": "image/jpeg"}
    return Response(derivative(asset_id, kind, context), media_type=formats[kind])


class Search(BaseModel):
    phrase: str = Field(min_length=1, max_length=160)
    before: int = Field(default=2**63 - 1, gt=0, le=2**63 - 1)
    word: bool = False


@app.post(ROOT + "/speech")
def speech(search: Search, context=Depends(session)):
    api, owner = context
    with closing(reader(owner)) as db:
        lookup = word_matches if search.word else matches
        rows = lookup(db, search.phrase.strip(), search.before)
    # Never trust an old index hit. Recheck the whole page in one viewer-scoped request.
    current = {asset["id"]: asset for asset in videos(api, owner, [r[1] for r in rows[:PAGE]])}
    return {
        "items": [
            {"id": key, "name": current[key]["originalFileName"], "date": (current[key].get("localDateTime") or "")[:10],
             "startMs": start, "text": words, "isEdited": current[key].get("isEdited")}
            for _, key, start, words, fingerprint in rows[:PAGE]
            if key in current and version(current[key]) == fingerprint
        ],
        "before": rows[PAGE - 1][0] if len(rows) > PAGE else None,
    }
