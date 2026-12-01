# Mirai Bot

Self-hosted Telegram bot for downloading public videos, photos, carousels, and
audio from Instagram, TikTok, YouTube Shorts, Threads, Twitter/X, and Reddit,
and songs shared from Spotify, YouTube Music, and SoundCloud.
Send a supported link to the bot and it returns the media directly in Telegram.

![Mirai Bot](assets/mirai-bot.png)

## Supported platforms

| Platform      | Accepted links                                                                               | Output                                                                     |
| ------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Instagram     | Reels and posts (`/reel`, `/reels`, `/p`, `/tv`)                                             | Videos, photos, mixed carousels                                            |
| TikTok        | Video and photo posts, plus `vm.tiktok.com`, `vt.tiktok.com` and `tiktok.com/t/` short links | Videos, photo slideshows, slideshow audio                                  |
| YouTube       | `youtube.com/shorts/...`                                                                     | Combined video or FFmpeg-muxed adaptive video and audio                    |
| Threads       | Post links from `threads.com` and `threads.net`                                              | Videos, photos, carousels, text-only posts                                 |
| Twitter / X   | Tweet status links from `twitter.com` and `x.com`                                            | Videos, photos, animated GIFs, multi-photo posts, text-only tweets         |
| Reddit        | Post, share, `redd.it`, `i.redd.it`, and `v.redd.it` links                                   | Images, galleries, native videos with audio, text and external-link posts  |
| YouTube Music | Song links, `music.youtube.com/watch?v=...`                                                  | The song as an M4A (AAC) audio file with its title, artist and cover       |
| Spotify       | Track links from `open.spotify.com`, plus `spotify.link` share links                         | The same song from YouTube Music, under Spotify's title, artists and cover |
| SoundCloud    | Track links, private `/s-...` links, and `on.soundcloud.com` share links                     | The track as MP3 or M4A with its title, uploader and artwork               |

Only public content is supported. The bot caps each downloaded media file at
50 MB; Telegram also applies its own per-method limits. Carousel extraction
considers up to 20 items and retains up to 50 MB of downloaded photo/video data,
skipping unavailable or over-budget items; the card then says how many of the
post's items it shows. Carousels are sent as native rich message collages, with
up to 50 attachments per message.

## Highlights

- Native Telegram rich cards: media first, platform logo and name, author,
  and a collapsed description (including hashtags).
- No third-party downloader service, `yt-dlp`, or headless browser. Extraction
  talks directly to platform pages, internal endpoints, and media CDNs.
- Native YouTube BotGuard flow for minting content-bound PO tokens, with an
  ordered InnerTube client cascade and session rollover.
- Native TikTok WAF proof-of-work solver for posts that do not expose usable
  media in the first SSR response.
- Crawler-facing SSR extraction for anonymous Instagram and Threads posts.
- Songs from Spotify, YouTube Music, and SoundCloud as audio files with their
  covers and names. Spotify's audio is locked, so its tracks are matched to
  YouTube Music releases by artist, title, and length; no stream protection
  is broken anywhere.
- DASH parsing plus parallel ranged downloads and FFmpeg muxing when video and
  audio are published as separate streams.
- Sequential and hedged extraction strategies: delayed alternatives can race
  slow requests, with adaptive delays and circuit breakers on selected routes.
- Retrying HTTP client, optional proxy reruns, bounded response bodies, and
  download deadlines that cover both metadata probes and media transfer.
- Single-flight coalescing for concurrent requests to the same post and reuse
  of the first successful video upload's Telegram `file_id` across chats.
- Optional 30-day Redis cache of Telegram `file_id` values for instant repeat
  delivery of individual videos, photos, and audio, with the same card as the
  first send.
- A cap on how many requests hold freshly downloaded media at once, so a burst
  of links queues instead of exhausting memory. Cached replies skip the queue.
- Custom `Flow` result type for a typed, railway-oriented bot pipeline, plus a
  discriminated `Media` union with exhaustive dispatch.
- Runtime response validation with Zod and focused Bun unit/integration tests.
- Four runtime dependencies: GramIO, Zod, JSDOM, and Consola.

