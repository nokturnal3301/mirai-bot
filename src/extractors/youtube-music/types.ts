import type { z } from "zod";
import type {
	BadgesSchema,
	RunsSchema,
	ThumbnailsSchema,
} from "extractors/youtube-music/schemas";

export type Runs = z.infer<typeof RunsSchema>;
export type Thumbnails = z.infer<typeof ThumbnailsSchema>;
export type Badges = z.infer<typeof BadgesSchema>;

// A song as YouTube Music lists it.
export type Song = {
	videoId: string;
	title: string;
	// The artists as one line: "Artist & Artist".
	performer: string;
	seconds?: number;
	explicit: boolean;
	// A cover Telegram shows with the message, and a large one for the file.
	cover?: string;
	artwork?: string;
};

// What a song is sent under: its name, who sings it and its covers.
export type Tags = {
	title?: string;
	performer?: string;
	cover?: string;
	artwork?: string;
};

// A track of another service, as it is looked for on YouTube Music.
export type Track = {
	title: string;
	performers: string[];
	seconds: number;
	explicit: boolean;
	cover?: string;
	artwork?: string;
};
