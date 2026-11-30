import type { Extractor } from "extractors/types";

import { chain, execute, matchesHttpUrl, sequence } from "lib";
import {
	SHARE_HOSTS,
	SHARE_PATH,
	TRACK_HOSTS,
	TRACK_PATH,
} from "extractors/spotify/constants";
import { embed } from "extractors/spotify/strategies/embed";
import { extractAudio } from "extractors/youtube-music/extractor";
import {
	findSong,
	musicUrlOf,
	tagsOfTrack,
} from "extractors/youtube-music/utils";

// Spotify's own audio is locked, so the track is found on YouTube Music and
// sent from there under Spotify's names and cover.
export const spotify: Extractor = {
	platform: "spotify",
	match: (url) =>
		matchesHttpUrl(url, TRACK_HOSTS, TRACK_PATH) ||
		matchesHttpUrl(url, SHARE_HOSTS, SHARE_PATH),
	extract: (url) =>
		execute({
			tag: "spotify",
			input: url,
			plan: sequence([embed.with({ kind: "metadata", cost: "cheap" })]),
		})
			.pipe(async (track) =>
				chain(findSong(track))
					.pipe(({ videoId }) =>
						extractAudio(
							musicUrlOf(videoId),
							Promise.resolve(tagsOfTrack(track)),
						),
					)
					.run(),
			)
			.run(),
};
