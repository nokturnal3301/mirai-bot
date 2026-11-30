import type { EmbedTrack } from "extractors/spotify/types";
import type { Track } from "extractors/youtube-music/types";

import { findDeep } from "extractors/utils";
import {
	NEXT_DATA_PATTERN,
	TRACK_ID_PATTERN,
} from "extractors/spotify/constants";
import { EmbedTrackSchema } from "extractors/spotify/schemas";
import { COVER_MAX_SIDE } from "extractors/youtube-music/constants";

export const trackIdOf = (url: string): string | null =>
	url.match(TRACK_ID_PATTERN)?.[1] ?? null;

const coverOf = ({ visualIdentity }: EmbedTrack): string | undefined =>
	(visualIdentity?.image ?? [])
		.filter(
			({ maxWidth }) => maxWidth !== undefined && maxWidth <= COVER_MAX_SIDE,
		)
		.sort((a, b) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0))[0]?.url;

const artworkOf = ({ visualIdentity }: EmbedTrack): string | undefined =>
	(visualIdentity?.image ?? []).toSorted(
		(a, b) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0),
	)[0]?.url;

const trackOf = (track: EmbedTrack): Track => ({
	title: track.name,
	performers: track.artists.map(({ name }) => name),
	seconds: track.duration / 1000,
	explicit: track.isExplicit ?? false,
	cover: coverOf(track),
	artwork: artworkOf(track),
});

// The track in the page of Spotify's embedded player, found by its shape.
export const parseEmbed = (html: string): Track | null => {
	const raw = html.match(NEXT_DATA_PATTERN)?.[1];
	if (!raw) return null;
	try {
		const found = findDeep(
			JSON.parse(raw),
			(node) => EmbedTrackSchema.safeParse(node).data ?? null,
		);
		return found && trackOf(found);
	} catch {
		return null;
	}
};
