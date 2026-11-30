import type { ExtractionError, Flow } from "lib";
import type { MediaPlan } from "extractors/media";
import type { Sound } from "extractors/soundcloud/types";

import { config } from "config";
import { extractionError, F, defineStrategy, http, logger } from "lib";
import { HEADERS } from "extractors/soundcloud/constants";
import { StreamSchema } from "extractors/soundcloud/schemas";
import {
	bytesOf,
	downloadStream,
	playableOf,
} from "extractors/soundcloud/utils";

// The best stream that fits Telegram: a long mix may fit only at a lower rate.
export const stream = defineStrategy(
	"stream",
	async (
		sound: Sound,
		{ signal },
	): Promise<Flow<MediaPlan, ExtractionError>> => {
		const { title, performers, seconds } = sound.track;
		const transcoding = playableOf(sound.transcodings).find(
			(each) => bytesOf(each, seconds) <= config.telegram.maxFileSize,
		);
		if (!transcoding) {
			return F.fail(
				extractionError(
					"MEDIA_TOO_LARGE",
					`${Math.round(seconds)}s of audio do not fit Telegram`,
				),
			);
		}

		const address = new URL(transcoding.url);
		address.searchParams.set("client_id", sound.clientId);
		if (sound.authorization) {
			address.searchParams.set("track_authorization", sound.authorization);
		}
		const { url } = StreamSchema.parse(
			await http(address.toString(), { headers: HEADERS, signal }),
		);
		const { protocol, mime_type: type } = transcoding.format;
		logger.info(`[soundcloud] ${transcoding.preset ?? "?"} ${protocol}`);

		const plan = {
			type: "audio" as const,
			duration: Math.round(seconds),
			title,
			performer: performers.join(", "),
		};
		return F.of(
			protocol === "progressive"
				? { ...plan, source: { kind: "download", url, headers: HEADERS } }
				: {
						...plan,
						source: {
							kind: "ready",
							data: await downloadStream(url, type, signal),
						},
					},
		);
	},
);
