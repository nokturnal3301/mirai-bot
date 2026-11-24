import type {
	RedditImage,
	RedditPost,
	RedditRendition,
	RedditVideo,
} from "extractors/reddit/types";

import { config } from "config";
import { HEADERS } from "extractors/reddit/constants";
import { RedditPackagedMediaSchema } from "extractors/reddit/schemas";
import {
	cookiePairs,
	decodeHtmlEntities,
	extractionError,
	http,
	logger,
} from "lib";

const POST_PATTERN = /reddit\.com\/(?:r\/[\w]+\/)?comments\/([\w]+)/;
const SHORT_PATTERN = /redd\.it\/([\w]+)/;
const SHARE_PATTERN = /reddit\.com\/r\/[\w]+\/s\/([\w]+)/;
const VREDD_PATTERN = /v\.redd\.it\/([\w]+)/;
const IREDD_PATTERN = /i\.redd\.it\/([\w]+)\./;

const CHALLENGE_PATTERN = /await\(async e=>e\+e\)\("([a-f0-9]+)"\)/;
const TOKEN_PATTERN = /name="jsc_token" value="([a-f0-9]+)"/;
const ORIGIN = "https://www.reddit.com";
const CHALLENGE_TARGET = `${ORIGIN}/r/popular/`;
const COOKIE_TTL_MS = 30 * 60 * 1000;

type CookieJar = { cookies: string; expiresAt: number };

let jar: CookieJar | null = null;
let pending: Promise<string> | null = null;

const dedupCookies = (raw: string[]): string => {
	const seen = new Map<string, string>();
	for (const c of raw) {
		const [name, ...rest] = c.split("=");
		if (name) seen.set(name, rest.join("="));
	}
	return Array.from(seen, ([k, v]) => `${k}=${v}`).join("; ");
};

const solveChallenge = async (): Promise<string> => {
	logger.info("[reddit] solving js challenge");

	const r1 = await http(CHALLENGE_TARGET, {
		headers: HEADERS,
		responseType: "textWithHeaders",
		proxy: true,
	});

	const html = r1.body;
	const challenge = html.match(CHALLENGE_PATTERN)?.[1];
	const token = html.match(TOKEN_PATTERN)?.[1];

	if (!challenge || !token) {
		throw extractionError(
			"UPSTREAM_REJECTED",
			"no JS challenge in Reddit response",
		);
	}

	const cookies1 = cookiePairs(r1.headers);
	const url = `${CHALLENGE_TARGET}?solution=${challenge}${challenge}&js_challenge=1&jsc_token=${token}&jsc_orig_r=`;

	const r2 = await http(url, {
		headers: { ...HEADERS, Cookie: dedupCookies(cookies1) },
		responseType: "raw",
		proxy: true,
	});

	const cookies2 = cookiePairs(r2.headers);
	const combined = dedupCookies([...cookies1, ...cookies2]);

	logger.info(
		`[reddit] challenge solved (${[...cookies1, ...cookies2].length} cookies)`,
	);

	return combined;
};

export const getRedditCookies = async (): Promise<string> => {
	const now = Date.now();
	if (jar && jar.expiresAt > now) return jar.cookies;
	if (pending) return pending;

	pending = solveChallenge()
		.then((cookies) => {
			jar = { cookies, expiresAt: Date.now() + COOKIE_TTL_MS };
			return cookies;
		})
		.finally(() => {
			pending = null;
		});

	return pending;
};

export const invalidateRedditCookies = (): void => {
	jar = null;
};

// What Reddit serves in place of a page to a visitor without its cookies.
export const isRedditChallenge = (html: string): boolean =>
	CHALLENGE_PATTERN.test(html);

export const extractPostId = (url: string): string | null =>
	url.match(POST_PATTERN)?.[1] ?? null;

export const extractShortId = (url: string): string | null =>
	url.match(SHORT_PATTERN)?.[1] ?? null;

export const extractShareId = (url: string): string | null =>
	url.match(SHARE_PATTERN)?.[1] ?? null;

export const extractVReddId = (url: string): string | null =>
	url.match(VREDD_PATTERN)?.[1] ?? null;

