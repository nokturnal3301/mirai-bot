import type { ExtractionError, Flow } from "lib";
import type {
	Hydration,
	Sound,
	SoundData,
	Transcoding,
} from "extractors/soundcloud/types";
import type { Track } from "extractors/youtube-music/types";

import {
	download,
	extractionError,
	F,
	http,
	mapConcurrent,
	remuxAudio,
} from "lib";
import {
	ARTWORK_LARGE,
	ARTWORK_SIZE,
	COVER_SIZE,
	DEFAULT_KBPS,
	ENCRYPTED_STREAM,
	FILE_EXTENSION,
	HEADERS,
	HYDRATION_PATTERN,
	PLAIN_PROTOCOLS,
	PLAYABLE_TYPE,
	PRESET_RATE,
	SEGMENT_CONNECTIONS,
} from "extractors/soundcloud/constants";
import {
	ApiClientSchema,
	HydrationSchema,
	SoundSchema,
} from "extractors/soundcloud/schemas";
import { UPLOAD_TITLE } from "extractors/youtube-music/constants";
import { squashed } from "extractors/youtube-music/utils";

export const hydrationOf = (html: string): Hydration | null => {
	const raw = html.match(HYDRATION_PATTERN)?.[1];
	if (!raw) return null;
	try {
		return HydrationSchema.safeParse(JSON.parse(raw)).data ?? null;
	} catch {
		return null;
	}
};

const partOf = (hydration: Hydration, name: string): unknown =>
	hydration.find(({ hydratable }) => hydratable === name)?.data;

// A label names the artist. An artist uploading their own track often
// writes "Artist - Title", but anyone else's "A - B" may as well be
// "Title - Artist", so it is split only when the uploader is named before
// the dash.
export const namesOf = ({
	title,
	user,
	publisher_metadata,
}: SoundData): Pick<Track, "title"> & { performer: string } => {
	const name = title.replace(FILE_EXTENSION, "").trim() || title;
	const artist = publisher_metadata?.artist?.trim() || user.username;
	const [, before, after] = name.match(UPLOAD_TITLE) ?? [];
	const uploader = squashed(artist);
	return before && after && uploader && squashed(before).includes(uploader)
		? { title: after, performer: before }
		: { title: name, performer: artist };
};

const imageOf = (
	{ artwork_url, user }: SoundData,
	size: string,
): string | undefined =>
	(artwork_url ?? user.avatar_url)?.replace(ARTWORK_SIZE, size);

const soundOf = (data: SoundData, clientId: string): Sound => {
	const { title, performer } = namesOf(data);
	return {
		track: {
			title,
			performers: [performer],
			seconds: (data.full_duration ?? data.duration) / 1000,
			explicit: data.publisher_metadata?.explicit ?? false,
			cover: imageOf(data, COVER_SIZE),
			artwork: imageOf(data, ARTWORK_LARGE),
		},
		clientId,
		authorization: data.track_authorization,
		transcodings: data.media.transcodings,
	};
};

// A page without a track, as a playlist or an artist, is passed over.
export const trackOf = (hydration: Hydration): Flow<Sound, ExtractionError> => {
	const data = partOf(hydration, "sound");
	if (data === undefined) return F.stop();
	const sound = SoundSchema.safeParse(data).data;
	const client = ApiClientSchema.safeParse(partOf(hydration, "apiClient")).data;
	return sound && client
		? F.of(soundOf(sound, client.id))
		: F.fail(extractionError("SCHEMA_MISMATCH", "unexpected SoundCloud track"));
};

const kbpsOf = ({ preset }: Transcoding): number =>
	Number(preset?.match(PRESET_RATE)?.[1] ?? DEFAULT_KBPS);

export const bytesOf = (transcoding: Transcoding, seconds: number): number =>
	Math.ceil((seconds * kbpsOf(transcoding) * 1000) / 8);

const isProgressive = ({ format }: Transcoding): boolean =>
	format.protocol === "progressive";

// What plays in full without a subscription, best first: AAC at 160 kbit/s,
// then MP3 at 128, as one file before the same in pieces. A Go+ track has
// only a 30-second preview, and none of it counts.
export const playableOf = (
	transcodings: readonly Transcoding[],
): Transcoding[] =>
	transcodings
		.filter(
			({ snipped, format }) =>
				!snipped &&
				PLAIN_PROTOCOLS.includes(format.protocol) &&
				PLAYABLE_TYPE.test(format.mime_type),
		)
		.sort(
			(a, b) =>
				kbpsOf(b) - kbpsOf(a) ||
				Number(isProgressive(b)) - Number(isProgressive(a)),
		);

// The pieces of an HLS stream in order, the header first; none when the
// stream is encrypted.
export const piecesOf = (playlist: string, base: string): string[] => {
	if (ENCRYPTED_STREAM.test(playlist)) return [];
	const header = playlist.match(/#EXT-X-MAP:URI="([^"]+)"/)?.[1];
	const segments = playlist
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("#"));
	return [...(header ? [header] : []), ...segments].map((piece) =>
		new URL(piece, base).toString(),
	);
};

// MP3 pieces joined are an MP3 file; AAC ones are copied into a plain M4A.
export const downloadStream = async (
	url: string,
	type: string,
	signal: AbortSignal,
): Promise<Blob> => {
	const pieces = piecesOf(
		await http(url, { headers: HEADERS, responseType: "text", signal }),
		url,
	);
	if (pieces.length === 0) {
		throw extractionError("NO_MEDIA", "encrypted or empty SoundCloud stream");
	}
	const parts = await mapConcurrent(pieces, SEGMENT_CONNECTIONS, (piece) =>
		download(piece, { headers: HEADERS, signal, label: "soundcloud" }),
	);
	const joined = new Blob(parts);
	return type.startsWith("audio/mp4")
		? remuxAudio(await joined.bytes(), "audio/mp4", {}, signal)
		: new Blob(parts, { type: "audio/mpeg" });
};
