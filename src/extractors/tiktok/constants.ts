export const HEADERS = {
	"User-Agent":
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
};

export const POST_URL_PATTERN = /tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d+)/;
export const SHORT_URL_PATTERN =
	/(?:vm|vt)\.tiktok\.com|tiktok\.com\/t\/[\w-]+/;
export const POST_ID_PATTERN = /(?:video|photo)\/(\d+)/;
// Where a short link leads when it does not name the author.
export const MOBILE_URL_PATTERN = /m\.tiktok\.com\/v\/(\d+)/;
export const SSR_HEDGE_DELAY_MS = 250;
export const DOWNLOAD_CONNECTIONS = 6;
export const AUDIO_TIMEOUT_MS = 5_000;
