import type { Extractor, Media } from "extractors/types";
import type { Tags } from "extractors/youtube-music/types";

import { withDownload } from "extractors/media";
import {
	F,
	execute,
	matchesHttpUrl,
	retry,
	sequence,
	withStickyProxy,
	type ExtractionError,
	type Flow,
} from "lib";
import { SESSION_ROLLS } from "extractors/youtube/constants";
import { extractVideoId } from "extractors/youtube/utils";
import { audio } from "extractors/youtube-music/strategies/audio";
import {
	fetchSong,
	prefetchTags,
	tagsOf,
} from "extractors/youtube-music/utils";

// The sound of the YouTube video in `url`, sent under the tags that come in
// while it downloads. Like a Short, it is played and downloaded on one route.
export const extractAudio = async (
	url: string,
	tags: Promise<Tags | null | undefined>,
): Promise<Flow<Media, ExtractionError>> => {
	const withTags = prefetchTags(tags);
	const result = await retry("youtube-music", SESSION_ROLLS, () =>
		withStickyProxy(() =>
			execute({
				tag: "youtube-music",
				input: url,
				plan: sequence([
					withDownload(audio.with({ kind: "direct", cost: "cheap" })),
				]),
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
