import type { ExtractionError, Flow } from "lib";
import type { Track } from "extractors/youtube-music/types";

import { extractionError, F, defineStrategy, http, logger } from "lib";
import { EMBED_URL, HEADERS } from "extractors/spotify/constants";
import { parseEmbed, trackIdOf } from "extractors/spotify/utils";

// A share link names its track only once followed.
const resolveTrackId = async (
	url: string,
	signal: AbortSignal,
): Promise<string | null> =>
	trackIdOf(url) ??
	trackIdOf(
		(
			await http(url, {
				headers: HEADERS,
				responseType: "textWithHeaders",
				signal,
			})
		).url,
	);

// The track as Spotify's embedded player shows it to anyone: its name,
// artists, length and cover. A share link that leads to an album, a playlist
// or an artist is passed over like any link the bot does not take.
export const embed = defineStrategy(
	"embed",
	async (url: string, { signal }): Promise<Flow<Track, ExtractionError>> => {
		const id = await resolveTrackId(url, signal);
		if (!id) {
			logger.info("[spotify] the share link is not a track");
			return F.stop();
		}
		const track = parseEmbed(
			await http(`${EMBED_URL}${id}`, {
				headers: HEADERS,
				responseType: "text",
				signal,
			}),
		);
		return track
			? F.of(track)
			: F.fail(
					extractionError("SCHEMA_MISMATCH", "no track in the Spotify embed"),
				);
	},
);
