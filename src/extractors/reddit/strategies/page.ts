import type { ExtractionError, Flow, StrategyContext } from "lib";
import type { Caption } from "extractors/types";
import type { MediaPlan } from "extractors/media";
import type { RedditPost, RedditVideo } from "extractors/reddit/types";

import {
	extractionError,
	F,
	chain,
	defineStrategy,
	http,
	HttpStatusError,
	logger,
} from "lib";
import { directThenProxy } from "extractors/media";
import {
	DOWNLOAD_CONNECTIONS,
	HEADERS,
	IMAGE_HEADERS,
	VIDEO_HEADERS,
} from "extractors/reddit/constants";
import { vredd } from "extractors/reddit/strategies/vredd";
import {
	extractPostId,
	extractShareId,
	extractShortId,
	extractVReddId,
	getRedditCookies,
	invalidateRedditCookies,
	isNativeMediaUrl,
	isRedditChallenge,
	pageUrlOf,
	parseRedditPost,
	renditionOf,
} from "extractors/reddit/utils";

const dash = vredd.with({ kind: "direct", cost: "cheap" });

const headersWithCookies = async () => ({
	...HEADERS,
	Cookie: await getRedditCookies(),
});

const resolveUrl = async (
	url: string,
): Promise<Flow<string, ExtractionError>> => {
	if (extractPostId(url)) return F.of(url);

	if (extractShortId(url) || extractShareId(url)) {
		const response = await http(url, {
			headers: await headersWithCookies(),
			redirect: "manual",
			responseType: "raw",
			proxy: true,
		});
		const location = response.headers.get("location");
		if (location) return F.of(new URL(location, url).toString());
		return F.fail(
			extractionError("UPSTREAM_REJECTED", "could not resolve short URL"),
		);
	}

	return F.fail(extractionError("NOT_APPLICABLE", "not a Reddit post URL"));
};

const fetchPage = async (url: string): Promise<string> =>
	http(url, {
		headers: await headersWithCookies(),
		responseType: "text",
		proxy: true,
	});

const isRefusal = (error: unknown): boolean =>
	error instanceof HttpStatusError &&
	(error.status === 401 || error.status === 403);

// Reddit answers stale cookies with a refusal or with its challenge again.
const fetchPost = async (
	url: string,
): Promise<Flow<RedditPost, ExtractionError>> => {
	const pageUrl = pageUrlOf(url);
	let html = await fetchPage(pageUrl).catch((error: unknown) => {
		if (isRefusal(error)) return null;
		throw error;
	});
	if (html === null || isRedditChallenge(html)) {
		logger.warn("[reddit/page] cookies refused, solving the challenge again");
		invalidateRedditCookies();
		html = await fetchPage(pageUrl);
	}

	return F.failIfNull(
		extractionError("NO_MEDIA", "no post in Reddit page"),
		parseRedditPost(html),
	);
};

export const captionOf = (post: RedditPost, text = post.text): Caption => ({
	author: post.author,
	text,
	title: post.title,
	flair: post.flair,
	community: post.community,
	stats:
		post.score !== undefined || post.comments !== undefined
			? { score: post.score, comments: post.comments }
			: undefined,
	postedAt: post.postedAt,
	sensitive: post.sensitive,
});

const buildGalleryPlan = (post: RedditPost): Flow<MediaPlan, ExtractionError> =>
	F.of({
		type: "carousel",
		items: post.images.map(({ url, width, height }) => ({
			type: "photo",
			source: { kind: "download", url, headers: IMAGE_HEADERS },
			width,
			height,
		})),
		caption: captionOf(post),
	});

const buildImagePlan = (post: RedditPost): Flow<MediaPlan, ExtractionError> => {
	const [image] = post.images;
	if (!image) return F.fail(extractionError("NO_MEDIA", "no Reddit image URL"));

	return F.of({
		type: "photo",
		source: { kind: "download", url: image.url, headers: IMAGE_HEADERS },
		width: image.width,
		height: image.height,
		caption: captionOf(post),
	});
};

const buildVideoPlan = (
	post: RedditPost,
	video: RedditVideo,
): Flow<MediaPlan, ExtractionError> => {
	const rendition = renditionOf(video);
	if (!rendition) {
		return F.fail(extractionError("NO_MEDIA", "no Reddit video file"));
	}

	logger.info(
		`[reddit/page] ${rendition.width ?? "?"}x${rendition.height ?? "?"} ${rendition.bitrate ? `${(rendition.bitrate / 1000).toFixed(0)}kbps` : "?kbps"}`,
	);
	return F.of({
		type: "video",
		source: {
			kind: "fallback",
			sources: directThenProxy({
				kind: "download",
				url: rendition.url,
				headers: VIDEO_HEADERS,
				connections: DOWNLOAD_CONNECTIONS,
			}),
		},
		width: rendition.width,
		height: rendition.height,
		duration: video.duration,
		caption: captionOf(post),
	});
};

// A video the page offers no whole file for is still in its DASH manifest.
const buildDashPlan = async (
	post: RedditPost,
	url: string,
	context: StrategyContext,
): Promise<Flow<MediaPlan, ExtractionError>> => {
	const plan = await dash.execute(url, context);
	return plan._tag === "Continue" && plan.value.type === "video"
		? F.of({ ...plan.value, caption: captionOf(post) })
		: plan;
};

const buildTextPost = (post: RedditPost): Flow<MediaPlan, ExtractionError> => {
	const externalUrl =
		post.url &&
		!isNativeMediaUrl(post.url) &&
		!/reddit\.com\/r\//.test(post.url)
			? post.url
			: undefined;

	const text = [post.text, externalUrl].filter(Boolean).join("\n\n");
	const caption = captionOf(post, text || undefined);
	if (!caption.text && !caption.title) return F.stop();

	return F.of({ type: "text", caption });
};

const buildPlan = async (
	post: RedditPost,
	context: StrategyContext,
): Promise<Flow<MediaPlan, ExtractionError>> => {
	if (post.images.length > 1) return buildGalleryPlan(post);
	if (post.video) return buildVideoPlan(post, post.video);
	if (post.images.length === 1) return buildImagePlan(post);
	if (post.url && extractVReddId(post.url)) {
		return buildDashPlan(post, post.url, context);
	}

	logger.info("[reddit/page] text post");
	return buildTextPost(post);
};

export const page = defineStrategy(
	"page",
	(
		url: string,
		context: StrategyContext,
	): Promise<Flow<MediaPlan, ExtractionError>> =>
		chain(F.of(url))
			.pipe(resolveUrl)
			.pipe(fetchPost)
			.pipe((post) => buildPlan(post, context))
			.run(),
);
