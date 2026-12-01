import { CHROME_UA } from "extractors/constants";

export const MUSIC_ORIGIN = "https://music.youtube.com";
export const SEARCH_ENDPOINT =
	"https://music.youtube.com/youtubei/v1/search?prettyPrint=false";
export const NEXT_ENDPOINT =
	"https://music.youtube.com/youtubei/v1/next?prettyPrint=false";
export const MUSIC_CLIENT = {
	clientName: "WEB_REMIX",
	clientVersion: "1.20261128.03.00",
	hl: "en",
	gl: "US",
};
export const MUSIC_HEADERS: Record<string, string> = {
	"Content-Type": "application/json",
	"User-Agent": CHROME_UA,
	Origin: MUSIC_ORIGIN,
	Referer: `${MUSIC_ORIGIN}/`,
};

// The "Songs" filter of a search: tracks as their labels released them, not
// clips, covers or uploads of fans.
export const SONGS_FILTER = "EgWKAQIIAWoMEA4QChADEAQQCRAF";

export const REQUEST_TIMEOUT_MS = 6_000;
// A song usually plays and downloads in 2-4 s. One still coming after this
// is on a slow exit of the proxy, so another route starts beside it, and one
// more each time as long again passes; the first to finish wins.
export const AUDIO_HEDGE_MS = 5_000;
// How long a downloaded song may wait for its name and cover.
export const TAGS_GRACE_MS = 2_000;

// What Telegram takes for the cover of a song.
export const COVER_MAX_SIDE = 320;
export const COVER_MAX_BYTES = 200 * 1024;
// The large cover that goes into the file. A Google image is served at any
// size its address names, up to the original.
export const ARTWORK_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_SIZE = /=w\d+-h\d+/;
export const ARTWORK_SIZE = "=w1000-h1000";

// The channel YouTube makes for an artist's releases: "Artist - Topic".
export const TOPIC_SUFFIX = / - Topic$/;
export const EXPLICIT_BADGE = "MUSIC_EXPLICIT_BADGE";

// What YouTube Music plays: a song as released, a label's clip, or an upload
// of anyone else.
export const SONG_TYPE = "MUSIC_VIDEO_TYPE_ATV";
export const UPLOAD_TYPE = "MUSIC_VIDEO_TYPE_UGC";
// An upload is named "Artist - Title".
export const UPLOAD_TITLE = /^(.+?)\s+[-–—]\s+(.+)$/;
// "(Official Video)", "[Lyric Video]", "(Official Audio)" after a clip's title.
export const CLIP_LABEL =
	/\s*[([][^)\]]*\b(?:official|lyrics?|visuali[sz]er|video|audio)\b[^)\]]*[)\]]/gi;
// Between the artists, the album and the length in a song's line.
export const BYLINE_SEPARATOR = " • ";

// How far the length of one recording may differ between another service and
// YouTube Music: a few seconds of silence, not another version. A song whose
// artist or title cannot be compared, as a name written in another alphabet,
// must be closer still.
export const SAME_RECORDING_SECONDS = 10;
export const CLOSE_RECORDING_SECONDS = 3;
