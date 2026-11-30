import type { z } from "zod";
import type { EmbedTrackSchema } from "extractors/spotify/schemas";

export type EmbedTrack = z.infer<typeof EmbedTrackSchema>;