export const extractIReddId = (url: string): string | null =>
	url.match(IREDD_PATTERN)?.[1] ?? null;

export const isNativeMediaUrl = (url: string): boolean =>
	/^https?:\/\/(?:i|v)\.redd\.it\//.test(url) ||
	/^https?:\/\/(?:www\.)?reddit\.com\/gallery\//.test(url) ||
	/^https?:\/\/(?:www\.)?reddit\.com\/media\?/.test(url);

// Where the page of a post is read. The cookies are good for www.reddit.com
// alone, and an address that stops at the post's id serves a page without the
// post, while /comments/ sends the same id on to its full address.
export const pageUrlOf = (url: string): string => {
	const { pathname } = new URL(url);
	const [, id, rest] =
		pathname.match(/^\/(?:r\/\w+\/)?comments\/(\w+)\/?(.*)$/) ?? [];
	return id && !rest
		? `${ORIGIN}/comments/${id}/`
		: `${ORIGIN}${pathname.replace(/\/?$/, "/")}`;
};

const POST_TAG = /<shreddit-post\s[^>]*>/;
const PLAYER_TAG = /<shreddit-player\s[^>]*>/;
const FLAIR = /<shreddit-post-flair\s[^>]*>([\s\S]*?)<\/shreddit-post-flair>/;
const BODY_TAG = /<div\s[^>]*property="schema:articleBody"[^>]*>/;
const GALLERY_PAGE = /<li\s+slot="page-\d+"/;
const ORIGINAL_IMAGE =
	/<zoomable-img[^>]*>\s*<img\s[^>]*?\ssrc="(https:\/\/i\.redd\.it\/[^"]+)"/;
const IMAGE_SIZE = /<img\s[^>]*?\swidth="(\d+)"\s+height="(\d+)"/g;
const IMAGE_URL = /^https?:\/\/i\.redd\.it\/|\.(?:jpe?g|png|gif|webp)(?:\?|$)/i;
const BLOCK_END = /<\/(?:p|div|h[1-6]|blockquote|pre|ul|ol|table)>/g;

const attributeOf = (tag: string, name: string): string | undefined => {
	const value = tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
	return (value && decodeHtmlEntities(value).trim()) || undefined;
};

