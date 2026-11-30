import { z } from "zod";

// What the page of a track hands its scripts, part by part.
export const HydrationSchema = z.array(
	z.looseObject({ hydratable: z.string().optional(), data: z.unknown() }),
);

// The public key the site's own player asks the API with.
export const ApiClientSchema = z.looseObject({ id: z.string().min(1) });

export const TranscodingSchema = z.looseObject({
	url: z.string(),
	preset: z.string().optional(),
	snipped: z.boolean().optional(),
	format: z.looseObject({ protocol: z.string(), mime_type: z.string() }),
});

export const SoundSchema = z.looseObject({
	title: z.string().min(1),
	// Milliseconds that play; a preview is shorter than the track.
	duration: z.number().positive(),
	full_duration: z.number().positive().optional(),
	artwork_url: z.string().nullable().optional(),
	track_authorization: z.string().optional(),
	user: z.looseObject({
		username: z.string(),
		avatar_url: z.string().nullable().optional(),
	}),
	publisher_metadata: z
		.looseObject({
			artist: z.string().nullable().optional(),
			explicit: z.boolean().nullable().optional(),
		})
		.nullable()
		.optional(),
	media: z.looseObject({ transcodings: z.array(TranscodingSchema) }),
});

export const StreamSchema = z.looseObject({ url: z.string() });
