import { createHash } from "node:crypto";
import { directThenProxy, type MediaPlan } from "extractors/media";
import type { Caption } from "extractors/types";
import type { SSRItem } from "extractors/tiktok/schemas";
import { SSRDataSchema } from "extractors/tiktok/schemas";
import { config } from "config";
import type { StrategyContext } from "lib";
import type { ExtractionError } from "lib";
import type { Flow } from "lib/flow";
import {
	cookiePairs,
	extractionError,
	F,
	http,
	logger,
	strategyFact,
	withCpuAdmission,
} from "lib";
import {
	AUDIO_TIMEOUT_MS,
	DOWNLOAD_CONNECTIONS,
	HEADERS,
	MOBILE_URL_PATTERN,
	POST_ID_PATTERN,
	POST_URL_PATTERN,
	SHORT_URL_PATTERN,
} from "extractors/tiktok/constants";

export type TikTokStrategyInput = { url: string };

export type TikTokTarget = {
	pageUrl: string;
	postId: string;
};

export type TikTokPage = { html: string; cookies: string };

export const fetchTikTokPage = async (
	pageUrl: string,
	signal: AbortSignal,
	headers: Record<string, string> = {},
): Promise<TikTokPage> => {
	const response = await http(pageUrl, {
		headers: { ...HEADERS, Accept: "text/html", ...headers },
		responseType: "textWithHeaders",
		signal,
	});
	return {
		html: response.body,
		cookies: cookiePairs(response.headers).join("; "),
	};
};

const SSR_PATTERN =
	/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/;

export const hasTikTokSsrData = (html: string): boolean =>
	SSR_PATTERN.test(html);

export const parseTikTokItem = (
	html: string,
): Flow<SSRItem, ExtractionError> => {
	const raw = html.match(SSR_PATTERN)?.[1];
	if (!raw) {
		return F.fail(extractionError("UPSTREAM_REJECTED", "no TikTok SSR data"));
	}

	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		return F.fail(
			extractionError("SCHEMA_MISMATCH", "invalid TikTok SSR JSON"),
		);
	}

	const parsed = SSRDataSchema.safeParse(json);
	if (!parsed.success) {
		return F.fail(
			extractionError("SCHEMA_MISMATCH", "TikTok SSR schema mismatch"),
		);
	}

	const item =
		parsed.data.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo
			?.itemStruct;
	if (item) return F.of(item);

	const detail = parsed.data.__DEFAULT_SCOPE__?.["webapp.video-detail"];
	if (detail?.statusCode === 10231) {
		return F.fail(
			extractionError(
				"UPSTREAM_REJECTED",
				detail.statusMsg || "TikTok video is restricted in this region",
				{
					details: {
						upstreamStatus: detail.statusCode,
						proxyCountry: "ua",
					},
				},
			),
		);
	}
	// Only its author can see the video, so no other route will show it.
	if (detail?.statusCode === 10204) {
		return F.fail(
			extractionError(
				"NO_MEDIA",
				detail.statusMsg || "TikTok video is private",
				{ retryable: false },
			),
		);
	}

	return F.fail(extractionError("NO_MEDIA", "no TikTok item struct"));
};

export const imageUrlsOf = (item: SSRItem): string[] =>
	(item.imagePost?.images ?? [])
		.map((image) => image.imageURL?.urlList?.[0])
		.filter((url): url is string => !!url);

const musicOf = (music: SSRItem["music"]): string | undefined => {
	const title = music?.title?.trim();
	const artist = music?.authorName?.trim();
	if (!title) return artist || undefined;
	return artist && !title.includes(artist) ? `${title} — ${artist}` : title;
};

export const captionOf = (item: SSRItem): Caption => {
	const stats = {
		views: item.stats?.playCount ?? item.statsV2?.playCount,
		likes: item.stats?.diggCount ?? item.statsV2?.diggCount,
		comments: item.stats?.commentCount ?? item.statsV2?.commentCount,
	};
	return {
		author: item.author?.uniqueId,
		name: item.author?.nickname?.trim() || undefined,
		verified: item.author?.verified,
		text: item.desc,
		stats: Object.values(stats).some((value) => value !== undefined)
			? stats
			: undefined,
		postedAt: item.createTime || undefined,
		music: musicOf(item.music),
	};
};

