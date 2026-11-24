export type RedditImage = { url: string; width?: number; height?: number };

// A whole file, picture and sound together.
export type RedditRendition = {
	url: string;
	width?: number;
	height?: number;
	bitrate?: number;
};

export type RedditVideo = {
	duration?: number;
	renditions: RedditRendition[];
};

// A post as its web page shows it to a visitor who is not logged in.
export type RedditPost = {
	title?: string;
	author?: string;
	community?: string;
	flair?: string;
	text?: string;
	score?: number;
	comments?: number;
	// Unix seconds.
	postedAt?: number;
	// NSFW or spoiler.
	sensitive?: boolean;
	// What the post leads to: its own media, an outside page or itself.
	url?: string;
	images: RedditImage[];
	video?: RedditVideo;
};
