import type { ExtractionError, Flow } from "lib";
import type { Media } from "extractors/types";
import type {
	Badges,
	Runs,
	Song,
	Tags,
	Thumbnails,
	Track,
} from "extractors/youtube-music/types";

import {
	extractionError,
	extractionErrorFrom,
	F,
	http,
	logger,
	remuxAudio,
	withHttpContext,
} from "lib";
import { collectDeep, findDeep } from "extractors/utils";
import {
	ARTWORK_MAX_BYTES,
	ARTWORK_SIZE,
	BYLINE_SEPARATOR,
	CLIP_LABEL,
	CLOSE_RECORDING_SECONDS,
	COVER_MAX_BYTES,
	COVER_MAX_SIDE,
	EXPLICIT_BADGE,
	IMAGE_SIZE,
	MUSIC_CLIENT,
	MUSIC_HEADERS,
	NEXT_ENDPOINT,
	REQUEST_TIMEOUT_MS,
	SAME_RECORDING_SECONDS,
	SEARCH_ENDPOINT,
	SONG_TYPE,
	SONGS_FILTER,
	TAGS_GRACE_MS,
	UPLOAD_TITLE,
	UPLOAD_TYPE,
} from "extractors/youtube-music/constants";
import {
	ListItemSchema,
	PanelVideoSchema,
} from "extractors/youtube-music/schemas";

const messageOf = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

const textOf = (runs?: Runs): string =>
	(runs?.runs ?? [])
		.map(({ text }) => text)
		.join("")
		.trim();

// "3:22" or "1:02:03".
export const secondsOf = (text?: string): number | undefined =>
	text && /^\d+(?::\d{2})+$/.test(text.trim())
		? text
				.trim()
				.split(":")
				.reduce((total, part) => total * 60 + Number(part), 0)
		: undefined;

// A song's line, "Artist & Artist • Album • 3:22", in its parts.
const bylineOf = (runs?: Runs): string[] =>
	textOf(runs)
		.split(BYLINE_SEPARATOR)
		.map((part) => part.trim())
		.filter(Boolean);

// The largest cover Telegram takes, or the video's own frame when YouTube
// lists only larger ones.
export const coverOf = (videoId: string, thumbnails: Thumbnails = []): string =>
	thumbnails
		.filter(({ width }) => width !== undefined && width <= COVER_MAX_SIDE)
		.sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url ??
	`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

// The largest image, asked for at a large size when the address can say one.
export const artworkOf = (
	videoId: string,
	thumbnails: Thumbnails = [],
): string =>
	thumbnails
		.toSorted((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]
		?.url.replace(IMAGE_SIZE, ARTWORK_SIZE) ??
	`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

const isExplicit = (badges: Badges = []): boolean =>
	badges.some(
		(badge) =>
			badge.musicInlineBadgeRenderer?.icon?.iconType === EXPLICIT_BADGE,
	);

// A song as released is named as it should be. A label's clip says
// "(Official Video)" after the title, and an upload of a fan is under the
// fan's channel and named "Artist - Title".
export const namedOf = (
	title: string,
	performer: string,
	type?: string,
): Pick<Song, "title" | "performer"> => {
	if (type === SONG_TYPE) return { title, performer };
	const [, artist, name] =
		(type === UPLOAD_TYPE && title.match(UPLOAD_TITLE)) || [];
	const named =
		artist && name ? { title: name, performer: artist } : { title, performer };
	return {
		...named,
		title: named.title.replace(CLIP_LABEL, "").trim() || named.title,
	};
};

const songOfListItem = (node: unknown): Song | null => {
	const item = ListItemSchema.safeParse(node).data;
	if (!item) return null;
	const [name, line] = item.flexColumns.map(
		(column) => column.musicResponsiveListItemFlexColumnRenderer.text,
	);
	const title = textOf(name);
	const parts = bylineOf(line);
	const [performer] = parts;
	const { videoId } = item.playlistItemData;
	if (!title || !performer) return null;
	return {
		videoId,
		title,
		performer,
		seconds: secondsOf(parts.at(-1)),
		explicit: isExplicit(item.badges),
		cover: coverOf(
			videoId,
			item.thumbnail?.musicThumbnailRenderer.thumbnail.thumbnails,
		),
	};
};

