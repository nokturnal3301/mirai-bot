import type { Extractor, Media } from "extractors/types";
import type { Sound } from "extractors/soundcloud/types";

import { materializeMedia } from "extractors/media";
import {
	F,
	chain,
	execute,
	matchesHttpUrl,
	sequence,
	type ExtractionError,
	type Flow,
} from "lib";
import {
	SHARE_HOSTS,
	SHARE_PATH,
	TRACK_HOSTS,
	TRACK_PATH,
} from "extractors/soundcloud/constants";
import { page } from "extractors/soundcloud/strategies/page";
import { stream } from "extractors/soundcloud/strategies/stream";
import { playableOf } from "extractors/soundcloud/utils";
import { extractAudio } from "extractors/youtube-music/extractor";
import {
	findSong,
	musicUrlOf,
	prefetchTags,
	tagsOfTrack,
} from "extractors/youtube-music/utils";

const fromSoundCloud = (
	sound: Sound,
): Promise<Flow<Media, ExtractionError>> => {
	const withTags = prefetchTags(Promise.resolve(tagsOfTrack(sound.track)));
	return execute({
		tag: "soundcloud",
		input: sound,
		plan: sequence([stream.with({ kind: "direct", cost: "cheap" })]),
	})
		.pipe(materializeMedia)
		.pipe(async (media) => F.of(await withTags(media)))
		.run();
};

// A Go+ track, or one held back here, plays to a free listener only as a
// preview, so the song is found on YouTube Music like a Spotify track.
const fromYouTubeMusic = (
	sound: Sound,
): Promise<Flow<Media, ExtractionError>> =>
	chain(findSong(sound.track))
		.pipe(({ videoId }) =>
			extractAudio(
				musicUrlOf(videoId),
				Promise.resolve(tagsOfTrack(sound.track)),
			),
		)
		.run();

// SoundCloud streams a track to anyone, with the public key its own site
// uses, as one MP3 file or as an HLS stream in pieces.
export const soundcloud: Extractor = {
	platform: "soundcloud",
	match: (url) =>
		matchesHttpUrl(url, TRACK_HOSTS, TRACK_PATH) ||
		matchesHttpUrl(url, SHARE_HOSTS, SHARE_PATH),
	extract: (url) =>
		execute({
			tag: "soundcloud",
			input: url,
			plan: sequence([page.with({ kind: "metadata", cost: "cheap" })]),
		})
			.pipe((sound) =>
				playableOf(sound.transcodings).length > 0
					? fromSoundCloud(sound)
					: fromYouTubeMusic(sound),
			)
			.run(),
};
