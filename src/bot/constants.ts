import type { Platform } from "extractors/types";

export const MESSAGES = {
	WELCOME: `Hey there! I'm Mirai, the media downloader. Send me a link from Instagram, TikTok, YouTube, Threads, Twitter/X, Reddit, Spotify, YouTube Music, or SoundCloud — I'll grab the content for you!`,
	HELP: [
		"Need a hand? No problem!",
		"Just paste a link from:",
		"• Instagram (reels, posts, carousels)",
		"• TikTok (videos, photo slideshows)",
		"• YouTube (shorts)",
		"• Threads (posts, photos, carousels)",
		"• Twitter / X (tweets, photos, videos)",
		"• Reddit (images, galleries, native videos)",
		"• Spotify, YouTube Music, SoundCloud (songs)",
		"I'll do my best to get that for you!",
	].join("\n"),
} as const;

// Our adaptive set https://t.me/addemoji/mirai_icons_by_mirai_downloader_bot:
// clients repaint the icons in the text color and Telegram takes the fallback
// emoji from the set. IDs verified with getStickerSet.
export const SOURCE_ICONS: Record<Platform, string> = {
	instagram: "5190500683392004927",
	tiktok: "5190625937523257703",
	youtube: "5188349630626179937",
	threads: "5190600760424967019",
	twitter: "5188185764738934610",
	reddit: "5188435555741904823",
	"youtube-music": "5188349630626179937",
	// The set has no Spotify or SoundCloud logo, so its music note stands in.
	spotify: "5188676559241786036",
	soundcloud: "5188676559241786036",
};

// Links answered with a song, so the chat is told a track is coming.
export const AUDIO_PLATFORMS: ReadonlySet<Platform> = new Set([
	"youtube-music",
	"spotify",
	"soundcloud",
]);

export const CARD_ICONS = {
	views: "5188343871075037812",
	likes: "5188357597790513999",
	comments: "5190723862777604934",
	music: "5188676559241786036",
	score: "5188460908933853761",
	reply: "5190681634659151988",
} as const;

export const PLATFORM_NAMES: Record<Platform, string> = {
	instagram: "Instagram",
	tiktok: "TikTok",
	youtube: "YouTube",
	threads: "Threads",
	twitter: "X",
	reddit: "Reddit",
	"youtube-music": "YouTube Music",
	spotify: "Spotify",
	soundcloud: "SoundCloud",
};

// Reddit has no hashtags.
export const HASHTAG_URLS: Partial<Record<Platform, (tag: string) => string>> =
	{
		instagram: (tag) => `https://www.instagram.com/explore/tags/${tag}/`,
		tiktok: (tag) => `https://www.tiktok.com/tag/${tag}`,
		youtube: (tag) => `https://www.youtube.com/hashtag/${tag}`,
		threads: (tag) =>
			`https://www.threads.com/search?q=%23${tag}&serp_type=tags`,
		twitter: (tag) => `https://x.com/hashtag/${tag}`,
	};

export const PROFILE_URLS: Record<Platform, (handle: string) => string> = {
	instagram: (handle) => `https://www.instagram.com/${handle}/`,
	tiktok: (handle) => `https://www.tiktok.com/@${handle}`,
	youtube: (handle) => `https://www.youtube.com/@${handle}`,
	threads: (handle) => `https://www.threads.com/@${handle}`,
	twitter: (handle) => `https://x.com/${handle}`,
	reddit: (handle) => `https://www.reddit.com/user/${handle}/`,
	"youtube-music": (handle) => `https://www.youtube.com/@${handle}`,
	spotify: (handle) => `https://open.spotify.com/user/${handle}`,
	soundcloud: (handle) => `https://soundcloud.com/${handle}`,
};

export const AUDIO_EXT: Record<string, string> = {
	"audio/mpeg": "mp3",
	"audio/mp3": "mp3",
	"audio/mp4": "m4a",
	"audio/aac": "aac",
	"audio/ogg": "ogg",
	"audio/opus": "opus",
	"audio/wav": "wav",
	"audio/webm": "webm",
};

// `link` points back to the post when the post itself is the problem.
export const ERRORS = {
	AGE_RESTRICTED: {
		icon: "5188172669383650843",
		title: "Age-restricted post",
		text: "Only signed-in users can see it, so I can't download it.",
		link: true,
	},
	EXTRACTION_FAILED: {
		icon: "5190453541830964074",
		title: "Post unavailable",
		text: "It may be private, deleted or blocked in our region.",
		link: true,
	},
	TRACK_NOT_FOUND: {
		icon: "5190453541830964074",
		title: "Song not found",
		text: "I can't download it from there, so I look for it on YouTube Music, and this one isn't there.",
		link: true,
	},
	FILE_TOO_LARGE: {
		icon: "5188375834221652377",
		title: "Too big for Telegram",
		text: "Bots can send files up to 50 MB, and this one is bigger.",
		link: true,
	},
	RATE_LIMITED: {
		icon: "5190814031321016992",
		title: "Too many links at once",
		text: "Give me a minute and send it again.",
		link: false,
	},
	UNKNOWN: {
		icon: "5190468780374930958",
		title: "Something went wrong",
		text: "Try again in a bit.",
		link: false,
	},
} as const;

export type ErrorCode = keyof typeof ERRORS;
