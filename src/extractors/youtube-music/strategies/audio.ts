import type { ExtractionError, Flow } from "lib";
import type { MediaPlan } from "extractors/media";
import type { InnertubeResult } from "extractors/youtube/types";
import type { Song } from "extractors/youtube-music/types";

import { config } from "config";
import { extractionError, F, defineStrategy } from "lib";
import { DOWNLOAD_CONNECTIONS } from "extractors/constants";
import { CLIENTS } from "extractors/youtube/constants";
import {
	bestAudioOf,
	declaredBytesOf,
	estimatedBytesOf,
	extractVideoId,
	fetchVideoData,
	resolveVideoData,
} from "extractors/youtube/utils";
import {
	SONG_TYPE,
	TOPIC_SUFFIX,
	UPLOAD_TYPE,
} from "extractors/youtube-music/constants";
import { namedOf } from "extractors/youtube-music/utils";

// What the player says of the video, for when YouTube Music says nothing:
// a release is on the artist's "Artist - Topic" channel, and anything else
// is taken for an upload named "Artist - Title".
const fallbackNameOf = (
	title = "",
	author = "",
): Pick<Song, "title" | "performer"> =>
	TOPIC_SUFFIX.test(author)
		? namedOf(title, author.replace(TOPIC_SUFFIX, ""), SONG_TYPE)
		: namedOf(title, author, UPLOAD_TYPE);

// Telegram plays AAC in an .m4a file as music; Opus it would send as a file.
const planOf = ({
	data,
	client,
}: InnertubeResult): Flow<MediaPlan, ExtractionError> => {
	const details = data.videoDetails;
	const duration = details?.lengthSeconds
		? Number.parseInt(details.lengthSeconds, 10)
		: undefined;
	const format = bestAudioOf(
		data.streamingData?.adaptiveFormats ?? [],
		"audio/mp4",
	);
	if (!format?.url) {
		return F.fail(extractionError("NO_MEDIA", "no AAC YouTube stream"));
	}
	const bytes = estimatedBytesOf(format, duration);
	if (bytes !== undefined && bytes > config.telegram.maxFileSize) {
		return F.fail(
			extractionError("MEDIA_TOO_LARGE", `audio of ${bytes} bytes`),
		);
	}
	return F.of({
		type: "audio",
		source: {
			kind: "download",
			url: format.url,
			headers: { "User-Agent": client.userAgent },
			connections: DOWNLOAD_CONNECTIONS,
			expectedBytes: declaredBytesOf(format),
		},
		duration,
		...fallbackNameOf(details?.title, details?.author),
	});
};

// A client that plays the video without an AAC stream gives way to the next.
export const audio = defineStrategy(
	"audio",
	async (url: string, context): Promise<Flow<MediaPlan, ExtractionError>> => {
		const videoId = extractVideoId(url);
		if (!videoId) {
			return F.fail(extractionError("NOT_APPLICABLE", "no YouTube video ID"));
		}

		const skip: string[] = [];
		for (let attempt = 0; attempt < CLIENTS.length; attempt++) {
			const answer =
				attempt === 0
					? await resolveVideoData(videoId, context)
					: await fetchVideoData(videoId, skip);
			if (answer._tag !== "Continue") return answer;

			const plan = planOf(answer.value);
			if (plan._tag !== "Fail" || plan.error.code !== "NO_MEDIA") return plan;
			skip.push(answer.value.client.name);
		}
		return F.fail(extractionError("NO_MEDIA", "all YouTube clients exhausted"));
	},
);