const songOfPanel = (node: unknown, videoId: string): Song | null => {
	const video = PanelVideoSchema.safeParse(node).data;
	if (video?.videoId !== videoId) return null;
	const title = textOf(video.title);
	const [performer] = bylineOf(video.longBylineText);
	if (!title || !performer) return null;
	return {
		videoId,
		...namedOf(
			title,
			performer,
			video.navigationEndpoint?.watchEndpoint
				?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
				?.musicVideoType,
		),
		seconds: secondsOf(textOf(video.lengthText)),
		explicit: isExplicit(video.badges),
		cover: coverOf(videoId, video.thumbnail?.thumbnails),
		artwork: artworkOf(videoId, video.thumbnail?.thumbnails),
	};
};

const askMusic = (
	endpoint: string,
	body: Record<string, unknown>,
	attempts?: number,
): Promise<unknown> =>
	http<unknown>(endpoint, {
		method: "POST",
		headers: MUSIC_HEADERS,
		body: JSON.stringify({ context: { client: MUSIC_CLIENT }, ...body }),
		timeout: REQUEST_TIMEOUT_MS,
		attempts,
	});

// Songs as their labels released them, in the order YouTube Music ranks them.
export const searchSongs = async (query: string): Promise<Song[]> =>
	collectDeep(
		await askMusic(SEARCH_ENDPOINT, { query, params: SONGS_FILTER }),
		(node) =>
			"musicResponsiveListItemRenderer" in node
				? songOfListItem(node.musicResponsiveListItemRenderer)
				: null,
	);

// The song as YouTube Music plays it: under its own name and its artists,
// where the video has "(Official Video)" and a channel like "ArtistVEVO".
export const fetchSong = async (videoId: string): Promise<Song | null> =>
	findDeep(
		await askMusic(NEXT_ENDPOINT, { videoId, isAudioOnly: true }, 1),
		(node) =>
			"playlistPanelVideoRenderer" in node
				? songOfPanel(node.playlistPanelVideoRenderer, videoId)
				: null,
	);

export const tagsOf = ({ title, performer, cover, artwork }: Song): Tags => ({
	title,
	performer,
	cover,
	artwork,
});

// Image CDNs serve any address, so a cover skips the proxy. Telegram takes
// only a JPEG for the message; the file takes a PNG too.
const fetchImage = async (
	url: string,
	maxBytes: number,
	types: RegExp,
): Promise<Blob | undefined> => {
	try {
		const blob = await withHttpContext({ forceProxy: false }, () =>
			http(url, {
				responseType: "blob",
				attempts: 1,
				timeout: REQUEST_TIMEOUT_MS,
				maxBytes,
			}),
		);
		return types.test(blob.type) ? blob : undefined;
	} catch (error) {
		logger.warn(`[youtube-music] image skipped: ${messageOf(error)}`);
		return undefined;
	}
};

// The large cover and the names go into the file itself, for the player's
// full screen and for whoever saves the file. A file ffmpeg cannot take is
// sent as it came.
const withArtwork = async (
	data: Extract<Media, { type: "audio" }>["data"],
	artwork: Blob | undefined,
	title?: string,
	performer?: string,
): Promise<Extract<Media, { type: "audio" }>["data"]> => {
	if (
		!artwork ||
		!(data instanceof Blob) ||
		!/^audio\/(?:mp4|mpeg)/.test(data.type)
	) {
		return data;
	}
	try {
		return await remuxAudio(await data.bytes(), data.type, {
			artwork: await artwork.bytes(),
			title,
			performer,
		});
	} catch (error) {
		logger.warn(`[youtube-music] artwork skipped: ${messageOf(error)}`);
		return data;
	}
};

