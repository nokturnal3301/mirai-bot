import { describe, test, expect, spyOn } from "bun:test";
import { tiktok } from "extractors/tiktok/extractor";
import { solveChallenge } from "extractors/tiktok/utils";
import { SSRItemSchema } from "extractors/tiktok/schemas";
import { videoSourceOf } from "extractors/tiktok/utils";
import {
	buildTikTokMediaPlan,
	captionOf,
	imageUrlsOf,
	parseTikTokItem,
	videoUrlOf,
} from "extractors/tiktok/utils";
import { DOWNLOAD_CONNECTIONS } from "extractors/tiktok/constants";
import { web } from "extractors/tiktok/strategies/web";
import { execute, sequence } from "lib";

const buildChallengeHtml = (wci: string, cs: string) =>
	`<div id="wci" class="${wci}"></div><div id="cs" class="${cs}"></div>`;

describe("tiktok", () => {
	describe("parseTikTokItem", () => {
		test("requests a Ukrainian proxy for cross-border posts", () => {
			const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(
				{
					__DEFAULT_SCOPE__: {
						"webapp.video-detail": {
							statusCode: 10231,
							statusMsg: "cross_border_violation",
						},
					},
				},
			)}</script>`;

			expect(parseTikTokItem(html)).toEqual({
				_tag: "Fail",
				error: {
					code: "UPSTREAM_REJECTED",
					message: "cross_border_violation",
					retryable: true,
					terminal: false,
					details: { upstreamStatus: 10231, proxyCountry: "ua" },
				},
			});
		});

		test("does not retry a video that only its author can see", () => {
			const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify(
				{
					__DEFAULT_SCOPE__: {
						"webapp.video-detail": {
							statusCode: 10204,
							statusMsg: "status_self_see",
						},
					},
				},
			)}</script>`;

			expect(parseTikTokItem(html)).toEqual({
				_tag: "Fail",
				error: {
					code: "NO_MEDIA",
					message: "status_self_see",
					retryable: false,
					terminal: false,
				},
			});
		});
	});

	describe("solveChallenge", () => {
		test("solves a valid challenge", async () => {
			const cs =
				"eyJ2Ijp7ImEiOiJkR1Z6ZEhCeVpXWnBlQT09IiwiYyI6Im1xVzRRTW9BV0ZHYTVaVExObmpsZWFFdTV4YWxNM2huaHIvZjhBdUpHc0E9In19";
			const html = buildChallengeHtml("_wafchallengeid", cs);

			const result = await solveChallenge(html);

			expect(result).not.toBeNull();
			expect(result).toStartWith("_wafchallengeid=");
		});

		test("solution contains valid base64 JSON with answer", async () => {
			const cs =
				"eyJ2Ijp7ImEiOiJkR1Z6ZEhCeVpXWnBlQT09IiwiYyI6Im1xVzRRTW9BV0ZHYTVaVExObmpsZWFFdTV4YWxNM2huaHIvZjhBdUpHc0E9In19";
			const html = buildChallengeHtml("_wafchallengeid", cs);

			const result = (await solveChallenge(html)) as string;
			const cookieValue = result.split("=").slice(1).join("=");
			const decoded = JSON.parse(Buffer.from(cookieValue, "base64").toString());

			expect(decoded.d).toBeDefined();
			expect(Buffer.from(decoded.d, "base64").toString()).toBe("42");
		});

		test("returns null for missing wci element", async () => {
			const html = '<div id="cs" class="abc"></div>';
			expect(await solveChallenge(html)).toBeNull();
		});

		test("returns null for missing cs element", async () => {
			const html = '<div id="wci" class="cookie_name"></div>';
			expect(await solveChallenge(html)).toBeNull();
		});

		test("returns null for empty html", async () => {
			expect(await solveChallenge("")).toBeNull();
		});
	});

	describe("match", () => {
		test("matches tiktok.com URLs", () => {
			expect(tiktok.match("https://tiktok.com/@user/video/123")).toBe(true);
		});

		test("matches vm.tiktok.com URLs", () => {
			expect(tiktok.match("https://vm.tiktok.com/ABC123")).toBe(true);
		});

		test("matches vt.tiktok.com URLs", () => {
			expect(tiktok.match("https://vt.tiktok.com/ABC123")).toBe(true);
		});

		test("matches tiktok.com/t/ share links", () => {
			expect(tiktok.match("https://www.tiktok.com/t/ZTRabc123/")).toBe(true);
			expect(tiktok.match("https://tiktok.com/t/ZTRabc123")).toBe(true);
		});

		test("does not match other domains", () => {
			expect(tiktok.match("https://instagram.com/p/abc")).toBe(false);
		});

		test("does not match youtube URLs", () => {
			expect(tiktok.match("https://youtube.com/watch?v=abc")).toBe(false);
		});
	});

	describe("imageUrlsOf", () => {
		test("returns urls for imagePost.images", () => {
			const item = SSRItemSchema.parse({
				imagePost: {
					images: [
						{
							imageURL: {
								urlList: ["https://cdn/1.jpg", "https://cdn/1b.jpg"],
							},
						},
						{ imageURL: { urlList: ["https://cdn/2.jpg"] } },
					],
				},
			});
			expect(imageUrlsOf(item)).toEqual([
				"https://cdn/1.jpg",
				"https://cdn/2.jpg",
			]);
		});

		test("returns empty array when no imagePost", () => {
			const item = SSRItemSchema.parse({});
			expect(imageUrlsOf(item)).toEqual([]);
		});

		test("filters out images with empty urlList", () => {
			const item = SSRItemSchema.parse({
				imagePost: {
					images: [
						{ imageURL: { urlList: [] } },
						{ imageURL: { urlList: ["https://cdn/2.jpg"] } },
					],
				},
			});
			expect(imageUrlsOf(item)).toEqual(["https://cdn/2.jpg"]);
		});
	});

	describe("videoUrlOf", () => {
		test("prefers bitrateInfo PlayAddr URL", () => {
			const item = SSRItemSchema.parse({
				video: {
					bitrateInfo: [{ PlayAddr: { UrlList: ["https://cdn/hi.mp4"] } }],
					playAddr: "https://cdn/fallback.mp4",
				},
			});
			expect(videoUrlOf(item)).toBe("https://cdn/hi.mp4");
		});

		test("falls back to playAddr when no bitrateInfo", () => {
			const item = SSRItemSchema.parse({
				video: { playAddr: "https://cdn/v.mp4" },
			});
			expect(videoUrlOf(item)).toBe("https://cdn/v.mp4");
		});

		test("returns null when video missing", () => {
			const item = SSRItemSchema.parse({});
			expect(videoUrlOf(item)).toBeNull();
		});

		test("returns null when bitrateInfo and playAddr both empty", () => {
			const item = SSRItemSchema.parse({
				video: { bitrateInfo: [] },
			});
			expect(videoUrlOf(item)).toBeNull();
		});
	});

	describe("videoSourceOf", () => {
		test("prefers a muxed H.264 rendition over video-only HEVC", () => {
			const item = SSRItemSchema.parse({
				video: {
					bitrateInfo: [
						{
							Bitrate: 700_000,
							CodecType: "h265_hvc1",
							PlayAddr: {
								UrlList: ["https://cdn.test/video-only.mp4"],
								DataSize: 7 * 1024 * 1024,
							},
						},
						{
							Bitrate: 400_000,
							CodecType: "h264",
							PlayAddr: {
								UrlList: ["https://cdn.test/muxed.mp4"],
								DataSize: 9 * 1024 * 1024,
							},
						},
					],
				},
			});

			expect(videoSourceOf(item)?.url).toBe("https://cdn.test/muxed.mp4");
		});

		test("prefers a fast rendition over the largest fitting variant", () => {
			const item = SSRItemSchema.parse({
				video: {
					width: 1080,
					height: 1920,
					bitrateInfo: [
						{
							Bitrate: 4_000_000,
							PlayAddr: {
								UrlList: ["https://cdn.test/1080.mp4"],
								DataSize: 30 * 1024 * 1024,
								Width: 1080,
								Height: 1920,
							},
						},
						{
							Bitrate: 1_000_000,
							PlayAddr: {
								UrlList: ["https://cdn.test/576.mp4"],
								DataSize: 12 * 1024 * 1024,
								Width: 576,
								Height: 1024,
							},
						},
					],
				},
			});

			expect(videoSourceOf(item)).toMatchObject({
				url: "https://cdn.test/576.mp4",
				width: 576,
				height: 1024,
				size: 12 * 1024 * 1024,
				oversized: false,
			});
		});

		test("normalizes numeric strings from TikTok SSR payloads", () => {
			const item = SSRItemSchema.parse({
				video: {
					width: "1080",
					height: "1920",
					duration: "15",
					bitrateInfo: [
						{
							Bitrate: "1000000",
							PlayAddr: {
								UrlList: ["https://cdn.test/video.mp4"],
								DataSize: "123456",
								Width: "1080",
								Height: "1920",
							},
						},
					],
				},
			});

			expect(item.video).toMatchObject({
				width: 1080,
				height: 1920,
				duration: 15,
				bitrateInfo: [
					{
						Bitrate: 1_000_000,
						PlayAddr: {
							DataSize: 123_456,
							Width: 1080,
							Height: 1920,
						},
					},
				],
			});
		});

		test("rejects non-numeric size strings", () => {
			const result = SSRItemSchema.safeParse({
				video: {
					bitrateInfo: [{ PlayAddr: { DataSize: "unknown" } }],
				},
			});

			expect(result.success).toBe(false);
		});

		test("skips a high-bitrate variant whose declared size exceeds the limit", () => {
			const item = SSRItemSchema.parse({
				video: {
					width: 1080,
					height: 1920,
					bitrateInfo: [
						{
							Bitrate: 5_000_000,
							PlayAddr: {
								UrlList: ["https://cdn.test/high.mp4"],
								DataSize: 100,
							},
						},
						{
							Bitrate: 1_000_000,
							PlayAddr: {
								UrlList: ["https://cdn.test/fitting.mp4"],
								DataSize: 40,
							},
						},
					],
				},
			});

			expect(videoSourceOf(item, 50)).toMatchObject({
				url: "https://cdn.test/fitting.mp4",
				oversized: false,
			});
		});

		test("marks the smallest variant when every declared size is too large", () => {
			const item = SSRItemSchema.parse({
				video: {
					bitrateInfo: [
						{
							PlayAddr: {
								UrlList: ["https://cdn.test/100.mp4"],
								DataSize: 100,
							},
						},
						{
							PlayAddr: {
								UrlList: ["https://cdn.test/80.mp4"],
								DataSize: 80,
							},
						},
					],
				},
			});

			expect(videoSourceOf(item, 50)).toMatchObject({
				url: "https://cdn.test/80.mp4",
				oversized: true,
			});
		});
	});

	describe("web strategy", () => {
		test("loads photo posts through their /video/ page, which carries the data", async () => {
			const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
				new Response("<html></html>"),
			);
			try {
				await execute({
					tag: "tiktok-test",
					input: {
						url: "https://www.tiktok.com/@user/photo/7710083543078194452",
					},
					plan: sequence([web.with({ kind: "direct", cost: "cheap" })]),
				}).run();

				const [input] = fetchSpy.mock.calls[0] ?? [];
				expect(String(input instanceof Request ? input.url : input)).toBe(
					"https://www.tiktok.com/@user/video/7710083543078194452",
				);
			} finally {
				fetchSpy.mockRestore();
			}
		});

		test("follows the redirect of a tiktok.com/t/ share link", async () => {
			const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
				input: string | URL | Request,
			) =>
				String(input instanceof Request ? input.url : input).includes("/t/")
					? new Response(null, {
							status: 301,
							headers: {
								location:
									"https://www.tiktok.com/@user/video/7710083543078194452?_r=1",
							},
						})
					: new Response("<html></html>")) as typeof fetch);
			try {
				await execute({
					tag: "tiktok-test",
					input: { url: "https://www.tiktok.com/t/ZTRabc123/" },
					plan: sequence([web.with({ kind: "direct", cost: "cheap" })]),
				}).run();

				const urls = fetchSpy.mock.calls.map(([input]) =>
					String(input instanceof Request ? input.url : input),
				);
				expect(urls).toEqual([
					"https://www.tiktok.com/t/ZTRabc123/",
					"https://www.tiktok.com/@user/video/7710083543078194452?_r=1",
				]);
			} finally {
				fetchSpy.mockRestore();
			}
		});

		test("reads the post from a short link that leads to m.tiktok.com", async () => {
			const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
				input: string | URL | Request,
			) =>
				String(input instanceof Request ? input.url : input).includes("vt.")
					? new Response(null, {
							status: 301,
							headers: {
								location:
									"https://m.tiktok.com/v/7709380253528902942.html?_r=1",
							},
						})
					: new Response("<html></html>")) as typeof fetch);
			try {
				await execute({
					tag: "tiktok-test",
					input: { url: "https://vt.tiktok.com/ZSsJ4eCP2/" },
					plan: sequence([web.with({ kind: "direct", cost: "cheap" })]),
				}).run();

				const urls = fetchSpy.mock.calls.map(([input]) =>
					String(input instanceof Request ? input.url : input),
				);
				expect(urls).toEqual([
					"https://vt.tiktok.com/ZSsJ4eCP2/",
					"https://www.tiktok.com/@_/video/7709380253528902942",
				]);
			} finally {
				fetchSpy.mockRestore();
			}
		});
	});

	describe("buildTikTokMediaPlan", () => {
		test("does not retry content that TikTok requires login to view", () => {
			const item = SSRItemSchema.parse({
				isContentClassified: true,
				video: {},
			});

			const flow = buildTikTokMediaPlan(item, "", "page");
			expect(flow).toEqual({
				_tag: "Fail",
				error: {
					code: "AGE_RESTRICTED",
					message: "TikTok requires login for classified content",
					retryable: false,
					terminal: true,
				},
			});
		});

		test("does not retry kmoat-protected videos through the proxy", () => {
			const item = SSRItemSchema.parse({
				video: {
					bitrateInfo: [
						{
							Bitrate: 1_000_000,
							PlayAddr: {
								UrlList: ["https://v16-webapp.tiktok.com/kmoat/video.mp4"],
								DataSize: 1024,
							},
						},
					],
				},
			});

			expect(buildTikTokMediaPlan(item, "", "page")).toMatchObject({
				_tag: "Fail",
				error: { code: "NO_MEDIA", retryable: false },
			});
		});

		test("downloads video direct first, proxy as fallback", () => {
			const item = SSRItemSchema.parse({
				author: { uniqueId: "user" },
				desc: "clip",
				video: {
					width: 720,
					height: 1280,
					bitrateInfo: [
						{
							Bitrate: 1_000_000,
							PlayAddr: {
								UrlList: ["https://cdn.test/video.mp4"],
								DataSize: 5 * 1024 * 1024,
								Width: 720,
								Height: 1280,
							},
						},
					],
				},
			});

			const flow = buildTikTokMediaPlan(item, "sessionid=abc", "page");
			expect(flow._tag).toBe("Continue");
			if (flow._tag !== "Continue") return;
			const plan = flow.value;
			expect(plan.type).toBe("video");
			if (plan.type !== "video") return;
			// Direct datacenter download first (proxy-obtained cookie is not
			// IP-bound), residential proxy only as a fallback.
			expect(plan.source).toMatchObject({
				kind: "fallback",
				sources: [
					{
						kind: "download",
						url: "https://cdn.test/video.mp4",
						connections: DOWNLOAD_CONNECTIONS,
						expectedBytes: 5 * 1024 * 1024,
						httpContext: { forceProxy: false },
					},
					{ kind: "download", httpContext: { forceProxy: true } },
				],
			});
		});
	});

	describe("SSRItemSchema music metadata", () => {
		test("parses title, authorName, duration", () => {
			const parsed = SSRItemSchema.parse({
				music: {
					playUrl: "https://cdn/audio.mp3",
					title: "Track",
					authorName: "Artist",
					duration: 30,
				},
			});
			expect(parsed.music?.title).toBe("Track");
			expect(parsed.music?.authorName).toBe("Artist");
			expect(parsed.music?.duration).toBe(30);
		});

		test("allows music object with only playUrl", () => {
			const parsed = SSRItemSchema.parse({
				music: { playUrl: "https://cdn/audio.mp3" },
			});
			expect(parsed.music?.playUrl).toBe("https://cdn/audio.mp3");
			expect(parsed.music?.title).toBeUndefined();
		});
	});

	describe("captionOf", () => {
		test("collects author, engagement, date and sound from a real-shaped item", () => {
			const item = SSRItemSchema.parse({
				desc: "#creatorsearchinsights #fyp",
				createTime: "1794937148",
				author: { uniqueId: "xawequ", nickname: "Nick", verified: true },
				stats: { diggCount: 264200, commentCount: 788, playCount: 821200 },
				statsV2: { diggCount: "1", commentCount: "1", playCount: "1" },
				music: { title: "оригинальный звук", authorName: "clipterzy" },
			});
			expect(captionOf(item)).toEqual({
				author: "xawequ",
				name: "Nick",
				verified: true,
				text: "#creatorsearchinsights #fyp",
				stats: { views: 821200, likes: 264200, comments: 788 },
				postedAt: 1794937148,
				music: "оригинальный звук — clipterzy",
			});
		});

		test("falls back to string stats and keeps a sound title that names its author", () => {
			const caption = captionOf(
				SSRItemSchema.parse({
					statsV2: {
						diggCount: "23400",
						commentCount: "191",
						playCount: "176200",
					},
					music: {
						title: "original sound - potuzhnoman",
						authorName: "potuzhnoman",
					},
				}),
			);
			expect(caption.stats).toEqual({
				views: 176200,
				likes: 23400,
				comments: 191,
			});
			expect(caption.music).toBe("original sound - potuzhnoman");
		});

		test("drops malformed engagement instead of failing the item", () => {
			const parsed = SSRItemSchema.safeParse({
				desc: "still works",
				createTime: "soon",
				author: { uniqueId: "user", verified: "yes" },
				stats: { playCount: -5 },
			});
			expect(parsed.success).toBe(true);
			if (!parsed.success) return;
			const caption = captionOf(parsed.data);
			expect(caption.text).toBe("still works");
			expect(caption.stats).toBeUndefined();
			expect(caption.postedAt).toBeUndefined();
			expect(caption.verified).toBeUndefined();
			expect(caption.music).toBeUndefined();
		});
	});
});