export const buildTikTokMediaPlan = (
	item: SSRItem,
	cookies: string,
	route: "page" | "challenge",
): Flow<MediaPlan, ExtractionError> => {
	const caption = captionOf(item);
	const publicHeaders = {
		...HEADERS,
		Referer: "https://www.tiktok.com/",
	};
	const authenticatedHeaders = { ...publicHeaders, Cookie: cookies };
	const imageUrls = imageUrlsOf(item);

	if (imageUrls.length > 0) {
		// Downloaded with the photos: Telegram fetching TikTok's CDN itself can
		// take 20s+ from the server. The card waits for it, so keep it short.
		const audio = item.music?.playUrl
			? {
					source: {
						kind: "download" as const,
						url: item.music.playUrl,
						headers: publicHeaders,
						timeout: AUDIO_TIMEOUT_MS,
						attempts: 2,
					},
					duration: item.music.duration,
					title: item.music.title,
					performer: item.music.authorName,
				}
			: undefined;

		return F.of({
			type: "carousel",
			items: imageUrls.map((url) => ({
				type: "photo" as const,
				source: {
					kind: "download" as const,
					url,
					headers: route === "page" ? authenticatedHeaders : publicHeaders,
				},
			})),
			audio,
			caption,
			maxBytes: config.telegram.maxCarouselBytes,
		});
	}

	const source = videoSourceOf(item);
	if (!source && item.isContentClassified) {
		return F.fail(
			extractionError(
				"AGE_RESTRICTED",
				"TikTok requires login for classified content",
			),
		);
	}
	if (source?.url.includes("kmoat")) {
		// The proxy gets the same protected URL, so retrying through it only adds delay.
		return F.fail(
			extractionError("NO_MEDIA", "TikTok video is kmoat-protected", {
				retryable: false,
			}),
		);
	}
	if (!source) {
		return F.fail(extractionError("NO_MEDIA", "no TikTok video URL"));
	}
	if (source.oversized) {
		return F.fail(extractionError("MEDIA_TOO_LARGE", "FILE_TOO_LARGE"));
	}

	logger.info(
		`[tiktok] rendition ${source.width ?? "?"}x${source.height ?? "?"} ${sizeLabel(source.size)} ${source.bitrate ?? "?"}bps`,
	);

	// Signed CDN URLs (incl. tt_chain_token) are not IP-bound, so the page may
	// come through the residential proxy while the file itself goes direct.
	// TikTok's DataSize is the exact file size, which spares the size probe.
	return F.of({
		type: "video",
		source: {
			kind: "fallback",
			sources: directThenProxy({
				kind: "download",
				url: source.url,
				headers: authenticatedHeaders,
				connections: DOWNLOAD_CONNECTIONS,
				expectedBytes: source.size || undefined,
			}),
		},
		width: source.width,
		height: source.height,
		duration: source.duration,
		caption,
	});
};

const sizeLabel = (bytes: number | undefined): string =>
	bytes === undefined ? "?MB" : `${(bytes / 1024 / 1024).toFixed(2)}MB`;

const TIKTOK_TARGET = strategyFact<TikTokTarget>("tiktok.target");

// /photo/ pages carry no post data; the /video/ page of the same id does.
const pageUrlOf = (url: string): string =>
	url.replace(/\/photo\/(\d+)/, "/video/$1");

export const resolveTikTokTarget = (
	input: TikTokStrategyInput,
	context: StrategyContext,
): Promise<TikTokTarget> =>
	context.resolve(TIKTOK_TARGET, async (signal) => {
		const { url } = input;
		const directId = url.match(POST_ID_PATTERN)?.[1];
		if (directId && POST_URL_PATTERN.test(url)) {
			return { pageUrl: pageUrlOf(url), postId: directId };
		}

		if (!SHORT_URL_PATTERN.test(url)) {
			throw extractionError("NOT_APPLICABLE", "unrecognized TikTok URL");
		}

		const response = await http(url, {
			headers: HEADERS,
			redirect: "manual",
			responseType: "raw",
			signal,
		});
		const location = response.headers.get("location");
		if (!location) {
			throw extractionError("UPSTREAM_REJECTED", "no redirect location");
		}

		const pageUrl = new URL(location, url).toString();
		const mobileId = pageUrl.match(MOBILE_URL_PATTERN)?.[1];
		if (mobileId) {
			return {
				pageUrl: `https://www.tiktok.com/@_/video/${mobileId}`,
				postId: mobileId,
			};
		}

		const postId = pageUrl.match(POST_ID_PATTERN)?.[1];
		if (!postId || !POST_URL_PATTERN.test(pageUrl)) {
			throw extractionError(
				"UPSTREAM_REJECTED",
				"redirect does not contain a TikTok post",
			);
		}

		return { pageUrl: pageUrlOf(pageUrl), postId };
	});

