import { z } from "zod";

export const RunsSchema = z.looseObject({
	runs: z.array(z.looseObject({ text: z.string() })).optional(),
});

export const ThumbnailsSchema = z.array(
	z.looseObject({ url: z.string(), width: z.number().optional() }),
);

export const BadgesSchema = z.array(
	z.looseObject({
		musicInlineBadgeRenderer: z
			.looseObject({
				icon: z.looseObject({ iconType: z.string().optional() }).optional(),
			})
			.optional(),
	}),
);

// A row of search results.
export const ListItemSchema = z.looseObject({
	playlistItemData: z.looseObject({ videoId: z.string() }),
	flexColumns: z.array(
		z.looseObject({
			musicResponsiveListItemFlexColumnRenderer: z.looseObject({
				text: RunsSchema,
			}),
		}),
	),
	thumbnail: z
		.looseObject({
			musicThumbnailRenderer: z.looseObject({
				thumbnail: z.looseObject({ thumbnails: ThumbnailsSchema }),
			}),
		})
		.optional(),
	badges: BadgesSchema.optional(),
});

// A song of the queue that opens with it.
export const PanelVideoSchema = z.looseObject({
	videoId: z.string(),
	navigationEndpoint: z
		.looseObject({
			watchEndpoint: z
				.looseObject({
					watchEndpointMusicSupportedConfigs: z
						.looseObject({
							watchEndpointMusicConfig: z
								.looseObject({ musicVideoType: z.string().optional() })
								.optional(),
						})
						.optional(),
				})
				.optional(),
		})
		.optional(),
	title: RunsSchema,
	longBylineText: RunsSchema.optional(),
	lengthText: RunsSchema.optional(),
	thumbnail: z.looseObject({ thumbnails: ThumbnailsSchema }).optional(),
	badges: BadgesSchema.optional(),
});
