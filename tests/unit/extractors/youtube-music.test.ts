import { describe, expect, spyOn, test } from "bun:test";
import { config } from "config";
import { youtubeMusic } from "extractors/youtube-music/extractor";
import {
	namedOf,
	searchSongs,
	secondsOf,
} from "extractors/youtube-music/utils";
import { getHttpContext } from "lib/http-context";

const AAC_URL = "https://media.example/song.m4a";
const OPUS_URL = "https://media.example/song.webm";
const COVER_URL = "https://yt3.example/cover=w302-h302-l90-rj";

const playerResponse = (contentLength = "4") =>
	Response.json({
		playabilityStatus: { status: "OK" },
		streamingData: {
			adaptiveFormats: [
				{
					url: "https://media.example/video.mp4",
					mimeType: 'video/mp4; codecs="avc1.4d401f"',
					height: 720,
				},
				{
					url: OPUS_URL,
					mimeType: 'audio/webm; codecs="opus"',
					bitrate: 160_000,
				},
				{
					url: AAC_URL,
					mimeType: 'audio/mp4; codecs="mp4a.40.2"',
					bitrate: 130_000,
					contentLength,
				},
			],
		},
		videoDetails: {
			title: "Blinding Lights",
			author: "The Weeknd - Topic",
			lengthSeconds: "202",
		},
	});

const runs = (...texts: string[]) => ({
	runs: texts.map((text) => ({ text })),
});

const queueOf = (
	videoId: string,
	type: string,
	title: string,
	byline: string[],
) => ({
	contents: {
		singleColumnMusicWatchNextResultsRenderer: {
			playlistPanelRenderer: {
				contents: [
					{
						playlistPanelVideoRenderer: {
							videoId,
							title: runs(title),
							longBylineText: runs(...byline),
							lengthText: runs("3:22"),
							thumbnail: {
								thumbnails: [
									{ url: "https://yt3.example/cover=w120-h120", width: 120 },
									{ url: COVER_URL, width: 302 },
									{ url: "https://yt3.example/cover=w544-h544", width: 544 },
								],
							},
							navigationEndpoint: {
								watchEndpoint: {
									watchEndpointMusicSupportedConfigs: {
										watchEndpointMusicConfig: { musicVideoType: type },
									},
								},
							},
						},
					},
				],
			},
		},
	},
});

type Route = (url: string) => Response | undefined;

