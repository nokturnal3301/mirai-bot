import { z } from "zod";

// A track as Spotify's embedded player has it.
export const EmbedTrackSchema = z.looseObject({
	type: z.literal("track"),
	name: z.string().min(1),
	artists: z.array(z.looseObject({ name: z.string().min(1) })).min(1),
	// Milliseconds.
	duration: z.number().positive(),
	isExplicit: z.boolean().optional(),
	visualIdentity: z
		.looseObject({
			image: z
				.array(
					z.looseObject({ url: z.string(), maxWidth: z.number().optional() }),
				)
				.optional(),
		})
		.optional(),
});
