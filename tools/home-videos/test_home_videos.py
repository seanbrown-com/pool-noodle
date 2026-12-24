import json
import os
import sqlite3
import subprocess
import tempfile
import unittest
from argparse import Namespace
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

import api
import catalog
import worker


def movie(owner):
    return dict(id=str(uuid4()), originalFileName="graduation.mov", type="VIDEO", ownerId=owner,
                checksum="abc", fileModifiedAt="2025-01-01", isEdited=False, isOffline=False,
                isTrashed=False, visibility="timeline")


def gallery(handler, headers=None):
    return httpx.Client(base_url="http://gallery/api/", transport=httpx.MockTransport(handler), headers=headers)


class HomeVideoTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        config = patch.dict(os.environ, VIDEO_INDEX=directory.name)
        config.start()
        self.addCleanup(config.stop)
        self.owner = str(uuid4())
        self.asset = movie(self.owner)
        self.db = sqlite3.connect(catalog.database(self.owner))
        self.addCleanup(self.db.close)
        catalog.initialize(self.db)
        self.cues = [(1250, 2500, "Happy birthday, Zoë! <3")]
        catalog.save(self.db, self.asset, "base", b"clip", worker.webvtt(self.cues), self.cues)
        self.seed_title(self.db)

    def seed_title(self, db):
        with db:
            db.execute("INSERT INTO movie_titles VALUES(?,?,?,?,?,?)",
                       (self.asset["id"], catalog.version(self.asset), "A birthday", "cake", b"jpg", 1))

    def test_atomic_reindex_literal_fts_and_pagination(self):
        self.assertIn("00:00:01.250 --> 00:00:02.500\nHappy birthday, Zoë! &lt;3", worker.webvtt(self.cues))
        self.assertEqual(worker.timestamp(3661090), "01:01:01.090")
        for query in ['" OR *', 'happy OR birthday', '""', 'missing', '!!!']:
            self.assertFalse(catalog.matches(self.db, query, 100))
        self.assertEqual(catalog.matches(self.db, "birthday zoe", 100)[0][2], 1250)
        with self.assertRaises(sqlite3.IntegrityError):
            catalog.save(self.db, self.asset, "bad", None, "", [])
        self.assertTrue(catalog.matches(self.db, "birthday", 100))
        cues = [(i, i + 1, "Party") for i in range(44)]
        catalog.save(self.db, self.asset, "new", b"clip", worker.webvtt(cues), cues)
        self.assertFalse(catalog.matches(self.db, "birthday", 100))
        first = catalog.matches(self.db, "party", 100)
        rest = catalog.matches(self.db, "party", first[catalog.PAGE - 1][0])
        self.assertEqual([r[2] for r in first[:catalog.PAGE] + rest], list(reversed(range(44))))

    def test_scan_skips_unchanged_and_prunes_only_after_complete_scan(self):
        second = movie(self.owner)
        third = movie(self.owner)
        options = Namespace(limit=1, model="base", language=None, preview_only=True, captions_only=False, retry_empty=False)
        cursors = []

        def respond(request):
            if request.url.path.endswith("/me"):
                return httpx.Response(200, json={"id": self.owner})
            body = json.loads(request.content)
            self.assertEqual(body["filter"], catalog.VIDEO)
            cursors.append(body.get("cursor"))
            page = {"items": [third], "nextCursor": None} if body.get("cursor") else {
                "items": [second], "nextCursor": "next"
            }
            return httpx.Response(200, json={"assets": page})

        catalog.save(self.db, second, "base", b"clip", "", [])
        with gallery(respond) as client, patch.object(worker, "process") as process:
            self.assertEqual(worker.scan(client, options), 0)
            self.assertEqual(cursors, [None, "next"])
            self.assertEqual(process.call_args.args[2], third)
            self.assertTrue(catalog.matches(self.db, "birthday", 100))
            options.limit = None
            self.assertEqual(worker.scan(client, options), 0)
            self.assertFalse(catalog.matches(self.db, "birthday", 100))

    def test_preview_failure_does_not_block_speech_or_require_retranscription(self):
        opts = Namespace(model="tiny", language=None, preview_only=False, captions_only=False, retry_empty=False)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "clip.mov"
            path.write_bytes(b"source")
            with (patch.object(worker, "source_for", return_value=path),
                  patch.object(worker, "probe", return_value=(4, True)),
                  patch.object(worker, "transcribe", return_value=self.cues) as transcription,
                  patch.object(worker, "preview", side_effect=[ValueError("bad preview"), b"clip"]) as make):
                asset = movie(self.owner)
                with self.assertRaises(ValueError):
                    worker.process(None, self.db, asset, "tiny", opts)
                self.assertEqual(len(catalog.matches(self.db, "birthday", 100)), 2)
                opts.preview_only = True
                worker.process(None, self.db, asset, "preview", opts)
                self.assertEqual(self.db.execute("SELECT profile,preview,captions FROM videos WHERE id=?",
                                                (asset["id"],)).fetchone(), ("tiny", b"clip", worker.webvtt(self.cues)))
                transcription.assert_called_once()
                opts.captions_only, opts.preview_only = True, False
                worker.process(None, self.db, movie(self.owner), "tiny", opts)
                self.assertEqual(make.call_count, 2)

    def test_retry_only_empty_tracks_and_preserve_existing_previews(self):
        opts = Namespace(model="tiny", language="en", preview_only=False, captions_only=True,
                         retry_empty=True, limit=None)
        empty = movie(self.owner)
        catalog.save(self.db, empty, "preview", b"existing", worker.webvtt([]), [])
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "movie.mov"
            path.write_bytes(b"source")
            with (patch.object(worker, "owner_id", return_value=self.owner),
                  patch.object(worker, "videos", return_value=[self.asset, empty]),
                  patch.object(worker, "source_for", return_value=path),
                  patch.object(worker, "probe", return_value=(4, True)),
                  patch.object(worker, "transcribe", return_value=self.cues) as transcription):
                self.assertEqual(worker.scan(None, opts), 0)
                self.assertEqual(worker.scan(None, opts), 0)
                transcription.assert_called_once()
                self.assertTrue(transcription.call_args.args[-1])
                opts.retry_empty = False
                transcription.return_value = []
                worker.process(None, self.db, empty, "another-model", opts)
                self.assertEqual(len(catalog.matches(self.db, "birthday", 100)), 2)
                self.assertEqual(self.db.execute("SELECT preview FROM videos WHERE id=?",
                                                 (empty["id"],)).fetchone()[0], b"existing")

    def test_precomputed_words_backfill_replace_remove_and_one_match_per_video(self):
        other = movie(self.owner)
        cues = [(200, 900, "Toy toy!"), (950, 1500, "TOY Zoë’s Cat, cat.")]
        catalog.save(self.db, self.asset, "base", b"clip", "", cues)
        catalog.save(self.db, other, "base", b"clip", "", [(40, 80, "toy")])
        # Simulate the original index without the materialized counts.
        self.db.executescript("DELETE FROM video_words; PRAGMA user_version=0;")
        catalog.initialize(self.db)
        catalog.initialize(self.db)
        counts = dict(self.db.execute("SELECT * FROM word_totals"))
        self.assertEqual(counts, {"toy": 4, "zoë's": 1, "cat": 2})
        matches = catalog.word_matches(self.db, "TOY", 100)
        self.assertEqual([(m[1], m[2]) for m in matches], [(other["id"], 40), (self.asset["id"], 200)])
        self.assertEqual(catalog.word_matches(self.db, "toy", matches[0][0]), matches[1:])
        with self.assertRaises(sqlite3.IntegrityError):
            catalog.save(self.db, self.asset, "bad", None, "", [])
        self.assertEqual(dict(self.db.execute("SELECT * FROM word_totals")), counts)
        catalog.save(self.db, self.asset, "new", b"clip", "", [(40, 60, "Dog")])
        with self.db:
            catalog.remove(self.db, other["id"])
        self.assertEqual(dict(self.db.execute("SELECT * FROM word_totals")), {"dog": 1})

    def test_nas_source_stays_inside_mount_and_other_files_use_playback(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "library"
            root.mkdir()
            inside = root / "take.mov"
            inside.write_bytes(b"camera")
            outside = Path(temp) / "private.mov"
            outside.write_bytes(b"outside")
            link = root / "link.mov"
            link.symlink_to(outside)
            asset = dict(self.asset, libraryId=str(uuid4()), originalPath=str(inside))
            calls = []

            def playback(request):
                calls.append(request.url.path)
                return httpx.Response(200, content=b"from gallery")

            with patch.dict(os.environ, VIDEO_LIBRARY_ROOT=str(root)), gallery(playback) as client:
                self.assertEqual(worker.source_for(client, asset, temp), inside.resolve())
                self.assertFalse(calls)
                for change in [{"originalPath": str(link)}, {"originalPath": str(root / ".." / outside.name)},
                               {"originalPath": str(root / "missing")}, {"libraryId": None}]:
                    staged = worker.source_for(client, {**asset, **change}, temp)
                    self.assertEqual(staged.read_bytes(), b"from gallery")
                self.assertEqual(calls, [f"/api/assets/{asset['id']}/video/playback"] * 4)
            self.assertEqual(inside.read_bytes(), b"camera")
            self.assertEqual(outside.read_bytes(), b"outside")

    def test_viewer_and_file_state_matrix(self):
        actors = ["owner", "space-owner", "space-editor", "space-viewer", "non-member", "admin"]
        states = [{}, {"visibility": "archive"}, {"visibility": "hidden"}, {"visibility": "locked"},
                  {"isOffline": True}, {"isTrashed": True}, {"isEdited": True}, {"type": "IMAGE"},
                  {"fileModifiedAt": "2026-01-01"}, {"checksum": "replaced"}, {"missing": True}]
        key = self.asset["id"]
        for actor in actors:
            who = self.owner if actor == "owner" else str(uuid4())
            # Even if a second index has a stale copy, sharing the asset cannot grant access.
            if actor != "owner":
                with closing(sqlite3.connect(catalog.database(who))) as other:
                    catalog.initialize(other)
                    catalog.save(other, self.asset, "base", b"clip", worker.webvtt(self.cues), self.cues)
                    self.seed_title(other)
            for changes in states:
                def respond(request):
                    self.assertEqual(request.headers["cookie"], "immich_access_token=the-session")
                    self.assertNotIn("x-api-key", request.headers)
                    if request.url.path.endswith("/me"):
                        return httpx.Response(200, json={"id": who})
                    self.assertEqual(json.loads(request.content)["filter"]["or"], [{"id": {"eq": key}}])
                    items = [] if changes.get("missing") else [{**self.asset, **changes}]
                    return httpx.Response(200, json={"assets": {"items": items, "nextCursor": None}})

                with self.subTest(actor=actor, changes=changes), patch.object(
                    api, "client", lambda headers: gallery(respond, headers)
                ), TestClient(api.app) as browser:
                    browser.cookies.set("immich_access_token", "the-session")
                    expected = actor == "owner" and changes == {}
                    cards = browser.post(api.ROOT + "/titles", json={"ids": [key]})
                    self.assertEqual(len(cards.json()), int(expected))
                    for kind in ["preview", "captions", "title", "poster"]:
                        response = browser.get(f"{api.ROOT}/{key}/{kind}")
                        self.assertEqual(response.status_code, 200 if expected else 404)
                        self.assertIn("no-store", response.headers["cache-control"])
                    native = browser.get(f"{api.ROOT}/{key}/cues")
                    self.assertEqual(native.status_code, 200 if expected else 404)
                    if expected:
                        self.assertEqual(native.json(), [{"startMs": 1250, "endMs": 2500, "text": self.cues[0][2]}])
                    hits = browser.post(api.ROOT + "/speech", json={"phrase": "birthday"})
                    self.assertEqual(hits.status_code, 200)
                    self.assertEqual(len(hits.json()["items"]), int(expected))
                    cloud = browser.get(api.ROOT + "/words")
                    self.assertEqual(cloud.status_code, 200)
                    self.assertIn("no-store", cloud.headers["cache-control"])
                    self.assertEqual([r["label"] for r in cloud.json()], ["birthday", "happy", "zoë"] if expected else [])
                    words = browser.post(api.ROOT + "/speech", json={"phrase": "birthday", "word": True})
                    self.assertEqual(words.json(), hits.json())
                    if expected:
                        self.assertEqual(hits.json()["items"][0]["startMs"], 1250)
        self.assertEqual(self.db.execute("SELECT count(*) FROM videos").fetchone()[0], 1)

    def test_tv_requires_owner_read_and_view_rights_on_the_same_asset(self):
        from itertools import product
        key = self.asset["id"]
        for mine, current, user_read, asset_read, view in product([False, True], repeat=5):
            def respond(request):
                self.assertEqual(request.headers["x-api-key"], "tv")
                self.assertNotIn("cookie", request.headers)
                if request.url.path.endswith("/me"):
                    return httpx.Response(200 if user_read else 403, json={"id": self.owner})
                if request.url.path.endswith("/playback"):
                    self.assertEqual(request.url.path, f"/api/assets/{key}/video/playback")
                    self.assertEqual(request.headers["range"], "bytes=0-0")
                    return httpx.Response(206 if view else 403)
                asset = dict(self.asset, ownerId=self.owner if mine else str(uuid4()),
                             checksum="abc" if current else "changed")
                return httpx.Response(200 if asset_read else 403, json={"assets": {"items": [asset], "nextCursor": None}})

            with patch.object(api, "client", lambda headers: gallery(respond, headers)), TestClient(api.app) as browser:
                path = f"{api.ROOT}/{key}/cues"
                headers = {"x-api-key": "tv"}
                result = browser.get(path, headers=headers)
                allowed = mine and current and user_read and asset_read and view
                self.assertEqual(result.status_code == 200, allowed)
                self.assertEqual("birthday" in result.text, allowed)
                title = browser.get(f"{api.ROOT}/{key}/title", headers=headers)
                self.assertEqual("birthday" in title.text, allowed)
                self.assertEqual(title.status_code == 200, allowed)
                self.assertEqual(browser.post(api.ROOT + "/titles", json={"ids": [key]}, headers=headers).status_code, 401)
                self.assertIn("no-store", result.headers["cache-control"])
                self.assertEqual(browser.get(path + "?apiKey=tv").status_code, 401)
                self.assertEqual(browser.get(api.ROOT + "/words", headers=headers).status_code, 401)
                browser.cookies.set("immich_access_token", "another")
                self.assertEqual(browser.get(path, headers=headers).status_code, 401)

    def test_only_web_browsing_forwards_video_filter(self):
        with TestClient(api.app) as browser, patch.object(api, "authenticated", return_value=[None]) as auth:
            browser.cookies.set("immich_access_token", "session")
            for marker in ("1", "0", None):
                headers = {"x-unrelated": "ignored"}
                if marker:
                    headers["x-poolnoodle-web"] = marker
                self.assertEqual(browser.get(api.ROOT + "/status", headers=headers).status_code, 200)
                expected = {"cookie": "immich_access_token=session"}
                if marker == "1":
                    expected["x-poolnoodle-web"] = marker
                auth.assert_called_with(expected)

    def test_session_required_no_key_or_shared_link_fallback(self):
        with TestClient(api.app) as browser:
            self.assertEqual(browser.get(api.ROOT + "/status?key=share", headers={"x-api-key": "worker"}).status_code, 401)
            self.assertEqual(browser.get(api.ROOT + "/words").status_code, 401)
            browser.cookies.set("immich_access_token", "expired")
            with patch.object(api, "client", lambda headers: gallery(lambda _: httpx.Response(401))):
                self.assertEqual(browser.get(api.ROOT + "/status").status_code, 401)

    def test_ffmpeg_portrait_silent_short_and_long(self):
        with tempfile.TemporaryDirectory() as temp:
            for length in [0.5, 12]:
                source = Path(temp) / "iphone.mov"
                output = Path(temp) / "preview.mp4"
                subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i",
                                f"testsrc2=size=180x320:duration={length}:rate=24", "-c:v", "libx264", source],
                               check=True)
                original = source.read_bytes()
                worker.preview(source, length, output)
                seconds, audio = worker.probe(output)
                self.assertAlmostEqual(seconds, min(6, length), delta=0.1)
                self.assertFalse(audio)
                self.assertEqual(source.read_bytes(), original)

    def test_iphone_style_hevc_mov_with_rotation_and_audio(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            raw = path / "camera.mov"
            source = path / "portrait.mov"
            output = path / "preview.mp4"
            subprocess.run([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:duration=2:rate=24",
                "-f", "lavfi", "-i", "sine=duration=2", "-c:a", "aac", "-c:v", "libx265",
                "-x265-params", "pools=none:log-level=error", "-tag:v", "hvc1", raw,
            ], check=True)
            # Recent FFmpeg uses a display matrix. Bookworm's FFmpeg accepts the legacy tag.
            help_text = subprocess.check_output(["ffmpeg", "-hide_banner", "-h", "full"], stderr=subprocess.STDOUT)
            modern = b"-display_rotation" in help_text
            rotation = ["-display_rotation:v:0", "90"] if modern else []
            metadata = [] if modern else ["-metadata:s:v:0", "rotate=90"]
            subprocess.run(["ffmpeg", "-v", "error", *rotation, "-i", raw, "-c", "copy",
                            *metadata, source], check=True)
            duration, audio = worker.probe(source)
            self.assertTrue(audio)
            worker.preview(source, duration, output)
            info = json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", "-show_entries", "stream=width,height,codec_name",
                "-of", "json", output,
            ]))
            self.assertEqual(info["streams"], [{"codec_name": "h264", "width": 216, "height": 384}])


if __name__ == "__main__":
    unittest.main()
