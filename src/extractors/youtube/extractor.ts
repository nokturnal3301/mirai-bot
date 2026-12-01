import type { Extractor } from "extractors/types";
import { withDownload } from "extractors/media";
import { F, execute, hedgedRetry, matchesHttpUrl, sequence } from "lib";
import { adaptive } from "extractors/youtube/strategies/adaptive";
import { combined } from "extractors/youtube/strategies/combined";
import {
	prefetchEngagement,
	warmYouTubeSession,
	withYouTubeRoute,
} from "extractors/youtube/utils";
import { SESSION_ROLLS, SHORT_HEDGE_MS } from "./constants";

export const youtube: Extractor = {
	platform: "youtube",
	match: (url) => matchesHttpUrl(url, ["youtube.com"], /^\/shorts\/[\w-]+/),
	warm: warmYouTubeSession,
	extract: async (url) => {
		const withEngagement = prefetchEngagement(url);
		const result = await hedgedRetry(
			"youtube",
			{ attempts: SESSION_ROLLS, after: SHORT_HEDGE_MS },
			(signal, attempt) =>
				withYouTubeRoute(attempt, () =>
					execute({
						tag: "youtube",
						input: url,
						plan: sequence([
							withDownload(combined.with({ kind: "direct", cost: "cheap" })),
							withDownload(
								adaptive.with({ kind: "fallback", cost: "expensive" }),
							),
						]),
						signal,
					}).run(),
				),
		);
		return result._tag === "Continue"
			? F.of(await withEngagement(result.value))
			: result;
	},
};
