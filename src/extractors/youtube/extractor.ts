import type { Extractor } from "extractors/types";
import { withDownload } from "extractors/media";
import {
	F,
	execute,
	matchesHttpUrl,
	retry,
	sequence,
	withStickyProxy,
} from "lib";
import { adaptive } from "extractors/youtube/strategies/adaptive";
import { combined } from "extractors/youtube/strategies/combined";
import {
	prefetchEngagement,
	warmYouTubeSession,
} from "extractors/youtube/utils";
import { SESSION_ROLLS } from "./constants";

export const youtube: Extractor = {
	platform: "youtube",
	match: (url) => matchesHttpUrl(url, ["youtube.com"], /^\/shorts\/[\w-]+/),
	warm: warmYouTubeSession,
	extract: async (url) => {
		const withEngagement = prefetchEngagement(url);
		const result = await retry("youtube", SESSION_ROLLS, () =>
			withStickyProxy(() =>
				execute({
					tag: "youtube",
					input: url,
					plan: sequence([
						withDownload(combined.with({ kind: "direct", cost: "cheap" })),
						withDownload(
							adaptive.with({ kind: "fallback", cost: "expensive" }),
						),
					]),
				}).run(),
			),
		);
		return result._tag === "Continue"
			? F.of(await withEngagement(result.value))
			: result;
	},
};