## Requirements

- [Bun](https://bun.sh) 1.3.2 or newer
- [FFmpeg](https://ffmpeg.org) for split video/audio streams, SoundCloud
  streams, and song covers
- A Telegram bot token
- Redis and an HTTP(S) proxy are optional

The Docker image installs FFmpeg automatically.

## Message appearance

Videos, photos, carousels and text posts use Telegram's
[Rich Messages](https://core.telegram.org/bots/api/rich-messages.md):

```text
Reddit title [flair]
[ Video / photo / collage ]
↩ Replying to @handle
❝ Caption, expandable after a few lines ❞
❝ Quoted post — @author ❞
[logo] Name ✓ @author · 720p
[views] 579K · [likes] 77K · [comments] 930 · Nov 12
[music] Song — Artist
```

The caption is an expandable `<blockquote>`; very long ones continue in more
quotes rather than being truncated. The `<footer>` shows what the platform
returns: name, verified mark and handle (`u/` on Reddit, the channel name on
YouTube), quality for a single video, views, likes or Reddit score, comments,
the post date as `<tg-time>` in the reader's locale, and the track. The handle
links to the original post. Automatic entity detection is off, so mentions and
hashtags link to the source platform instead of Telegram users or searches.
Carousels use `<tg-collage>` grids of up to ten items each, which mobile apps
can draw. NSFW and spoiler posts are sent under `tg-spoiler`. Audio tracks use
the standard audio player. A song shows its cover on the message, and a large
cover with its title and artist is written into the file itself, for the
player's full screen and for whoever saves the file.

Errors reply to the link with a small card: an icon and a title, the reason
in a quote, and "Open in Instagram" (or another platform) when the post itself
is the problem. Age-restricted Instagram, TikTok and YouTube posts get their
own card, because those platforms show them only to signed-in users. So does
a Spotify song that YouTube Music does not have. A reply
that Telegram refuses to accept gets the generic card instead of silence.

Logos, stat and error icons come from the bot's own adaptive custom emoji set,
[Mirai Icons](https://t.me/addemoji/mirai_icons_by_mirai_downloader_bot), which
clients repaint in the text color. Telegram takes each fallback emoji from the
set. IDs live in `src/bot/constants.ts`; no pack installation or runtime lookup
is needed. Telegram requires a Premium bot owner for custom emoji in
private/group chats, or an additional username purchased on Fragment.

Rich messages need a recent version of the Telegram app; older versions may not
show these cards. The cards can be forwarded like ordinary messages.

`src/bot/rich-message.ts` builds the card's HTML and sends it with GramIO's
`sendRichMessage`, which also uploads the attached media.

## Quick start

Install dependencies:

```bash
bun install
```

Create `.env` in the project root:

```dotenv
TELEGRAM_BOT_TOKEN=your_token_here

# Optional: used by YouTube/Reddit requests and for retryable extraction
# failures on other platforms.
PROXY_URL=http://user:pass@host:port

# Optional: caches Telegram file_id values for 30 days.
REDIS_URL=redis://localhost:6379
```

Start Redis locally when caching is needed:

```bash
docker compose up -d redis
```

Run the bot in development:

```bash
bun run dev
```

For a normal process without hot reload:

```bash
bun run start
```

## Docker

The production Compose profile runs the published image together with Redis:

```bash
TELEGRAM_BOT_TOKEN=your_token \
  docker compose --profile prod up -d
```

Set `IMAGE` to use another image tag and `PROXY_URL` when a proxy is available:

```bash
IMAGE=ghcr.io/nokturnal3301/mirai-bot:latest \
TELEGRAM_BOT_TOKEN=your_token \
PROXY_URL=http://user:pass@host:port \
  docker compose --profile prod up -d
```

Container logs are lost on every redeploy, so the bot also keeps the last
1,000 failed links in Redis with their platform and reason, newest first:

```bash
docker compose exec redis redis-cli LRANGE mirai:failures 0 49
```

The log also shows where the bot is used. Each incoming message is logged with
its group's title and id (private chats stay anonymous), and the bot logs when
it is added to a group, removed from one, or given other rights there:

```text
[message] update=812 message=57 chat=supergroup "Memes" @memes (-1001234567890) text=41chars
[chat] added to group "Family" (-4123456789)
```

Requests run side by side and their log lines interleave, so every line written
while handling a message starts with that request's number:

```bash
docker compose --profile prod logs bot | grep '#42 '
```

## Quality checks

```bash
bun run lint
bun run typecheck
TELEGRAM_BOT_TOKEN=test REDIS_URL='' PROXY_URL='' bun test

# Include a coverage report:
TELEGRAM_BOT_TOKEN=test REDIS_URL='' PROXY_URL='' bun test --coverage
```

Tests use local HTTP servers and mocked platform responses, Telegram calls,
and FFmpeg processes. Rich-card tests cover collapsed content, escaping,
multipart attachments, API error handling and concurrent `file_id` reuse.
They do not need real credentials, Redis, a proxy, or FFmpeg installed.
Integration tests cover URL routing and the YouTube
metadata → download → mux fallback path. Live platform availability depends on
upstream behavior and the source IP.

The GitHub Actions pipeline runs lint, typecheck, and tests on pull requests.
Pushes to `master` additionally build the image, publish it to GHCR, and deploy
the commit-tagged image to the configured VPS.

## Request pipeline

1. Collect the HTTP(S) links of an incoming Telegram message: its text or its
   media caption, including links hidden behind text.
2. Take the first link an extractor accepts. When it is a song, take every
   song of the message, each once and up to five, and send them one after
   another; each link counts against the per-user rate limit, and one that
   fails gets its own error card.
3. Return a cached Telegram `file_id` when Redis has a matching entry. If
   Telegram no longer has that file, drop the entry and download the post again.
4. Otherwise wait for a download slot, then run the platform's sequential or
   hedged strategy plan and materialize the selected media. Concurrent requests
   for the same normalized URL share this work. YouTube includes downloading in
   each strategy, so a failed combined download can fall back to adaptive
   streams.
5. For a retryable extraction failure, make up to two additional attempts with
   fresh sticky proxy sessions when `PROXY_URL` is configured. YouTube also has
   its own route retries; some CDN downloads explicitly try a direct connection
   before the proxy.
6. Enforce download size limits and deadlines. Terminal errors stop the
   extraction strategy runner and whole-extractor proxy retries.
7. Send a rich card with embedded media and collapsed description, or a standard
   audio message. Read returned rich media blocks to cache their `file_id`. A
   card is sent once more when the connection breaks during the upload or
   Telegram fails to process a picture; any other send that Telegram rejects is
   answered with an error card.

The rate limiter currently allows five supported-link requests per user per
minute. Unsupported links and messages without URLs are ignored.

### Resource limits

- Text, JSON, and text-with-headers responses default to a 5 MB body limit.
  Buffered binary responses default to 50 MB. An explicit `maxBytes` overrides
  these limits; streaming reads stop as soon as they exceed the limit.
- Ordinary HTTP attempts have a 30-second timeout unless overridden. Raw
  responses hand body reading to the caller, which owns its limits and deadline.
- Ranged downloads have an overall deadline from the start of the operation,
  including probes and body reads when a server ignores `Range`. By default it
  is capped at 90 seconds and adjusted to the known size and target minimum
  speed; an explicit download timeout overrides that budget.
- FFmpeg jobs are limited to two concurrent operations, with a 120-second
  deadline covering queueing, input downloads, and muxing. Copying a song with
  its cover takes the same slots.
- At most four requests hold freshly downloaded media at once
  (`downloads.maxConcurrent`); the rest wait their turn. A request keeps its
  slot until the reply is sent, because the file stays in memory until then.
- A file downloaded in parallel ranges is written straight into one buffer, so
  it is held in memory once.

Limits are configured in `src/config/app.ts` and the relevant download helpers.

## Extraction details

### Instagram

Instagram races four metadata strategies with staggered starts:

- `embed` reads the captioned embed page immediately.
- `ssr` reads crawler-facing HTML after an adaptive delay and searches embedded
  `data-sjs` JSON for the post.
- `mobile` queries the mobile media-info endpoint after 1.5 seconds.
- `graphql` obtains page tokens and queries the logged-out GraphQL endpoint
  after 2.5 seconds.

Definite failures can start alternatives earlier. The first successful media
plan wins and cancels the remaining metadata requests. SSR, mobile, and GraphQL
have circuit breakers for repeated upstream failures.

The normalized result supports videos, photos, and mixed carousels. DASH video
selection prefers H.264 within the 720p cap, then muxes it with audio. Combined
video URLs provide a fallback. Video downloads try the direct CDN route first
and retain the proxy route as a fallback.

### YouTube Shorts

The bot accepts Shorts URLs and calls the InnerTube player endpoint. The
`combined` strategy first tries a stream that already contains video and audio.
The `adaptive` strategy runs if no combined format is usable or its download
fails with a non-terminal error. It selects separate streams, preferring H.264
video up to 1080p and original audio, and muxes them with FFmpeg. A terminal size
failure stops the attempt.

Player requests try `visionos`, then `web_embedded`, and finally `ios` when a
PO token is available. The iOS client uses a native BotGuard implementation:

1. Fetch and decode the BotGuard challenge.
2. Evaluate the challenge program in JSDOM and produce a snapshot.
3. Exchange the snapshot for an integrity token.
4. Mint a content-bound PO token for the video ID.
5. Attach the token to the InnerTube player request.

Both strategies share the first player response within a route attempt. Up to
three route attempts are made, each with a fresh sticky proxy session when a
proxy is configured, and downloads stay inside that session. The first two
sessions exit in Sweden, near the server: there YouTube answers in half a
second and a Short usually downloads in 1-2 seconds, while exits picked
anywhere in the world often crawl. The last may exit anywhere, in case
YouTube starts turning Swedish addresses away. Songs take the same routes.
The next attempt starts as soon as one fails for a retryable reason, or beside
it when it is still running after 4 seconds (a slow exit of the proxy): the
first to finish is sent, and the others are stopped.

Some refusals are final, and another address would not change them. A client
that names the reason (an age restriction, a removal, a private video) is
believed on its own. The vague "video unavailable" counts only when every
client of the cascade says it, because a client also says it about videos it
merely refuses to play. A final refusal skips the remaining route attempts and
proxy reruns, and an age restriction gets its own error card. Any other answer
is treated as a block and retried.

The token minter, visitor session, and player responses are cached in memory;
player responses are keyed by route. No YouTube account or cookies are required,
but availability still depends on the source IP, video restrictions, and
upstream client behavior.

### YouTube Music, Spotify and SoundCloud

A YouTube Music link is a YouTube video, so the `audio` strategy asks the same
player cascade, on the same sticky route, and downloads the AAC stream:
Telegram plays it as music, while Opus would arrive as a plain file. While it
downloads, the `next` endpoint of YouTube Music names the song as the app
does. A label's clip loses "(Official Video)", and a fan's upload, named
"Artist - Title", is split into the two. The cover on the message is the
largest thumbnail of up to 320 px, the size Telegram takes there. A large
cover, up to 1000 px, goes into the file together with the title and artist:
FFmpeg copies the audio without re-encoding it. Covers are fetched directly,
not through the proxy. A song waits at most two seconds for its name and
covers; without them it goes under the player's title and channel, and a file
FFmpeg cannot take is sent as it came. A song usually comes in 2-4 seconds;
one still coming after 5 gets a second route through another proxy exit, and
after 10 a third, and the first to finish is sent.

Spotify's own audio is locked, so a Spotify link is only read for its track.
The `embed` strategy follows a `spotify.link` share link to the track, then
reads the name, artists, length and cover from Spotify's embedded player
page, which needs no account. The track is looked for among YouTube Music
songs, the releases of labels rather than uploads, and the first result is
taken that has

- the same artist and title within 10 seconds of the Spotify length, or
- the same artist or the same title within 3 seconds, for names YouTube Music
  writes in another alphabet ("Sveta" on Spotify, "Света" there).

An explicit track prefers the explicit release. The song is then downloaded
as above and sent under Spotify's names and covers (300 px on the message,
640 px in the file). When nothing fits, the bot
answers "Song not found" rather than send another song. Albums, playlists,
artists and podcasts are passed over like any unsupported link.

SoundCloud streams a track to anyone. The `page` strategy reads the track
page, reached from a share link too, for the track and for the public key
its own player asks the API with; the key changes from time to time, so it
is read again with every page. The `stream` strategy takes the best stream a
free listener gets that fits 50 MB: AAC at 160 kbit/s, then MP3 at 128, then
AAC at 96, so a long mix may go at a lower rate. An MP3 file is downloaded
as it is. An HLS stream is downloaded piece by piece; MP3 pieces joined are
an MP3 file, and AAC pieces are copied by FFmpeg into a plain M4A with its
index in front. Encrypted streams, made for the apps of paying subscribers,
are not used. A Go+ track plays only a 30-second preview without the
subscription, so it is looked for on YouTube Music like a Spotify track.

The name is the uploader's, or the artist a label gives. "Artist - Title" is
split only when the uploader is named before the dash, since anyone else's
"A - B" may as well be "Title - Artist". The artwork is taken at 300 px for
the message and 500 px for the file.

### TikTok

TikTok starts `web` immediately and hedges with `ssr` after an adaptive delay
of 100–600 ms, or earlier when `web` fails:

- `web` resolves direct and short links, parses hydration JSON, and downloads
  media with cookies returned by the page response. A short link that leads to
  `m.tiktok.com/v/<id>` is read by that id.
- `ssr` reconstructs the post URL and, when needed, solves TikTok's SHA-256
  proof-of-work challenge before parsing the hydration payload.

Video posts return a video with author and description. Photo posts return a
carousel and, when available, the original track as a separate Telegram audio
message. Video selection prefers H.264 renditions within a 720p / 16 MB latency
budget when available; the other renditions carry no sound. Video bytes are
downloaded directly first, with a proxy fallback, even when metadata was fetched
through a proxy. A video that only its author can see fails at once, without
proxy reruns.

### Threads

Threads uses crawler-facing SSR because anonymous browser pages do not reliably
contain the post payload. The extractor walks embedded JSON for the requested
post code and handles videos, photos, mixed carousels, quoted attachments, and
text-only posts.

### Twitter / X

Twitter uses the public syndication payload consumed by the official embed
widget. The endpoint token is derived deterministically from the tweet ID.
Photos are downloaded directly; video variants are sorted by bitrate and probed
so the highest variant that fits Telegram's 50 MB limit can be selected.

### Reddit

Reddit tries `image`, `vredd`, and then `page`, skipping inapplicable strategies:

- `image` downloads bare `i.redd.it` image links directly.
- `vredd` handles bare `v.redd.it` URLs by parsing the DASH manifest and muxing
  its best video representation with audio when available.
- `page` resolves post/share/short links and reads the post from its web page,
  as a visitor who is not logged in gets it: the `<shreddit-post>` tag and what
  it holds. It dispatches galleries, native images, native videos, GIFs, or a
  text fallback. A video is taken as the best whole MP4 the player offers that
  fits Telegram's 50 MB limit; without one, from its DASH manifest. Reddit
  answers the `.json` form of a post with a block page.

The Reddit path solves the current lightweight page challenge to obtain cookies,
caches them in memory for 30 minutes, and solves it again when a page comes back
refused or as the challenge. The pages are requested through the proxy, the
media files directly.

## Project structure

```text
src/
|-- bot/           # GramIO handlers, Flow transforms, Telegram media dispatch
|-- config/        # Zod environment schema and application limits
|-- extractors/    # Platform strategies, typed media plans, materialization
`-- lib/           # Flow, strategy execution, HTTP/downloads, FFmpeg, cache

tests/
|-- unit/          # Pipeline, library, registry, and extractor tests
`-- integration/   # URL routing and YouTube download/mux fallback
```

## License

[MIT](LICENSE)