// The answers of YouTube and its CDNs; `route` overrides any of them.
const mockYouTube = (route: Route = () => undefined) => {
	const requests: { url: string; proxied: boolean }[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation((async (input) => {
		const url = String(input);
		requests.push({ url, proxied: getHttpContext()?.forceProxy === true });
		const routed = route(url);
		if (routed) return routed;
		if (url === "https://www.youtube.com/")
			return new Response('"visitorData":"visitor-id"');
		if (url.includes("/youtubei/v1/player")) return playerResponse();
		if (url === AAC_URL)
			return new Response(new Uint8Array([1, 2, 3, 4]), {
				headers: { "Content-Type": "audio/mp4" },
			});
		if (url === COVER_URL)
			return new Response("jpeg", {
				headers: { "Content-Type": "image/jpeg" },
			});
		throw new Error(`Unexpected request: ${url}`);
	}) as typeof fetch);
	return { requests, restore: () => spy.mockRestore() };
};

describe("youtube music", () => {
	test("sends the AAC stream under the song's own name, with its cover", async () => {
		const youtube = mockYouTube((url) =>
			url.includes("music.youtube.com/youtubei/v1/next")
				? Response.json(
						queueOf("songAudio01", "MUSIC_VIDEO_TYPE_ATV", "Blinding Lights", [
							"The Weeknd",
							" • ",
							"After Hours",
							" • ",
							"2020",
						]),
					)
				: undefined,
		);
		try {
			const result = await youtubeMusic.extract(
				"https://music.youtube.com/watch?v=songAudio01&si=abc",
			);

			expect(result._tag).toBe("Continue");
			if (result._tag !== "Continue" || result.value.type !== "audio") return;
			const { data, title, performer, duration, thumbnail } = result.value;
			expect(data).toBeInstanceOf(Blob);
			expect((data as Blob).type).toBe("audio/mp4");
			expect({ title, performer, duration }).toEqual({
				title: "Blinding Lights",
				performer: "The Weeknd",
				duration: 202,
			});
			expect(await thumbnail?.text()).toBe("jpeg");

			const urls = youtube.requests.map(({ url }) => url);
			expect(urls).toContain(AAC_URL);
			expect(urls).not.toContain(OPUS_URL);
			// The sound is bound to the player's route; the cover is not.
			const proxied = (url: string) =>
				youtube.requests.find((request) => request.url === url)?.proxied;
			expect(proxied(AAC_URL)).toBe(true);
			expect(proxied(COVER_URL)).toBe(false);
		} finally {
			youtube.restore();
		}
	});

	test("goes by the player's names when YouTube Music says nothing", async () => {
		const youtube = mockYouTube((url) =>
			url.includes("music.youtube.com/youtubei/v1/next")
				? new Response(null, { status: 500 })
				: undefined,
		);
		try {
			const result = await youtubeMusic.extract(
				"https://music.youtube.com/watch?v=songAudio02",
			);

			expect(result._tag).toBe("Continue");
			if (result._tag !== "Continue" || result.value.type !== "audio") return;
			expect(result.value.title).toBe("Blinding Lights");
			expect(result.value.performer).toBe("The Weeknd");
			expect(result.value.thumbnail).toBeUndefined();
		} finally {
			youtube.restore();
		}
	});

	test("turns down a song too long for Telegram before downloading it", async () => {
		const youtube = mockYouTube((url) => {
			if (url.includes("music.youtube.com/youtubei/v1/next"))
				return Response.json({});
			if (url.includes("/youtubei/v1/player"))
				return playerResponse(String(config.telegram.maxFileSize + 1));
			return undefined;
		});
		try {
			const result = await youtubeMusic.extract(
				"https://music.youtube.com/watch?v=songAudio03",
			);

			expect(result).toMatchObject({
				_tag: "Fail",
				error: { code: "MEDIA_TOO_LARGE", terminal: true },
			});
			expect(youtube.requests.map(({ url }) => url)).not.toContain(AAC_URL);
		} finally {
			youtube.restore();
		}
	});

	test("names clips and uploads as songs", () => {
		expect(
			namedOf("Song (Official Remix)", "Artist", "MUSIC_VIDEO_TYPE_ATV"),
		).toEqual({ title: "Song (Official Remix)", performer: "Artist" });
		expect(
			namedOf(
				"Blinding Lights (Official Video)",
				"The Weeknd",
				"MUSIC_VIDEO_TYPE_OMV",
			),
		).toEqual({ title: "Blinding Lights", performer: "The Weeknd" });
		expect(
			namedOf(
				"Schokk - Юность [Lyric Video]",
				"Finis Coronat Opus",
				"MUSIC_VIDEO_TYPE_UGC",
			),
		).toEqual({ title: "Юность", performer: "Schokk" });
		expect(
			namedOf("Юность", "Finis Coronat Opus", "MUSIC_VIDEO_TYPE_UGC"),
		).toEqual({ title: "Юность", performer: "Finis Coronat Opus" });
	});

	test("reads lengths", () => {
		expect(secondsOf("3:22")).toBe(202);
		expect(secondsOf("1:02:03")).toBe(3723);
		expect(secondsOf("3.7B plays")).toBeUndefined();
		expect(secondsOf(undefined)).toBeUndefined();
	});

	test("reads songs from a search", async () => {
		const row = (
			videoId: string,
			title: string,
			line: string[],
			explicit = false,
		) => ({
			musicResponsiveListItemRenderer: {
				playlistItemData: { videoId },
				flexColumns: [
					{ musicResponsiveListItemFlexColumnRenderer: { text: runs(title) } },
					{
						musicResponsiveListItemFlexColumnRenderer: { text: runs(...line) },
					},
					{
						musicResponsiveListItemFlexColumnRenderer: {
							text: runs("3.7B plays"),
						},
					},
				],
				...(explicit
					? {
							badges: [
								{
									musicInlineBadgeRenderer: {
										icon: { iconType: "MUSIC_EXPLICIT_BADGE" },
									},
								},
							],
						}
					: {}),
			},
		});
		let body = "";
		const spy = spyOn(globalThis, "fetch").mockImplementation((async (
			_input,
			init,
		) => {
			body = String(init?.body);
			return Response.json({
				contents: {
					tabbedSearchResultsRenderer: {
						tabs: [
							{
								tabRenderer: {
									content: {
										sectionListRenderer: {
											contents: [
												{
													musicShelfRenderer: {
														contents: [
															row("J7p4bzqLvCw", "Blinding Lights", [
																"The Weeknd",
																" • ",
																"Blinding Lights",
																" • ",
																"3:22",
															]),
															row(
																"k67G94NFbOs",
																"Blinding Lights Oiia",
																[
																	"OIIA Cat",
																	" & ",
																	"Uiia Cat",
																	" • ",
																	"Oiia",
																	" • ",
																	"2:31",
																],
																true,
															),
														],
													},
												},
											],
										},
									},
								},
							},
						],
					},
				},
			});
		}) as typeof fetch);
		try {
			const songs = await searchSongs("The Weeknd Blinding Lights");

			expect(JSON.parse(body)).toMatchObject({
				query: "The Weeknd Blinding Lights",
				context: { client: { clientName: "WEB_REMIX" } },
			});
			expect(
				songs.map(({ videoId, performer, seconds, explicit }) => ({
					videoId,
					performer,
					seconds,
					explicit,
				})),
			).toEqual([
				{
					videoId: "J7p4bzqLvCw",
					performer: "The Weeknd",
					seconds: 202,
					explicit: false,
				},
				{
					videoId: "k67G94NFbOs",
					performer: "OIIA Cat & Uiia Cat",
					seconds: 151,
					explicit: true,
				},
			]);
		} finally {
			spy.mockRestore();
		}
	});
});
