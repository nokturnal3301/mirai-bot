import { CHROME_UA } from "extractors/constants";

export const TRACK_HOSTS = ["soundcloud.com"];
// A track's page, /artist/track, or a private track shared with its secret,
// /artist/track/s-secret. The site's own sections and an artist's lists are
// other pages.
export const TRACK_PATH =
	/^\/(?!(?:discover|stream|search|charts|you|upload|settings|messages|notifications|tags|pages|people|popular|jobs|terms-of-use)\/)[\w-]+\/(?!(?:sets|tracks|albums|likes|reposts|popular-tracks|followers|following|comments|spotlight|toptracks)\/?$)[\w-]+(?:\/s-\w+)?\/?$/;
// Links the SoundCloud app shares, which redirect to the page of what is shared.
export const SHARE_HOSTS = ["on.soundcloud.com"];
export const SHARE_PATH = /^\/\w+\/?$/;

export const HYDRATION_PATTERN =
	/window\.__sc_hydration = (\[.*?\]);<\/script>/s;
export const HEADERS: Record<string, string> = {
	"User-Agent": CHROME_UA,
	"Accept-Language": "en",
};

// What plays in full without a subscription: a single file or a plain HLS
// stream. Encrypted streams are for the apps of paying subscribers.
export const PLAIN_PROTOCOLS = ["progressive", "hls"];
export const PLAYABLE_TYPE = /^audio\/(?:mpeg|mp4)\b/;
// "aac_160k"; MP3 presets name no rate and are 128 kbit/s.
export const PRESET_RATE = /(\d+)k\b/;
export const DEFAULT_KBPS = 128;
export const SEGMENT_CONNECTIONS = 6;
// An encryption key other than none.
export const ENCRYPTED_STREAM = /#EXT-X-KEY:(?![^\n]*METHOD=NONE)/;

// Artwork is linked at 100 px as "-large"; "-t300x300" fits Telegram's
// cover, and "-t500x500" is the largest the site serves by name.
export const ARTWORK_SIZE = /-large(?=\.\w+(?:\?.*)?$)/;
export const COVER_SIZE = "-t300x300";
export const ARTWORK_LARGE = "-t500x500";
// Uploads named after the file: "Track.wav".
export const FILE_EXTENSION = /\.(?:wav|mp3|flac|aiff?|m4a|ogg)$/i;