export type TikTokVideoSource = {
	url: string;
	width?: number;
	height?: number;
	duration?: number;
	size?: number;
	bitrate?: number;
	oversized: boolean;
};

const qualityOf = (candidate: {
	width?: number;
	height?: number;
}): number | undefined => {
	if (candidate.width === undefined || candidate.height === undefined) {
		return candidate.width ?? candidate.height;
	}
	return Math.min(candidate.width, candidate.height);
};

const byBitrateDesc = (
	left: { bitrate: number },
	right: { bitrate: number },
): number => right.bitrate - left.bitrate;

const bySizeAsc = (left: { size?: number }, right: { size?: number }): number =>
	(left.size ?? Number.POSITIVE_INFINITY) -
	(right.size ?? Number.POSITIVE_INFINITY);

export const videoSourceOf = (
	item: SSRItem,
	maxBytes = config.telegram.maxFileSize,
): TikTokVideoSource | null => {
	const video = item.video;
	if (!video) return null;

	const variants = (video.bitrateInfo ?? [])
		.map(({ Bitrate, CodecType, PlayAddr }) => ({
			url: PlayAddr?.UrlList?.[0],
			size: PlayAddr?.DataSize,
			bitrate: Bitrate ?? 0,
			codec: CodecType,
			width: PlayAddr?.Width ?? video.width,
			height: PlayAddr?.Height ?? video.height,
		}))
		.filter(
			(candidate): candidate is typeof candidate & { url: string } =>
				!!candidate.url,
		);
	const h264 = variants.filter(({ codec }) => codec?.startsWith("h264"));
	const candidates = h264.length > 0 ? h264 : variants;

	const fitting = candidates
		.filter(({ size }) => size === undefined || size <= maxBytes)
		.sort(byBitrateDesc);
	const withinLatencyBudget = fitting
		.filter(
			(candidate) =>
				candidate.size !== undefined &&
				candidate.size <= config.tiktok.targetFileSize &&
				(qualityOf(candidate) ?? 0) <= config.tiktok.maxQuality,
		)
		.sort(byBitrateDesc);
	const sizedForTelegramFetch = fitting
		.filter(
			(candidate) =>
				candidate.size !== undefined &&
				candidate.size <= config.tiktok.targetFileSize,
		)
		.sort(byBitrateDesc);
	const qualityBound = fitting
		.filter(
			(candidate) =>
				(qualityOf(candidate) ?? Number.POSITIVE_INFINITY) <=
				config.tiktok.maxQuality,
		)
		.sort(bySizeAsc);
	const smallest = [...candidates].sort(bySizeAsc)[0];
	const selected =
		withinLatencyBudget[0] ??
		sizedForTelegramFetch[0] ??
		qualityBound[0] ??
		smallest;

	if (selected) {
		return {
			url: selected.url,
			width: selected.width,
			height: selected.height,
			duration: video.duration,
			size: selected.size,
			bitrate: selected.bitrate,
			oversized: selected.size !== undefined && selected.size > maxBytes,
		};
	}

	return video.playAddr
		? {
				url: video.playAddr,
				width: video.width,
				height: video.height,
				duration: video.duration,
				oversized: false,
			}
		: null;
};

export const videoUrlOf = (item: SSRItem): string | null =>
	videoSourceOf(item)?.url ?? null;

export const solveChallenge = async (
	html: string,
	signal?: AbortSignal,
): Promise<string | null> => {
	const wci = html.match(/id=["']wci["'][^>]*class=["']([^"']*)["']/)?.[1];
	const cs = html.match(/id=["']cs["'][^>]*class=["']([^"']*)["']/)?.[1];
	if (!wci || !cs) return null;

	let data: { v: { a: string; c: string }; d?: string };
	try {
		data = JSON.parse(Buffer.from(cs, "base64").toString()) as typeof data;
	} catch {
		return null;
	}
	const prefix = Buffer.from(data.v.a, "base64");
	const target = Buffer.from(data.v.c, "base64").toString("hex");

	return withCpuAdmission(async () => {
		for (let i = 0; i <= 1_000_000; i++) {
			if (signal?.aborted) return null;
			if (i > 0 && i % 10_000 === 0) await Bun.sleep(0);
			const digest = createHash("sha256")
				.update(prefix)
				.update(String(i))
				.digest("hex");

			if (digest === target) {
				data.d = Buffer.from(String(i)).toString("base64");
				return `${wci}=${Buffer.from(JSON.stringify(data)).toString("base64")}`;
			}
		}

		return null;
	}, signal);
};