// The tags and the cover come in while the song downloads. A downloaded song
// waits at most TAGS_GRACE_MS for them and otherwise goes under the video's
// own title and channel.
export const prefetchTags = (
	tags: Promise<Tags | null | undefined>,
): ((media: Media) => Promise<Media>) => {
	const found = tags.catch((error) => {
		logger.warn(`[youtube-music] tags skipped: ${messageOf(error)}`);
		return undefined;
	});
	const cover = found.then((named) =>
		named?.cover
			? fetchImage(named.cover, COVER_MAX_BYTES, /^image\/jpeg/)
			: undefined,
	);
	const artwork = found.then((named) =>
		named?.artwork
			? fetchImage(named.artwork, ARTWORK_MAX_BYTES, /^image\/(?:jpeg|png)/)
			: undefined,
	);
	return async (media) => {
		if (media.type !== "audio") return media;
		const grace = Bun.sleep(TAGS_GRACE_MS).then(() => undefined);
		const [named, thumbnail, large] = await Promise.all([
			Promise.race([found, grace]),
			Promise.race([cover, grace]),
			Promise.race([artwork, grace]),
		]);
		const title = named?.title || media.title;
		const performer = named?.performer || media.performer;
		return {
			...media,
			title,
			performer,
			thumbnail,
			data: await withArtwork(media.data, large, title, performer),
		};
	};
};

// Letters and digits alone, without accents or case: "Beyoncé" and
// "BEYONCE" are one name.
export const squashed = (text: string): string =>
	text
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, "");

// "Song - Remastered 2011" and "Song (feat. Artist)" are on YouTube Music
// as "Song" with something else around it.
const coreTitleOf = (title: string): string =>
	title
		.replace(/\s*[([][^)\]]*[)\]]/g, "")
		.split(/\s+-\s+/)[0]
		?.trim() || title;

const sameArtist = ({ performers }: Track, { performer }: Song): boolean =>
	performers.some((name) => {
		const artist = squashed(name);
		return artist !== "" && squashed(performer).includes(artist);
	});

const sameTitle = ({ title }: Track, song: Song): boolean => {
	const core = squashed(coreTitleOf(title));
	return core !== "" && squashed(song.title).includes(core);
};

const lengthGap = ({ seconds }: Track, song: Song): number =>
	song.seconds === undefined
		? Number.POSITIVE_INFINITY
		: Math.abs(song.seconds - seconds);

// The song YouTube Music has for a track of another service: the same artist
// and title at nearly the same length, explicit when the track is. A name
// YouTube Music spells otherwise, as in another alphabet, leaves the length
// to decide.
export const bestMatch = (
	track: Track,
	songs: readonly Song[],
): Song | undefined => {
	const ranked = [...songs].sort(
		(a, b) =>
			Number(b.explicit === track.explicit) -
			Number(a.explicit === track.explicit),
	);
	return (
		ranked.find(
			(song) =>
				sameArtist(track, song) &&
				sameTitle(track, song) &&
				lengthGap(track, song) <= SAME_RECORDING_SECONDS,
		) ??
		ranked.find(
			(song) =>
				(sameArtist(track, song) || sameTitle(track, song)) &&
				lengthGap(track, song) <= CLOSE_RECORDING_SECONDS,
		)
	);
};

const nameOf = ({ performers, title }: Track): string =>
	`${performers.join(", ")} — ${title}`;

export const musicUrlOf = (videoId: string): string =>
	`https://music.youtube.com/watch?v=${videoId}`;

export const findSong = async (
	track: Track,
): Promise<Flow<Song, ExtractionError>> => {
	try {
		const song = bestMatch(
			track,
			await searchSongs(`${track.performers.join(" ")} ${track.title}`),
		);
		if (!song) {
			return F.fail(
				extractionError(
					"NO_MATCH",
					`"${nameOf(track)}" is not on YouTube Music`,
				),
			);
		}
		logger.info(
			`[youtube-music] "${nameOf(track)}" ${track.seconds.toFixed(0)}s is ${song.videoId} "${song.performer} — ${song.title}" ${song.seconds ?? "?"}s`,
		);
		return F.of(song);
	} catch (error) {
		return F.fail(extractionErrorFrom(error));
	}
};

// A track is sent under the names and the cover of the service it was
// shared from.
export const tagsOfTrack = (track: Track): Tags => ({
	title: track.title,
	performer: track.performers.join(", "),
	cover: track.cover,
	artwork: track.artwork,
});
