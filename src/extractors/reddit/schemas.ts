import { z } from "zod";

// The `packaged-media-json` attribute of a post's video player.
export const RedditPackagedMediaSchema = z.looseObject({
	playbackMp4s: z
		.looseObject({
			duration: z.number().optional(),
			permutations: z
				.array(
					z.looseObject({
						source: z.looseObject({
							url: z.string(),
							bitrateBps: z.number().optional(),
							dimensions: z
								.looseObject({
									width: z.number().optional(),
									height: z.number().optional(),
								})
								.optional(),
						}),
					}),
				)
				.optional(),
		})
		.optional(),
});
