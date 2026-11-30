import { RedisClient } from "bun";
import { z } from "zod";
import { env } from "config";
import type { Caption } from "extractors/types";
import { logger } from "./logger";

// Every Caption field is listed, so a repeat send from the cache shows the same
// card as the first one. A new Caption field fails to compile until added here.
const CaptionSchema = z.object({
	source: z
		.enum([
			"instagram",
			"youtube",
			"tiktok",
			"threads",
			"twitter",
			"reddit",
			"youtube-music",
			"spotify",
			"soundcloud",
		])
		.optional(),
	author: z.string().optional(),
	name: z.string().optional(),
	verified: z.boolean().optional(),
	text: z.string().optional(),
	title: z.string().optional(),
	flair: z.string().optional(),
	community: z.string().optional(),
	stats: z
		.object({
			views: z.number().optional(),
			likes: z.number().optional(),
			comments: z.number().optional(),
			score: z.number().optional(),
		})
		.optional(),
	postedAt: z.number().optional(),
	music: z.string().optional(),
	replyTo: z.string().optional(),
	quote: z
		.object({ author: z.string().optional(), text: z.string() })
		.optional(),
	sensitive: z.boolean().optional(),
} satisfies Record<keyof Caption, z.ZodType>);

const CachedMediaSchema = z.object({
	fileId: z.string().min(1),
	type: z.enum(["video", "photo", "audio"]).optional(),
	width: z.number().finite().nonnegative().optional(),
	height: z.number().finite().nonnegative().optional(),
	duration: z.number().finite().nonnegative().optional(),
	title: z.string().optional(),
	performer: z.string().optional(),
	// A malformed caption costs the card its text, not the cached file.
	caption: CaptionSchema.optional().catch(undefined),
});

export type CachedMedia = z.infer<typeof CachedMediaSchema>;

const TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const KEY_PREFIX = "mirai:media:";
const CACHE_DEADLINE_MS = 100;
const CIRCUIT_BREAK_MS = 5_000;
let bypassUntil = 0;

const createRedisClient = (): RedisClient | null => {
	if (!env.REDIS_URL) return null;

	try {
		const instance = new RedisClient(env.REDIS_URL);

		instance.onconnect = () => logger.info("[cache] redis connected");
		instance.onclose = (error) => {
			if (error) logger.warn(`[cache] redis closed: ${error.message}`);
		};

		return instance;
	} catch (error) {
		logger.warn(
			`[cache] redis init failed: ${error instanceof Error ? error.message : String(error)}`,
		);
		return null;
	}
};

const client = createRedisClient();

export const normalizeUrl = (url: string): string => {
	try {
		const parsed = new URL(url);
		const host = parsed.host.toLowerCase().replace(/^(?:www|m|mobile)\./, "");
		let path = parsed.pathname.replace(/\/+$/, "");
		const ig = path.match(/^\/(?:reel|reels|p|tv)\/([\w-]+)/);
		if (host === "instagram.com" && ig) path = `/p/${ig[1]}`;
		// A YouTube watch link names its video in the query, the one parameter
		// that is not tracking.
		const video = parsed.searchParams.get("v");
		if (path === "/watch" && video) return `${host}${path}?v=${video}`;
		return `${host}${path}`;
	} catch {
		return url;
	}
};

const keyFor = (url: string): string => `${KEY_PREFIX}${normalizeUrl(url)}`;

const cacheOperation = async <T>(operation: Promise<T>): Promise<T> => {
	let timeoutId: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			operation,
			new Promise<never>((_, reject) => {
				timeoutId = setTimeout(
					() => reject(new Error("cache deadline exceeded")),
					CACHE_DEADLINE_MS,
				);
			}),
		]);
	} finally {
		if (timeoutId) clearTimeout(timeoutId);
	}
};

export const parseCachedMedia = (raw: string): CachedMedia | null => {
	try {
		return CachedMediaSchema.safeParse(JSON.parse(raw)).data ?? null;
	} catch {
		return null;
	}
};

const tripCircuit = (): void => {
	bypassUntil = Date.now() + CIRCUIT_BREAK_MS;
};

export const getCachedMedia = async (
	url: string,
): Promise<CachedMedia | null> => {
	if (!client) return null;
	if (Date.now() < bypassUntil) return null;
	const key = keyFor(url);
	try {
		const raw = await cacheOperation(client.get(key));
		if (!raw) return null;
		const cached = parseCachedMedia(raw);
		if (cached) return cached;

		logger.warn(`[cache] discarded invalid entry ${normalizeUrl(url)}`);
		await cacheOperation(client.del(key));
		return null;
	} catch (error) {
		tripCircuit();
		logger.warn(
			`[cache] get failed: ${error instanceof Error ? error.message : String(error)}`,
		);
		return null;
	}
};

export const setCachedMedia = async (
	url: string,
	media: CachedMedia,
): Promise<void> => {
	if (!client) return;
	if (Date.now() < bypassUntil) return;

	try {
		await cacheOperation(
			client.set(keyFor(url), JSON.stringify(media), "EX", TTL_SECONDS),
		);
	} catch (error) {
		tripCircuit();
		logger.warn(
			`[cache] set failed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
};

export const deleteCachedMedia = async (url: string): Promise<void> => {
	if (!client) return;
	try {
		await cacheOperation(client.del(keyFor(url)));
	} catch (error) {
		tripCircuit();
		logger.warn(
			`[cache] delete failed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
};

export type Failure = {
	platform: string;
	url: string;
	code: string;
	message: string;
};

const FAILURES_KEY = "mirai:failures";
const FAILURES_KEPT = 1_000;

// Redis outlives deploys, unlike container logs:
// docker compose exec redis redis-cli LRANGE mirai:failures 0 49
export const recordFailure = async (failure: Failure): Promise<void> => {
	if (!client) return;
	if (Date.now() < bypassUntil) return;

	const entry = JSON.stringify({ at: new Date().toISOString(), ...failure });
	try {
		await cacheOperation(client.lpush(FAILURES_KEY, entry));
		await cacheOperation(client.ltrim(FAILURES_KEY, 0, FAILURES_KEPT - 1));
	} catch (error) {
		tripCircuit();
		logger.warn(
			`[cache] failure log failed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
};

export const closeCache = (): void => client?.close();
