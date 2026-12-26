import json
import os
import sqlite3
import tempfile
import unittest
from argparse import Namespace
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

import api
import catalog
import keywords
import refine
import scenes
import worker
import titler
import vision
from test_home_videos import movie, gallery


class Workflow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        env = patch.dict(os.environ, VIDEO_INDEX=temp.name, VIDEO_LIBRARY_ROOT=temp.name)
        env.start()
        self.addCleanup(env.stop)
        self.owner = str(uuid4())
        self.db = sqlite3.connect(catalog.database(self.owner))
        self.addCleanup(self.db.close)
        catalog.initialize(self.db)
        self.asset = dict(movie(self.owner), localDateTime="2019-02-14T20:00:00", tags=[{"value": "propane"}],
                          exifInfo={"city": "New York", "description": "Playing with puppies and balloons"})
        self.path = self.root / self.asset["originalFileName"]
        self.path.write_bytes(b"fixture")
        self.options = Namespace(model="small.en", language=None, preview_only=False, captions_only=True,
                                 retry_empty=False)
        self.profile = json.dumps(["v2", "small.en", None])

    def first(self, result, audio=True):
        with (patch.object(worker, "source_for", return_value=self.path),
              patch.object(worker, "probe", return_value=(10, audio)),
              patch.object(worker, "transcribe", return_value=result) as run):
            worker.process(None, self.db, self.asset, self.profile, self.options)
            return run

    def test_queue_survives_restart_and_does_not_repeat_or_erase(self):
        self.first([])
        self.first([]).assert_not_called()
        self.assertEqual(self.db.execute("SELECT state,reason FROM caption_jobs").fetchall(), [("pending","empty")])
        self.db.execute("UPDATE videos SET preview=?", (b"still here",))
        self.db.commit()
        with (closing(sqlite3.connect(catalog.database(self.owner))) as db,
              patch.object(refine,"probe", return_value=(10,True)),
              patch.object(refine,"transcribe",return_value=[(400,2000,"Jump!")]) as later):
            self.assertTrue(refine.process_one(db,self.root))
            self.assertFalse(refine.process_one(db,self.root))
            self.assertEqual(later.call_args.args[3],"large-v3-turbo")
            self.assertTrue(later.call_args.kwargs["refine"])
        self.first([]).assert_not_called()
        self.assertEqual(self.db.execute("SELECT preview FROM videos").fetchone()[0], b"still here")
        self.assertEqual(catalog.matches(self.db, "jump", 100)[0][2],400)
        self.assertEqual(self.db.execute("SELECT * FROM word_totals").fetchall(), [("jump",1)])

    def test_low_confidence_keeps_first_track_when_retry_empty(self):
        transcript = worker.Transcript([(20,800,"little")])
        transcript.uncertain = True
        self.first(transcript)
        self.assertEqual(self.db.execute("SELECT reason FROM caption_jobs").fetchone()[0],"uncertain")
        with (patch.object(refine,"probe",return_value=(10,True)),
              patch.object(refine,"transcribe",return_value=[])):
            refine.process_one(self.db,self.root)
        self.assertTrue(catalog.matches(self.db,"little",100))
        self.assertEqual(self.db.execute("SELECT state FROM caption_jobs").fetchone()[0],"review")

    def test_silent_confident_and_changed_asset(self):
        self.first([],False).assert_not_called()
        self.asset["checksum"]="2"
        self.first([(0,300,"party")])
        self.assertEqual(self.db.execute("SELECT count(*) FROM caption_jobs").fetchone()[0],0)
        self.asset["checksum"]="3"
        self.first([])
        def swap(*args,**kw):
            self.asset["checksum"]="4"
            self.first([(0,300,"fresh")])
            return [(1000,1500,"stale")]
        with patch.object(refine,"probe",return_value=(10,True)), patch.object(refine,"transcribe",side_effect=swap):
            refine.process_one(self.db,self.root)
        self.assertTrue(catalog.matches(self.db,"fresh",100))
        self.assertFalse(catalog.matches(self.db,"stale",100))

    def test_refiner_filters_implausible_lines_and_retries_after_error(self):
        word=SimpleNamespace(start=0,end=1,probability=.9)
        s=SimpleNamespace(avg_logprob=-.35,no_speech_prob=.1,compression_ratio=1.2,words=[word])
        self.assertTrue(worker.credible_line(s,"Jump!"))
        for text in ("Thank you.", "Thanks for watching!", "You", "This video is brought to you by"):
            self.assertFalse(worker.credible_line(s,text))
        s.avg_logprob=-1.2
        self.assertFalse(worker.confident(s))
        self.first([])
        with patch.object(refine,"probe",side_effect=OSError):
            self.assertTrue(refine.process_one(self.db,self.root))
            self.assertFalse(refine.process_one(self.db,self.root))
        self.assertEqual(self.db.execute("SELECT attempts FROM caption_jobs").fetchone()[0],1)
        with self.assertRaises(ValueError):
            refine.resolve("../private",self.root)

    def test_screenshot_terms_filtered_before_cutoff_without_affecting_spoken_search(self):
        common = """ha no go you i'm put i in to but a gonna yeah it there that she's time oh it's are the what
        your do just she this of you're so going and huh was get me know one be for got can don't is like say
        here want with her on up hi look not some we about at doing have my over should all she’s WE’RE it’s i'd""".split()
        common.remove("time")
        keep = "little time okay good sorry bérité berite boo think chin changing".split()
        self.assertFalse([w for w in common if keywords.useful(w)])
        cues=[(i,i+1,w) for i,w in enumerate(common*2+keep)]
        catalog.save(self.db,self.asset,"demo",b"",worker.webvtt(cues),cues)
        with patch.object(catalog, "videos", return_value=[self.asset]):
            self.assertEqual(set(dict(catalog.word_cloud(self.db,None,self.owner))),set(keep))
        self.assertTrue(catalog.matches(self.db,"the",500))

    def test_keyword_evidence_and_variants(self):
        key=self.asset["id"]
        labels={(key,catalog.version(self.asset)):{"Concert","Swimming","New York"}}
        worker.index_keywords(self.db,[self.asset],labels)
        for q in ["concerts","swim","swimming","new york","puppy","balloon","graduation","Concert balloon"]:
            self.assertEqual(keywords.keyword_hits(self.db,q,False,False),[(key,catalog.version(self.asset))],q)
        for q in ["propane","propanes","ball","new propane","***",'" OR *'," "]:
            self.assertFalse(keywords.keyword_hits(self.db,q,False,False),q)
        self.assertFalse(keywords.keyword_hits(self.db,"new",True,False))
        self.assertTrue(keywords.keyword_hits(self.db,"New York",True,False))
        worker.index_keywords(self.db,[self.asset],None)
        self.assertTrue(keywords.keyword_hits(self.db,"concert",True,False))
        worker.index_keywords(self.db,[dict(self.asset,checksum="replace")],None)
        self.assertFalse(keywords.keyword_hits(self.db,"concert",True,False))
        worker.index_keywords(self.db,[],{})
        self.assertFalse(keywords.keyword_hits(self.db,"puppy",False,False))

    def test_unbounded_smart_server_cannot_tag_everything(self):
        def unbounded(request):
            return httpx.Response(200,json={"assets":{"items":[self.asset]}})
        with gallery(unbounded) as client, self.assertRaises(ValueError):
            list(scenes.visual_labels(client,self.owner,catalog.VIDEO,catalog.eligible))

    def test_full_scan_skips_live_photos_and_titles_before_whisper(self):
        # The server hides paired clips only on requests carrying the PoolNoodle marker.
        self.first([])
        live = self.asset
        video = dict(live, id=str(uuid4()), duration="0:00:02.000")
        self.asset = video
        self.options.captions_only = False
        self.options.limit = None
        key = video["id"]
        downloads = []

        def respond(request):
            if request.url.path.endswith("/me"):
                return httpx.Response(200, json={"id": self.owner})
            if request.url.path.endswith("/thumbnail"):
                downloads.append(request.url.path)
                return httpx.Response(200, content=b"image", headers={"content-type": "image/webp"})
            self.assertEqual(request.headers["x-poolnoodle-web"], "1")
            items = [] if request.url.path.endswith("/smart") else [video]
            return httpx.Response(200, json={"assets": {"items": items}})

        def media_pass(api_client, db, asset, profile, options):
            self.assertEqual(asset, video)
            self.assertIsNone(db.execute("SELECT 1 FROM caption_jobs").fetchone())
            self.assertIsNone(db.execute("SELECT 1 FROM videos").fetchone())
            self.assertTrue(titler.process_one(db))
            self.assertEqual(api.title_rows([key], (api_client, self.owner))[0]["title"], "Child running")
            self.assertIsNone(db.execute("SELECT 1 FROM title_inputs").fetchone())
            cues = [(0, 700, "Catch the ball!")]
            catalog.save(db, video, profile, b"clip", worker.webvtt(cues), cues)

        with (gallery(respond) as client, patch.object(scenes, "SCENES", {}),
              patch.object(worker, "process", side_effect=media_pass) as process,
              patch.object(vision, "frame", return_value=b"poster"),
              patch.object(vision, "caption", return_value="a child running") as infer):
            self.assertEqual(worker.scan(client, self.options), 0)
            self.assertTrue(titler.process_one(self.db))
            self.assertEqual(api.title_rows([key], (client, self.owner))[0]["title"], "Child running · “Catch the ball!”")
            self.assertEqual(worker.scan(client, self.options), 0)
            process.assert_called_once()
            infer.assert_called_once_with(b"poster", still=True)
            self.assertEqual(downloads, [f"/api/assets/{key}/thumbnail"])

    def test_missing_thumbnail_uses_scene_and_later_refined_cues(self):
        key = self.asset["id"]
        worker.index_keywords(self.db, [self.asset], {(key, catalog.version(self.asset)): {"Birthday"}})
        with gallery(lambda request: httpx.Response(404)) as client:
            worker.stage_titles(client, self.db, [self.asset])
        self.assertTrue(titler.process_one(self.db))
        self.assertEqual(self.db.execute("SELECT heading FROM movie_titles").fetchone()[0], "Birthday Party")
        self.first([])
        with (patch.object(refine, "probe", return_value=(10, True)),
              patch.object(refine, "transcribe", return_value=[(0, 2000, "Blow out the candles!")])):
            self.assertTrue(refine.process_one(self.db, self.root))
        self.assertTrue(titler.process_one(self.db))
        self.assertEqual(self.db.execute("SELECT heading FROM movie_titles").fetchone()[0],
                         "Birthday Party · “Blow out the candles!”")

    def test_replacement_cannot_inherit_old_thumbnail_or_caption(self):
        self.first([(0, 900, "First recording")])
        newer = dict(self.asset, checksum="changed")
        with gallery(lambda request: httpx.Response(200, content=b"new", headers={"content-type": "image/jpeg"})) as client:
            worker.stage_titles(client, self.db, [newer])
        with (patch.object(vision, "frame", return_value=b"poster"),
              patch.object(vision, "caption", return_value="a cat")):
            self.assertTrue(titler.process_one(self.db))
        self.assertEqual(self.db.execute("SELECT version,heading FROM movie_titles").fetchone(),
                         (catalog.version(newer), "Cat"))

    def test_partial_metadata_failure_keeps_existing_index(self):
        self.first([])
        def respond(request):
            if request.url.path.endswith("/me"):
                return httpx.Response(200, json={"id": self.owner})
            if "cursor" in json.loads(request.content):
                return httpx.Response(503)
            return httpx.Response(200, json={"assets": {"items": [], "nextCursor": "next"}})

        self.options.captions_only = False
        self.options.limit = None
        with gallery(respond) as client, self.assertRaises(httpx.HTTPStatusError):
            worker.scan(client, self.options)
        self.assertEqual(self.db.execute("SELECT video FROM caption_jobs").fetchone()[0], self.asset["id"])

    def test_full_keyword_scan_respects_prompts_and_pagination(self):
        second = dict(self.asset, id=str(uuid4()), originalFileName="second.mov")
        other = dict(self.asset, id=str(uuid4()), ownerId=str(uuid4()))
        requests = []

        def respond(request):
            if request.url.path.endswith("/me"):
                return httpx.Response(200, json={"id": self.owner})
            data = json.loads(request.content)
            requests.append(data)
            self.assertEqual(data["filter"], catalog.VIDEO)
            if request.url.path.endswith("/metadata"):
                self.assertTrue(data["withExif"])
                return httpx.Response(200, json={"assets": {"items": [self.asset, second, other]}})
            if data["query"] == "a landscape":
                self.assertLess(data["maxDistance"], 0.01)
                return httpx.Response(200, json={"assets": {"items": []}})
            self.assertEqual(data["query"], "a stage")
            self.assertEqual(data["maxDistance"], 0.90)
            if "cursor" not in data:
                return httpx.Response(200, json={"assets": {"items": [self.asset, other], "nextCursor": "next"}})
            self.assertEqual(data["cursor"], "next")
            return httpx.Response(200, json={"assets": {"items": [self.asset, second]}})

        self.options.keywords_only = True
        with patch.object(scenes, "SCENES", {"Concert": ("a stage", 0.90)}), gallery(respond) as client:
            self.assertEqual(worker.scan(client, self.options), 0)
        self.assertEqual(len(requests), 4)
        for query in ("concerts", "new york"):
            hits = keywords.keyword_hits(self.db, query, False, False)
            self.assertCountEqual([hit[0] for hit in hits], [self.asset["id"], second["id"]])
        self.assertEqual(self.db.execute("SELECT count(*) FROM videos").fetchone()[0], 0)

    def test_scene_search_fills_pages_after_stale_hits(self):
        assets = [dict(self.asset, id=str(uuid4())) for _ in range(catalog.PAGE + 5)]
        worker.index_keywords(self.db, assets, {})
        assets.sort(key=lambda a: a["id"])
        selection = api.SceneSearch(phrase="new york", favorites=True, day="2019-02-14")

        def respond(request):
            if request.url.path.endswith("/tags"):
                return httpx.Response(200, json=[])
            filters = json.loads(request.content)["filter"]
            self.assertEqual(filters["isFavorite"], {"eq": True})
            ids = {entry["id"]["eq"] for entry in filters["or"]}
            rows = [a for a in assets[2:] if a["id"] in ids]
            return httpx.Response(200, json={"assets": {"items": rows}})

        with gallery(respond) as client:
            first = api.scenes(selection, (client, self.owner))
            self.assertEqual(len(first["items"]), catalog.PAGE)
            selection.before = first["before"]
            second = api.scenes(selection, (client, self.owner))
            self.assertIsNone(second["before"])
            self.assertEqual([item["id"] for item in first["items"] + second["items"]],
                             [a["id"] for a in assets[2:]])

    def test_scene_scope_and_tag_counts(self):
        labels={(self.asset["id"],catalog.version(self.asset)):{"Concert","New York"}}
        worker.index_keywords(self.db,[self.asset],labels)
        for changes in [{},{"ownerId":str(uuid4())},{"visibility":"archive"},{"visibility":"hidden"},
                        {"visibility":"locked"},{"isOffline":True},{"isTrashed":True},{"isEdited":True},
                        {"type":"IMAGE"},{"checksum":"changed"},{"fileModifiedAt":"new"},{"missing":True}]:
            def respond(request):
                if request.url.path.endswith("/me"):
                    return httpx.Response(200,json={"id":self.owner})
                if request.url.path.endswith("/tags"):
                    return httpx.Response(200, json=[])
                rows=[] if "missing" in changes else [{**self.asset,**changes}]
                return httpx.Response(200,json={"assets":{"items":rows}})
            with (self.subTest(changes=changes),
                  patch.object(api,"client",lambda headers:gallery(respond,headers)),TestClient(api.app) as browser):
                browser.cookies.set("immich_access_token","valid")
                response=browser.get(api.ROOT+"/tags")
                self.assertEqual(response.status_code,200,response.text)
                tags=response.json()
                self.assertEqual([t["count"] for t in tags if t["label"]=="New York"],[1] if not changes else [])
                for phrase in ["Concert","propane"]:
                    data=browser.post(api.ROOT+"/scenes",json={"phrase":phrase}).json()
                    self.assertEqual(len(data["items"]),int(not changes and phrase=="Concert"))
                self.assertFalse(any(t["label"]=="propane" for t in tags))

    def test_manual_tags_are_live_scoped_and_distinct_from_the_cloud(self):
        tag = {"id": str(uuid4()), "value": "Outdoor/Snow"}
        current = [self.asset]
        automatic = dict(self.asset, id=str(uuid4()), localDateTime="2018-01-01T00:00:00")
        worker.index_keywords(self.db, [self.asset, automatic], {(automatic["id"], catalog.version(automatic)): {"Snow"}})
        search = api.SceneSearch(phrase="snow", favorites=True)

        def respond(request):
            if request.url.path.endswith("/tags"):
                return httpx.Response(200, json=[tag])
            filters = json.loads(request.content)["filter"]
            self.assertEqual(filters["isFavorite"], {"eq": True})
            if "tagIds" in filters:
                self.assertEqual(filters["tagIds"], {"any": [tag["id"]]})
                rows = current
            else:
                ids = {entry["id"]["eq"] for entry in filters["or"]}
                rows = [a for a in [self.asset, automatic] if a["id"] in ids]
            return httpx.Response(200, json={"assets": {"items": rows}})

        with gallery(respond) as client:
            def matches():
                return [row["id"] for row in api.scenes(search, (client, self.owner))["items"]]
            current.append(automatic)
            self.assertEqual(matches(), [self.asset["id"], automatic["id"]])
            search.tag = True
            self.assertEqual(matches(), [automatic["id"]])
            search.tag = False
            search.phrase = "SNOWS"
            self.assertEqual(matches(), [self.asset["id"], automatic["id"]])
            current.clear()
            self.assertEqual(matches(), [automatic["id"]])
            current.extend([dict(self.asset, ownerId=str(uuid4())), dict(self.asset, visibility="archive")])
            self.assertEqual(matches(), [automatic["id"]])
            search.phrase = "sno"
            self.assertEqual(matches(), [])

    def test_title_refresh_on_subtitles_and_tags_without_decoding_again(self):
        key = self.asset["id"]
        stamp = catalog.version(self.asset)

        def save(text):
            cues = [(0, 1000, text)]
            catalog.save(self.db, self.asset, "v", b"clip", worker.webvtt(cues), cues)

        def title():
            self.assertTrue(titler.process_one(self.db))
            self.assertFalse(titler.process_one(self.db))
            return self.db.execute("SELECT heading FROM movie_titles").fetchone()[0]

        with patch.object(vision, "caption", return_value="a child running") as infer, \
             patch.object(vision, "frame", return_value=b"jpeg"):
            save("Catch the ball!")
            self.assertEqual(title(), "Child running · “Catch the ball!”")
            save("Thank you so much for watching!")
            self.assertEqual(title(), "Child running")
            save("Rock & roll!")
            self.assertEqual(title(), "Child running · “Rock & roll!”")
            worker.index_keywords(self.db, [self.asset], {(key, stamp): {"Concert"}})
            self.assertEqual(title(), "Live Concert · “Rock & roll!”")
            worker.index_keywords(self.db, [self.asset], {(key, stamp): {"Swimming", "Pool"}})
            self.assertEqual(title(), "Swimming in the Pool · “Rock & roll!”")
            infer.assert_called_once()
        with self.db:
            catalog.remove(self.db, key)
        self.assertIsNone(self.db.execute("SELECT 1 FROM movie_titles").fetchone())
        self.assertFalse(titler.process_one(self.db))

    def test_newer_subtitles_win_during_visual_inference(self):
        def save(text):
            cues = [(0, 1000, text)]
            catalog.save(self.db, self.asset, "v", b"clip", worker.webvtt(cues), cues)

        save("Stale phrase")
        def revised(_):
            save("New phrase")
            return "a bird"

        with patch.object(vision, "frame", return_value=b"jpg"), patch.object(vision, "caption", side_effect=revised):
            self.assertTrue(titler.process_one(self.db))
        self.assertIsNone(self.db.execute("SELECT 1 FROM movie_titles").fetchone())
        with patch.object(vision, "frame", return_value=b"jpg"), patch.object(vision, "caption", return_value="a bird"):
            self.assertTrue(titler.process_one(self.db))
        self.assertIn("New phrase", self.db.execute("SELECT heading FROM movie_titles").fetchone()[0])

    def test_unauthorized_keywords(self):
        with TestClient(api.app) as browser:
            self.assertEqual(browser.get(api.ROOT+"/tags").status_code,401)
            self.assertEqual(browser.post(api.ROOT+"/scenes",json={"phrase":"test"}).status_code,401)