// Attributes that stand alone, like `nsfw`. Values go first: a title may hold
// the same word.
const flagsOf = (tag: string): Set<string> =>
	new Set(tag.replace(/[\w-]+="[^"]*"/g, " ").match(/[\w-]+/g));

const numberOf = (value?: string): number | undefined => {
	const parsed = Number(value);
	return value && Number.isFinite(parsed) ? parsed : undefined;
};

const jsonOf = (value?: string): unknown => {
	try {
		return value ? JSON.parse(value) : undefined;
	} catch {
		return undefined;
	}
};

// A link says where it leads unless its text already is the address, or it
// stays inside Reddit.
const linkText = (_: string, href: string, label: string): string => {
	const text = label.replace(/<[^>]+>/g, "").trim();
	if (!text) return href;
	return /^https?:\/\//.test(href) && !/^https?:\/\//.test(text)
		? `${text} (${href})`
		: text;
};

// Markup as plain text: paragraphs a blank line apart, list items marked.
const textOf = (html: string): string =>
	decodeHtmlEntities(
		html
			.replace(
				/<pre[^>]*>([\s\S]*?)<\/pre>/g,
				(_, code: string) => `${code.replace(/\n/g, "<br>")}</pre>`,
			)
			.replace(/\s+/g, " ")
			.replace(/<li[^>]*>\s*<p[^>]*>/g, "<li>")
			.replace(/<\/p>\s*<\/li>/g, "</li>")
			.replace(/<ol[^>]*>(.*?)<\/ol>/g, (_, items: string) => {
				let index = 0;
				return `${items.replace(/<li[^>]*>/g, () => `<br>${++index}. `)}</ol>`;
			})
			.replace(/<li[^>]*>/g, "<br>• ")
			.replace(/<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)<\/a>/g, linkText)
			.replace(/<br\s*\/?>/g, "\n")
			.replace(BLOCK_END, "\n\n")
			.replace(/<[^>]+>/g, ""),
	)
		.replace(/ {2,}/g, " ")
		.replace(/ ?\n ?/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

// The body is one <div>; the rest of its slot is the page's own buttons.
const bodyOf = (block: string): string | undefined => {
	const open = block.match(BODY_TAG);
	if (!open || open.index === undefined) return undefined;

	const start = open.index + open[0].length;
	let depth = 1;
	for (const tag of block.slice(start).matchAll(/<(\/?)div\b/g)) {
		depth += tag[1] ? -1 : 1;
		if (depth === 0) {
			return textOf(block.slice(start, start + tag.index)) || undefined;
		}
	}
	return undefined;
};

// Every picture of a post in full size. The page draws a scaled preview that
// carries the size, and keeps the original for its zoom view.
const imagesOf = (block: string): RedditImage[] =>
	block.split(GALLERY_PAGE).flatMap((page) => {
		const original = page.match(ORIGINAL_IMAGE);
		if (!original?.[1] || original.index === undefined) return [];
		const size = [...page.slice(0, original.index).matchAll(IMAGE_SIZE)].at(-1);
		return [
			{
				url: original[1],
				width: numberOf(size?.[1]),
				height: numberOf(size?.[2]),
			},
		];
	});

const videoOf = (block: string): RedditVideo | undefined => {
	const player = block.match(PLAYER_TAG)?.[0];
	if (!player) return undefined;

	const packaged = RedditPackagedMediaSchema.safeParse(
		jsonOf(attributeOf(player, "packaged-media-json")),
	).data?.playbackMp4s;
	const renditions = (packaged?.permutations ?? []).map(({ source }) => ({
		url: source.url,
		width: source.dimensions?.width,
		height: source.dimensions?.height,
		bitrate: source.bitrateBps,
	}));
	if (renditions.length > 0) {
		return { duration: packaged?.duration, renditions };
	}

	// A GIF is played from an MP4 made of it.
	const src = attributeOf(player, "src");
	return src && flagsOf(player).has("gif") && /format=mp4|\.mp4/.test(src)
		? { renditions: [{ url: src }] }
		: undefined;
};

export const parseRedditPost = (html: string): RedditPost | null => {
	const tag = html.match(POST_TAG);
	if (!tag || tag.index === undefined) return null;

	const end = html.indexOf("</shreddit-post>", tag.index);
	const block = html.slice(tag.index, end < 0 ? undefined : end);
	const attribute = (name: string) => attributeOf(tag[0], name);
	const flags = flagsOf(tag[0]);
	const href = attribute("content-href");
	const url =
		href && URL.canParse(href, ORIGIN)
			? new URL(href, ORIGIN).toString()
			: undefined;
	const author = attribute("author");
	const postedAt = Date.parse(attribute("created-timestamp") ?? "");
	const images = imagesOf(block);

	return {
		title: attribute("post-title"),
		author: author === "[deleted]" ? undefined : author,
		community: attribute("subreddit-name"),
		flair: textOf(block.match(FLAIR)?.[1] ?? "") || undefined,
		text: bodyOf(block),
		score: numberOf(attribute("score")),
		comments: numberOf(attribute("comment-count")),
		postedAt: Number.isFinite(postedAt)
			? Math.floor(postedAt / 1000)
			: undefined,
		sensitive: flags.has("nsfw") || flags.has("spoiler") || undefined,
		url,
		images:
			images.length === 0 && url && IMAGE_URL.test(url) ? [{ url }] : images,
		video: videoOf(block),
	};
};

// The best file that fits into a Telegram upload, or the smallest when none
// is known to fit.
export const renditionOf = (
	{ duration, renditions }: RedditVideo,
	maxBytes = config.telegram.maxFileSize,
): RedditRendition | undefined => {
	const ascending = [...renditions].sort(
		(left, right) => (left.bitrate ?? 0) - (right.bitrate ?? 0),
	);
	return (
		ascending.findLast(
			({ bitrate }) =>
				!bitrate || !duration || (bitrate / 8) * duration <= maxBytes,
		) ?? ascending[0]
	);
};
