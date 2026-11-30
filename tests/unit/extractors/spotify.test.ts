import { describe, expect, spyOn, test } from "bun:test";
import { spotify } from "extractors/spotify/extractor";
import { parseEmbed } from "extractors/spotify/utils";
import type { Song, Track } from "extractors/youtube-music/types";
import { bestMatch } from "extractors/youtube-music/utils";

const TRACK_ID = "7IkfggIgJF8NUqrV4eCgaL";
const SPOTIFY_COVER =
	"https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e02cover";
const AAC_URL = "https://media.example/bezodnia.m4a";

const embedPage = (entity: Record<string, unknown>) =>
	`<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
		props: { pageProps: { state: { data: { entity } } } },
	})}</script></html>`;

const ENTITY = {
	type: "track",
	name: "Безодня",
	id: TRACK_ID,
	artists: [{ name: "Ariadna", uri: "spotify:artist:1" }],
	duration: 161_000,
	isExplicit: false,
	visualIdentity: {
		image: [
			{ url: SPOTIFY_COVER, maxHeight: 300, maxWidth: 300 },
			{ url: "https://image-cdn-fa.spotifycdn.com/image/small", maxWidth: 64 },
			{ url: "https://image-cdn-fa.spotifycdn.com/image/large", maxWidth: 640 },
		],
	},
};

const searchAnswer = (
	songs: { videoId: string; title: string; line: string[] }[],
) =>
	Response.json({
		contents: {
			musicShelfRenderer: {
				contents: songs.map(({ videoId, title, line }) => ({
					musicResponsiveListItemRenderer: {
						playlistItemData: { videoId },
						flexColumns: [title, line].map((texts) => ({
							musicResponsiveListItemFlexColumnRenderer: {
								text: {
									runs: (Array.isArray(texts) ? texts : [texts]).map(
										(text) => ({
											text,
										}),
									),
								},
							},
						})),
					},
				})),
			},
		},
	});

const song = (overrides: Partial<Song>): Song => ({
	videoId: "aaaaaaaaaaa",
	title: "Blinding Lights",
	performer: "The Weeknd",
	seconds: 202,
	explicit: false,
	...overrides,
});

const TRACK: Track = {
	title: "Blinding Lights",
	performers: ["The Weeknd"],
	seconds: 200.04,
	explicit: false,
};

