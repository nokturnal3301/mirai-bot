import type { z } from "zod";
import type {
	HydrationSchema,
	SoundSchema,
	TranscodingSchema,
} from "extractors/soundcloud/schemas";
import type { Track } from "extractors/youtube-music/types";

export type Hydration = z.infer<typeof HydrationSchema>;
export type SoundData = z.infer<typeof SoundSchema>;
export type Transcoding = z.infer<typeof TranscodingSchema>;

// A track as its page gives it: what it is, and how the site plays it.
export type Sound = {
	track: Track;
	clientId: string;
	authorization?: string;
	transcodings: Transcoding[];
};
