# Home videos in Gallery and on Android TV

The [setup guide](../tools/home-videos/README.md) describes the deployment. The goal is to watch a large existing library from a browser or a remote, keep the originals in place and reuse Gallery's metadata, access controls and albums.

## Reuse and scope

- [External libraries](https://docs.immich.app/features/libraries/) and the [Gallery format registry](../server/src/utils/mime-types.ts) handle import. Both the Gallery container and the batch worker mount the NAS read-only at the same path. The web player and the [Android TV fork](https://github.com/seanbrown-com/PoolNoodle-Android-TV/tree/codex/video-captions) use Gallery's playback endpoint, including any compatibility transcode.
- [Gallery's smart search](../server/src/services/smart-info.service.ts) samples up to eight frames and averages image embeddings. It returns a similarity ranking, so a small object or brief shot can be missed. Whole-video [faces](../docs/docs/features/video-faces.md) and [pets](../docs/docs/features/pet-detection.md) have separate switches. The video page uses Gallery's structured search with all selected personal IDs, Gallery's date boundaries and a link to the video map. All searches and album writes use the signed-in viewer's existing permissions.
- Play all and Shuffle all capture the loaded results at click time. Shuffle visits each distinct video once and keeps the first matching cue. Starting from an individual card retains the original paged playback behavior. Preset visual prompts and person or speech results can be reviewed and saved as normal albums. An album contains distinct loaded asset IDs. This gives TV clients a stable reference without duplicating files. There is no persistent rule, clip boundary or playlist order stored in the album.
- The Android TV fork starts at upstream main `def2530`. Its existing album and playback paths consume the standard API. The installer pins the [8.0.1 release](https://github.com/giejay/Immich-Android-TV/releases/tag/8.0.1) separately. The local TV fork can also request timed cues from the gateway. The pinned release retains its original player.

## Home videos navigation

The PoolNoodle web view at `/tv` opens Tonight with a playable feature, six shortcuts and the video grid. On compact screens, the menu button expands the icon rail. The phone Library opens this same route on the active server in a browser sheet. The browser uses its own login. An account switch in the phone app does not switch the web account. The URL never includes a native session token. Read-only mode hides the shortcut.

Recent uses the TV default of five months. Seasonal compares local recording dates to an inclusive 30-day window on either side of today's anniversary, including adjacent years at New Year. February 29 maps to February 28 in non-leap years. The video grid filters widened UTC searches against local recording dates. Search has one selector on web and TV. Anything combines smart search (0.93 distance limit) with exact keyword and tag matches when the gateway is available. Description and Text on Screen use the server’s description and OCR fields. Spoken Word uses the subtitle index. The TV retains the former speech layout ID only to decode saved layouts.

Both maps query the viewer-scoped video markers and recheck IDs against current video access before playback. The TV uses the configured MapLibre style without PoolNoodle credentials. Left and Right change the group. Up zooms out and Down zooms in. OK opens the selected videos. Back restores the map position. The web map opens in place and omits the main application filter panel. The shared map accepts a refresh callback so that archive, restore and delete events continue to fetch video markers only. Existing callers keep the default refresh. This adds three lines to Map.svelte beyond the existing fork changes against v4.0.0. Older clients keep their existing views. If a server lacks the filtered marker API, the new map reports that it cannot load locations and never falls back to the full photo library.

TV retains saved menu ordering and filters retired entries during layout migration. It uses the existing server endpoints and permissions. The keyword clouds, spoken words and batch titles use an email session on the indexing gateway. A legacy API key cannot authorize those reads. Old clients see the same API and stock servers without the gateway lack the indexed features. A server without the PoolNoodle web page cannot serve the phone shortcut.

## Browsing people and albums

The default grid opens without a date strip. Only the Timeline control opens it. People and Albums replace the grid. Choosing a portrait or album opens a named, filtered grid with a return button. Select people combines personal group UUIDs with the structured search filter’s `personIds.all`. A shared identity token would fail that endpoint’s UUID validation.

Album covers query one recent video per visible tile. After a short hover the standard random search samples up to twelve videos using the same album, timeline visibility and online filters as the detail grid. The next still fades in after it loads. Leaving cancels the pending request and timer. Reduced motion keeps the original cover. Clients and servers keep using the existing Immich API. No database or sync changes are needed.

## Web folders and Live Photos

The web sidebar loads the viewer's existing unique folder paths on demand and builds the directory tree locally. It skips empty mount prefixes through `/mnt/home-videos` and preserves intermediate directories. Structured search limits the grid to immediate children. A literal path check also distinguishes names that differ only in case or accents. The album dialog follows every cursor before enabling Save and optionally includes descendants. It creates an ordinary album through the existing mutation and opens the result. The album is a snapshot. No file moves, folder watchers or new access grants are involved.

PoolNoodle web and TV v1.0.4 or later send `X-PoolNoodle-Web: 1` for video browsing. The companion API forwards the opt-in for its visibility checks. The timeline and both structured and flat search apply the same filter before pagination, grouping, map selection and sampling. The map uses the flat builder directly. The filter excludes a video linked from a live still belonging to the same owner. A video-only import can lack the still, so a nonempty `asset_exif.livePhotoCID` also excludes videos lasting at most five seconds or with unknown duration. This keeps unmarked short recordings and longer unpaired recordings with group metadata.

Older TV releases and stock Immich clients omit the header and keep their existing results. Servers with only the structured filter may still show motion clips in flat album or search requests. Servers without PoolNoodle support ignore the header. No files, album memberships, permissions, schema or response fields change.

Against `refs/upstream/v4.0.0`, the import and hook increase `server/src/utils/database.ts` from 217 to 219 inserted lines with 39 deletions, and `server/src/repositories/view-repository.ts` from 89 to 91 inserted lines with 25 deletions. The remaining changes are in fork files.

## Events and dates

The day histogram uses video-only timeline buckets across all pages. Each bar represents a day with recordings. For an exact date, metadata search widens the UTC interval by the possible time zone offsets and checks each result's local date. Holidays adds recordings on July 4, the fourth Thursday in November, Gregorian Easter, Christmas Eve and Christmas Day, New Year's Eve and Day, Halloween, Valentine's Day, Memorial Day and Labor Day. It also uses strong holiday scene matches. Birthdays includes exact birthday subtitle matches. Multiple sources contribute only one card per asset. Empty date sets never expand to the whole collection. Recitals uses a separate school recital prompt and a 0.89 distance ceiling.

## Concert search

The Concerts preset sends the existing structured video filter and an optional `maxDistance` of 0.925 on each page. This corresponds to a minimum cosine similarity of 0.075 for the default SigLIP 2 prompt. In the test collection, the weakest confirmed concert scored 0.104 and the next match scored 0.051. This is a heuristic. Other models and libraries may score differently. The preset can return any number of results, including none. **Include weaker matches** removes the preset cutoff, and switching to a typed search, people, albums or another theme clears the preset. Play all and saved albums use the same results as the grid.

The server keeps the existing viewer scope and vector query. It applies the requested limit to the nearest-first results, including the extra row used to decide whether a next cursor exists. Only a bounded page needs to be read. A stricter configured distance wins when the preset requests a limit. The regular structured search and legacy API keep their existing behavior when the field is absent. There are no data migrations or changes to indexing. An older v4 server can ignore the new field and return the full ranking. Use the matched web and server build for filtered results. Older clients and stock Immich clients omit the field.

Compared with `refs/upstream/v4.0.0`, the search service diff grew from 362 insertions and 43 deletions to 369 and 44. The search repository diff grew from 225 insertions and 41 deletions to 227 and 43. The two calls delegate the threshold and page filtering to the Gallery smart search module.

## Optional local processing

### Collection clouds

The worker keeps a per-video word count and first matching cue in SQLite. Insert and delete triggers maintain indexed collection totals in the same transaction as the transcript. The first index initialization after upgrade builds these rows from existing cues. Case folding and apostrophe normalization merge spelling variants. Numeric sequences and punctuation alone are ignored. Ranking excludes common English words and contractions. The companion rechecks the current owner and file versions before exposing the top 75 words. If the collection has changed it excludes stale rows before ranking. Selecting a word uses the existing speech endpoint with an optional `word` switch for one result per video. Typed phrases still return individual cues.

Home videos prepares both cloud layouts at page entry. The companion counts distinct videos for each eligible metadata or AI scene label. A tag link uses the exact automatic label. Manual Gallery tags stay separate from the cloud. Typed scene search checks live Gallery tags with the same tokenizer as the scene index, combines matching assets by ID and revalidates access before displaying them. Changes to manual assignments take effect immediately. The Home videos editor defers tag creation until Save, reads back the assignment and stays open if the operation was skipped. Both clouds use links with fragment parameters to keep terms out of HTTP request URLs. An empty or missing index leaves ordinary timeline browsing available.

### Titles and posters

The low-priority Docker worker consumes an owner-specific SQLite queue. Triggers queue the affected recording when jobs save a preview or subtitle track, or insert, update or delete a scene label. A newer ticket supersedes any inference in progress. The worker reuses the visual result for an unchanged source version. On startup it also queues older versions of the title rules and indexed recordings without titles.

Strong scene labels identify activities such as swimming or a concert. Otherwise a locally cached, quantized ViT-GPT2 model describes a sampled preview frame. A short, informative subtitle can accompany the scene verbatim. A model can miss brief actions or misidentify objects. Titles, visual descriptions and fallback JPEGs live only in the private index. File paths, names and Gallery descriptions stay intact.

Web cards and the player request headings in batches. Native viewers and focused TV tiles use the per-recording endpoint. Clients display the title and a second line with the filename in parentheses before the local recording date. Existing labels remain available when a heading cannot be loaded. The web card tries the ordinary thumbnail, larger Gallery preview and indexed poster before showing an unavailable state.

An external scan can publish a video before Immich has determined its local recording day, Live Photo pairing or thumbnail. The web timeline refreshes its video-only buckets when opened, on focus and every minute while browsing. A selected day uses the distinct video count from the grid once all pages have loaded successfully. While pages remain, the bucket count stays in place. If all three image sources fail and both the duration and thumbnail hash are missing, the card shows a temporary preview message. If the indexer supplies a title before Immich supplies a thumbnail, the card retries the indexed poster. When a new hash arrives, the card starts again at the thumbnail with Immich's cache key. Automatic grid updates pause during playback and album selection.

The server buffers a poster frame in memory. The sink emits `finish` and propagates errors, but suppresses `close` because fluent-ffmpeg treats it as cancellation even when all the bytes have arrived. FFmpeg's exit status still determines success. File-based video encoding is unchanged. Relative to `refs/upstream/v4.0.0`, the change to `media.repository.ts` grows the existing diff from 12 insertions and 3 deletions to 14 insertions and 9 deletions. The hook replaces the inline frame collector with a call to the Gallery helper. This requires no schema or client protocol changes.

### Processing and storage

The one-shot Python worker pages through Gallery metadata using a dedicated owner key. It resolves the absolute path of an external asset inside the configured root. Other inputs use Gallery playback in a private temporary directory. The worker processes one video at a time. [FFmpeg](https://ffmpeg.org/ffmpeg-filters.html) extracts three two-second samples or the entire video if shorter. It produces silent H.264 MP4 at 12 fps with a 384 pixel long edge. [faster-whisper](https://github.com/SYSTRAN/faster-whisper) processes the first audio stream in ten-minute windows, using CPU int8 and voice activity detection. Window boundaries can split a word. Accuracy depends on speech clarity and the model.

Each owner has a local SQLite database containing previews, WebVTT tracks and a [full-text index](https://sqlite.org/fts5.html) with cue times. The worker commits the WebVTT and speech index together before encoding a separate preview. Both paths preserve the other current derivative. The cache key includes the checksum, file modification time, model and language. Preview-only runs preserve current transcripts. Completed enumerations remove stale rows. The live Gallery lookup protects reads during a partial or interrupted scan. Keep this rebuildable volume separate from the media and Gallery database.

Caddy serves the optional FastAPI application under `/api/home-videos/` on the Gallery origin. The service mounts the index read-only, has no scanner key and forwards the Gallery session cookie to the configured internal Gallery base URL. The per-video cues and title endpoints also accept a TV API key in the request header. Responses are private and uncached. This companion needs no new Nest endpoints, migrations, upstream table changes or sync entities. Removing the overlay and the web feature leaves saved albums intact. Retire the dedicated worker key and protect or dispose of the private derived data separately.

## Access truth table

`GET status` requires a valid Gallery session and the corresponding owner's index. For an individual asset, the service revalidates a viewer-scoped metadata search by ID on each request. For `POST speech` it revalidates one page of candidate IDs before returning any transcript text. The Spoken match column below applies to ordinary speech search, word links and a video's contribution to `GET words`. Search pagination can return an empty page with a continuation cursor while stale entries await cleanup.

| Viewer and state | Preview or poster | Captions or title | Spoken match |
| --- | --- | --- | --- |
| Owner, current eligible video, requested data present | 200 | 200 | Return cue and timestamp |
| Owner, archived, hidden, locked, offline, trashed, edited, image, replaced checksum, changed modification time or missing from Gallery | 404 | 404 | Omit |
| Space owner, editor or viewer who does not own the asset, in every state | 404 | 404 | Omit |
| Non-member or server admin who does not own the asset, in every state | 404 | 404 | Omit |
| Missing or invalid session, including requests with only a share link or API key | 401 | 401 | 401 |

`POST /api/home-videos/titles` returns only the rows that pass the individual title checks. It requires a browser session. The authenticated player route `GET /api/home-videos/{id}/cues` returns the WebVTT cues as plain text and millisecond start and end times. Browser and mobile sessions follow the same rules as the captions column. The TV key paths for cues and titles require ownership, a current eligible asset, user.read, asset.read and asset.view. The last permission is verified with a one-byte playback request. Mixed key and cookie credentials are rejected. No other endpoint accepts keys. The poster and batch title routes reject key-only requests.

A video without speech can still have a preview. A missing derivative or missing owner index returns 404. Trims are excluded because a pending render can still expose material outside the trim. The browser never displays speech results to shared-link visitors. Granting an album recipient access to a video uses Gallery's ordinary sharing rules. It does not grant access to the owner's search index.

[Service tests](../tools/home-videos/test_home_videos.py) use real SQLite, FastAPI and FFmpeg with a simulated Gallery transport. They seed a stale copy even in non-owners' indexes. Six actors across eleven states exercise the individual and batch reads. Temporarily bypassing the ownership condition in memory caused failures for all five non-owner actors. Browser tests cover discovery of the service, missing derivatives, cleanup, focus, structured search, saved albums and spoken results. Physical TV and full NAS testing require a running installation.

## Compatibility and upstream footprint

| Pairing | Behavior |
| --- | --- |
| New web, matching Gallery and index | All controls with data available. The page probes the versioned status route once on mount. |
| New web, matching Gallery without index | Browsing, visual search and albums work. Speech controls stay hidden. Ordinary thumbnails keep their playback fallback. |
| New web, older server | The optional service fails closed. Core search requires the structured API and cursor support of this checkout's Immich v4 base. Use the web build served by its matching server. |
| Updated phone or TV app, older server or missing track | Ordinary playback and original labels. The CC control stays hidden without a track. |
| Old Gallery clients, upstream Android TV or stock Immich clients, new server | Only ordinary albums and assets are visible through the existing API. |
| Stock Immich server on the Gallery database | No companion schema or new stored data type to decode. The stock web build lacks the new route. |

Relative to `refs/upstream/v4.0.0`, the four existing web files for routing, Explore, thumbnails and the native viewer grew from 119 insertions and 23 deletions to 127 insertions and 24 deletions. New web logic is in the Gallery namespace. The title display adds a file label hook in DetailPanel and a Flutter viewer hook. The existing web routes, Explore link and two media hooks continue to handle navigation and playback. The scripts run separately under `tools/home-videos`.