describe("spotify", () => {
	test("reads a track from the embedded player's page", () => {
		expect(parseEmbed(embedPage(ENTITY))).toEqual({
			title: "Безодня",
			performers: ["Ariadna"],
			seconds: 161,
			explicit: false,
			cover: SPOTIFY_COVER,
			artwork: "https://image-cdn-fa.spotifycdn.com/image/large",
		});
		expect(parseEmbed("<html>no data</html>")).toBeNull();
		expect(parseEmbed(embedPage({ type: "episode", name: "x" }))).toBeNull();
	});

	describe("bestMatch", () => {
		test("takes the same artist and title at nearly the same length", () => {
			const found = bestMatch(TRACK, [
				song({
					videoId: "cover000000",
					performer: "Ruvé",
					title: "Blinding Lights (Afro Soul)",
					seconds: 245,
				}),
				song({ videoId: "original000" }),
			]);
			expect(found?.videoId).toBe("original000");
		});

		test("prefers the explicit version of an explicit track", () => {
			const found = bestMatch({ ...TRACK, explicit: true }, [
				song({ videoId: "clean000000" }),
				song({ videoId: "explicit000", explicit: true }),
			]);
			expect(found?.videoId).toBe("explicit000");
		});

		test("matches a name written in another alphabet by its length alone", () => {
			const found = bestMatch(
				{
					title: "Мои слёзы",
					performers: ["Sveta"],
					seconds: 212.4,
					explicit: false,
				},
				[
					song({
						videoId: "other000000",
						performer: "Света",
						title: "Другая",
						seconds: 190,
					}),
					song({
						videoId: "sveta000000",
						performer: "Света",
						title: "Мои слёзы",
						seconds: 213,
					}),
				],
			);
			expect(found?.videoId).toBe("sveta000000");
		});

		test("finds a remaster released without its suffix", () => {
			const found = bestMatch(
				{
					title: "Town Talk - Remastered",
					performers: ["Gerhard Narholz", "The Gerhard Narholz Orchestra"],
					seconds: 135,
					explicit: false,
				},
				[
					song({
						videoId: "towntalk000",
						performer: "Gerhard Narholz",
						title: "Town Talk",
						seconds: 135,
					}),
				],
			);
			expect(found?.videoId).toBe("towntalk000");
		});

		test("takes nothing rather than another song of the artist", () => {
			const found = bestMatch(
				{
					title: "ЄВРОКРЕМ",
					performers: ["FREXAGON", "Opiy", "jockii druce"],
					seconds: 281,
					explicit: true,
				},
				[
					song({
						performer: "jockii druce",
						title: "іноді",
						seconds: 212,
						explicit: true,
					}),
					song({
						performer: "jockii druce",
						title: "пайка стайл)",
						seconds: 300,
						explicit: true,
					}),
				],
			);
			expect(found).toBeUndefined();
		});
	});

	test("sends a shared track from YouTube Music under Spotify's names and cover", async () => {
		const requests: string[] = [];
		let query = "";
		const spy = spyOn(globalThis, "fetch").mockImplementation((async (
			input,
			init,
		) => {
			const url = String(input);
			requests.push(url);
			if (url === "https://spotify.link/aBcD1234Efg")
				return new Response(null, {
					status: 307,
					headers: {
						Location: `https://open.spotify.com/track/${TRACK_ID}?si=x`,
					},
				});
			if (url.startsWith("https://open.spotify.com/track/"))
				return new Response("<html>track page</html>");
			if (url === `https://open.spotify.com/embed/track/${TRACK_ID}`)
				return new Response(embedPage(ENTITY));
			if (url.includes("music.youtube.com/youtubei/v1/search")) {
				query = JSON.parse(String(init?.body)).query;
				return searchAnswer([
					{
						videoId: "Va_n23J-zaA",
						title: "Безодня",
						line: ["Ariadna", " • ", "Безодня", " • ", "2:42"],
					},
				]);
			}
			if (url === "https://www.youtube.com/")
				return new Response('"visitorData":"visitor-id"');
			if (url.includes("/youtubei/v1/player"))
				return Response.json({
					playabilityStatus: { status: "OK" },
					streamingData: {
						adaptiveFormats: [
							{
								url: AAC_URL,
								mimeType: 'audio/mp4; codecs="mp4a.40.2"',
								bitrate: 130_000,
								contentLength: "3",
							},
						],
					},
					videoDetails: {
						title: "Безодня",
						author: "Ariadna - Topic",
						lengthSeconds: "162",
					},
				});
			if (url === AAC_URL)
				return new Response(new Uint8Array([1, 2, 3]), {
					headers: { "Content-Type": "audio/mp4" },
				});
			if (url === SPOTIFY_COVER)
				return new Response("jpeg", {
					headers: { "Content-Type": "image/jpeg" },
				});
			throw new Error(`Unexpected request: ${url}`);
		}) as typeof fetch);

		try {
			const result = await spotify.extract("https://spotify.link/aBcD1234Efg");

			expect(result._tag).toBe("Continue");
			if (result._tag !== "Continue" || result.value.type !== "audio") return;
			expect(query).toBe("Ariadna Безодня");
			expect(result.value.title).toBe("Безодня");
			expect(result.value.performer).toBe("Ariadna");
			expect(result.value.duration).toBe(162);
			expect((result.value.data as Blob).size).toBe(3);
			expect(await result.value.thumbnail?.text()).toBe("jpeg");
			expect(requests.some((url) => url.includes("/youtubei/v1/player"))).toBe(
				true,
			);
		} finally {
			spy.mockRestore();
		}
	});

	test("says so when YouTube Music does not have the track, without playing anything", async () => {
		const requests: string[] = [];
		const spy = spyOn(globalThis, "fetch").mockImplementation((async (
			input,
		) => {
			const url = String(input);
			requests.push(url);
			if (url.startsWith("https://open.spotify.com/embed/track/"))
				return new Response(
					embedPage({ ...ENTITY, name: "ЄВРОКРЕМ", duration: 281_000 }),
				);
			if (url.includes("music.youtube.com/youtubei/v1/search"))
				return searchAnswer([
					{
						videoId: "tqTbvwz_M9U",
						title: "іноді",
						line: ["jockii druce", " • ", "іноді", " • ", "3:32"],
					},
				]);
			throw new Error(`Unexpected request: ${url}`);
		}) as typeof fetch);

		try {
			const result = await spotify.extract(
				"https://open.spotify.com/track/01hjubzOcNeVWCWQ3bdS0G?si=fa",
			);

			expect(result).toMatchObject({
				_tag: "Fail",
				error: { code: "NO_MATCH", retryable: false, terminal: true },
			});
			expect(requests.some((url) => url.includes("/youtubei/v1/player"))).toBe(
				false,
			);
		} finally {
			spy.mockRestore();
		}
	});

	test("passes over a share link that leads to an album", async () => {
		const spy = spyOn(globalThis, "fetch").mockImplementation((async (
			input,
		) => {
			const url = String(input);
			if (url === "https://spotify.link/album12345")
				return new Response(null, {
					status: 307,
					headers: {
						Location: "https://open.spotify.com/album/5d2vrwvK9NqOd5S54Hu50A",
					},
				});
			if (url.startsWith("https://open.spotify.com/album/"))
				return new Response("<html>album</html>");
			throw new Error(`Unexpected request: ${url}`);
		}) as typeof fetch);

		try {
			expect(await spotify.extract("https://spotify.link/album12345")).toEqual({
				_tag: "Stop",
			});
		} finally {
			spy.mockRestore();
		}
	});
});
