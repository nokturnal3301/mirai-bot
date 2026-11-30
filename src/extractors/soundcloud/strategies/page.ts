import type { ExtractionError, Flow } from "lib";
import type { Sound } from "extractors/soundcloud/types";

import { extractionError, F, defineStrategy, http } from "lib";
import { HEADERS } from "extractors/soundcloud/constants";
import { hydrationOf, trackOf } from "extractors/soundcloud/utils";

// The page of a track, reached from a share link too, carries the track and
// the public key the site's own player plays it with.
export const page = defineStrategy(
	"page",
	async (url: string, { signal }): Promise<Flow<Sound, ExtractionError>> => {
		const hydration = hydrationOf(
			await http(url, { headers: HEADERS, responseType: "text", signal }),
		);
		return hydration
			? trackOf(hydration)
			: F.fail(
					extractionError("SCHEMA_MISMATCH", "no data in the SoundCloud page"),
				);
	},
);
