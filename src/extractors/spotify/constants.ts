import { CHROME_UA } from "extractors/constants";

export const EMBED_URL = "https://open.spotify.com/embed/track/";
export const TRACK_HOSTS = ["open.spotify.com", "play.spotify.com"];
export const TRACK_PATH = /^\/(?:intl-[\w-]+\/)?track\/[A-Za-z0-9]{22}/;
// Links the Spotify app shares, which redirect to the page of what is shared.
export const SHARE_HOSTS = ["spotify.link", "spotify.app.link"];
export const SHARE_PATH = /^\/[\w-]+\/?$/;
export const TRACK_ID_PATTERN =
	/^https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[\w-]+\/)?track\/([A-Za-z0-9]{22})/i;

export const NEXT_DATA_PATTERN =
	/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/;
export const HEADERS: Record<string, string> = {
	"User-Agent": CHROME_UA,
	"Accept-Language": "en",
};
