import type { Extractor, Media } from "extractors/types";
import type { Tags } from "extractors/youtube-music/types";

import { withDownload } from "extractors/media";
import {
	F,
	execute,
	hedgedRetry,
	matchesHttpUrl,
	sequence,
	type ExtractionError,
	type Flow,
} from "lib";
import { SESSION_ROLLS } from "extractors/youtube/constants";
import { AUDIO_HEDGE_MS } from "extractors/youtube-music/constants";
import { extractVideoId, withYouTubeRoute } from "extractors/youtube/utils";
import { audio } from "extractors/youtube-music/strategies/audio";
import {
	fetchSong,
	prefetchTags,
	tagsOf,
} from "extractors/youtube-music/utils";

// The sound of the YouTube video in `url`, sent under the tags that come in
// while it downloads. Like a Short, it is played and downloaded on one route:
// YouTube binds the stream to the address that asked for it.
export const extractAudio = async (
	url: string,
	tags: Promise<Tags | null | undefined>,
): Promise<Flow<Media, ExtractionError>> => {
	const withTags = prefetchTags(tags);
	const result = await hedgedRetry(
		"youtube-music",
		{ attempts: SESSION_ROLLS, after: AUDIO_HEDGE_MS },
		(signal, attempt) =>
			withYouTubeRoute(attempt, () =>
				execute({
					tag: "youtube-music",
					input: url,
					plan: sequence([
						withDownload(audio.with({ kind: "direct", cost: "cheap" })),
					]),
					signal,
				}).run(),
			),
	);
	return result._tag === "Continue"
		? F.of(await withTags(result.value))
		: result;
};

export const youtubeMusic: Extractor = {
	platform: "youtube-music",
	match: (url) =>
		matchesHttpUrl(url, ["music.youtube.com"], /^\/watch\/?$/) &&
		extractVideoId(url) !== null,
	extract: (url) => {
		const videoId = extractVideoId(url);
		return extractAudio(
			url,
			videoId
				? fetchSong(videoId).then((song) => song && tagsOf(song))
				: Promise.resolve(undefined),
		);
	},
};
