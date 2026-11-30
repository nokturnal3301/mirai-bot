import { describe, expect, spyOn, test } from "bun:test";
import { findExtractor } from "extractors/registry";
import { soundcloud } from "extractors/soundcloud/extractor";
import type { SoundData, Transcoding } from "extractors/soundcloud/types";
import { namesOf, piecesOf, playableOf } from "extractors/soundcloud/utils";

const API = "https://api-v2.soundcloud.com/media/soundcloud:tracks:1";
const ARTWORK = "https://i1.sndcdn.com/artworks-abc-large.jpg";
const COVER = "https://i1.sndcdn.com/artworks-abc-t300x300.jpg";

const transcoding = (
	preset: string,
	protocol: string,
	mime_type: string,
	snipped = false,
): Transcoding => ({
	url: `${API}/${preset}-${protocol}/stream/${protocol}`,
	preset,
	snipped,
	format: { protocol, mime_type },
});

const MP3_FILE = transcoding("mp3_0_0", "progressive", "audio/mpeg");
const MP3_PIECES = transcoding("mp3_0_0", "hls", "audio/mpeg");
const AAC_160 = transcoding("aac_160k", "hls", 'audio/mp4; codecs="mp4a.40.2"');
const AAC_96 = transcoding("aac_96k", "hls", 'audio/mp4; codecs="mp4a.40.2"');

const soundData = (overrides: Partial<SoundData> = {}): SoundData => ({
	title: "L N F L W feat Rikudo - Строим",
	duration: 180_758,
	full_duration: 180_758,
	artwork_url: ARTWORK,
	track_authorization: "track-auth",
	user: { username: "L N F L W", avatar_url: null },
	publisher_metadata: { contains_music: true },
	media: { transcodings: [MP3_PIECES, MP3_FILE] },
	...overrides,
});

const trackPage = (sound: SoundData) =>
	`<html><script>window.__sc_hydration = ${JSON.stringify([
		{
			hydratable: "apiClient",
			data: { id: "public-client-id", isExpiring: true },
		},
		{ hydratable: "sound", data: sound },
	])};</script></html>`;

type Route = (url: URL, init?: RequestInit) => Response | undefined;

const mockSoundCloud = (sound: SoundData, route: Route = () => undefined) => {
	const requests: URL[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation((async (
		input,
		init,
	) => {
		const url = new URL(String(input));
		requests.push(url);
		const routed = route(url, init);
		if (routed) return routed;
		if (url.hostname === "soundcloud.com")
			return new Response(trackPage(sound));
		if (url.href === COVER)
			return new Response("jpeg", {
				headers: { "Content-Type": "image/jpeg" },
			});
		throw new Error(`Unexpected request: ${url}`);
	}) as typeof fetch);
	return { requests, restore: () => spy.mockRestore() };
};

describe("soundcloud", () => {
	test("takes track links and share links, not lists or the site's sections", () => {
		for (const url of [
			"https://soundcloud.com/lnflw/ne-zaslonyay-solntse-feat-rikudo-stroim",
			"https://m.soundcloud.com/killa-149470526/zavtra-povez-t-kasper-feat?ref=clipboard&si=79DF",
			"https://soundcloud.com/artist/private-track/s-AbC123xyz",
			"https://on.soundcloud.com/Sc50IEyw1N5afA1wHv",
		]) {
			expect(findExtractor(url)?.platform).toBe("soundcloud");
		}
		for (const url of [
			"https://soundcloud.com/lnflw",
			"https://soundcloud.com/lnflw/sets",
			"https://soundcloud.com/lnflw/sets/album-name",
			"https://soundcloud.com/lnflw/likes",
			"https://soundcloud.com/discover/sets",
			"https://soundcloud.com/search/sounds?q=x",
		]) {
			expect(findExtractor(url)).toBeUndefined();
		}
	});

	test("splits a title only when the uploader is the one named before the dash", () => {
		expect(namesOf(soundData())).toEqual({
			title: "Строим",
			performer: "L N F L W feat Rikudo",
		});
		expect(
			namesOf(
				soundData({
					title: "Завтра повезëт - КАСПЕР feat. SKWLKR",
					user: { username: "killa" },
				}),
			),
		).toEqual({
			title: "Завтра повезëт - КАСПЕР feat. SKWLKR",
			performer: "killa",
		});
		expect(
			namesOf(
				soundData({
					title: "SEREBRO X Crim3s (мэшап).wav",
					user: { username: "iona juli" },
				}),
			),
		).toEqual({ title: "SEREBRO X Crim3s (мэшап)", performer: "iona juli" });
		expect(
			namesOf(
				soundData({
					title: "Blinding Lights",
					user: { username: "The Weeknd Official" },
					publisher_metadata: { artist: "The Weeknd" },
				}),
			),
		).toEqual({ title: "Blinding Lights", performer: "The Weeknd" });
	});

	test("plays the best full stream a free listener gets", () => {
		expect(
			playableOf([
				AAC_96,
				MP3_PIECES,
				transcoding("opus_0_0", "hls", 'audio/ogg; codecs="opus"'),
				transcoding("aac_160k", "ctr-encrypted-hls", "audio/mp4"),
				transcoding("aac_160k", "hls", "audio/mp4", true),
				MP3_FILE,
				AAC_160,
			]),
		).toEqual([AAC_160, MP3_FILE, MP3_PIECES, AAC_96]);
	});

	test("lists the pieces of an HLS stream, and none of an encrypted one", () => {
		const base = "https://cdn.example/aac_160k/playlist.m3u8?sig=1";
		expect(
			piecesOf(
				'#EXTM3U\n#EXT-X-MAP:URI="init.mp4?sig=1"\n#EXTINF:10.0,\nhttps://cdn.example/aac_160k/1.m4s\n#EXTINF:10.0,\n2.m4s\n#EXT-X-ENDLIST\n',
				base,
			),
		).toEqual([
			"https://cdn.example/aac_160k/init.mp4?sig=1",
			"https://cdn.example/aac_160k/1.m4s",
			"https://cdn.example/aac_160k/2.m4s",
		]);
		expect(
			piecesOf(
				'#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key"\n#EXTINF:10.0,\n1.m4s\n',
				base,
			),
		).toEqual([]);
	});

	test("sends one MP3 file under the uploader's names and the cover", async () => {
		const soundcloudMp3 = "https://cf-media.sndcdn.com/strojim.128.mp3?sig=1";
		const site = mockSoundCloud(soundData(), (url) => {
			if (url.href.startsWith(MP3_FILE.url))
				return Response.json({ url: soundcloudMp3 });
			if (url.href === soundcloudMp3)
				return new Response(new Uint8Array([1, 2, 3]), {
					headers: { "Content-Type": "audio/mpeg" },
				});
			return undefined;
		});
		try {
			const result = await soundcloud.extract(
				"https://soundcloud.com/lnflw/ne-zaslonyay-solntse-feat-rikudo-stroim",
			);

			expect(result._tag).toBe("Continue");
			if (result._tag !== "Continue" || result.value.type !== "audio") return;
			const { data, title, performer, duration, thumbnail } = result.value;
			expect((data as Blob).type).toBe("audio/mpeg");
			expect({ title, performer, duration }).toEqual({
				title: "Строим",
				performer: "L N F L W feat Rikudo",
				duration: 181,
			});
			expect(await thumbnail?.text()).toBe("jpeg");
			const asked = site.requests.find((url) =>
				url.href.startsWith(MP3_FILE.url),
			);
			expect(asked?.searchParams.get("client_id")).toBe("public-client-id");
			expect(asked?.searchParams.get("track_authorization")).toBe("track-auth");
		} finally {
			site.restore();
		}
	});

	test("joins the pieces of an AAC stream into one M4A", async () => {
		const playlist = "https://playback.example/aac_160k/playlist.m3u8";
		const site = mockSoundCloud(
			soundData({ media: { transcodings: [AAC_96, AAC_160, MP3_PIECES] } }),
			(url) => {
				if (url.href.startsWith(AAC_160.url))
					return Response.json({ url: playlist });
				if (url.href === playlist)
					return new Response(
						'#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:10,\n1.m4s\n#EXTINF:10,\n2.m4s\n',
					);
				const piece = url.pathname.split("/").at(-1);
				if (url.hostname === "playback.example" && piece)
					return new Response(`[${piece}]`);
				return undefined;
			},
		);
		let joined = "";
		const spawnSpy = spyOn(Bun, "spawn").mockImplementation(((
			command: string[],
		) => {
			const input = command[command.indexOf("-i") + 1] ?? "";
			const output = command.at(-1) ?? "";
			return {
				stderr: new Response("").body,
				exited: Bun.file(input)
					.text()
					.then((text) => {
						joined = text;
						return Bun.write(output, "m4a");
					})
					.then(() => 0),
				kill: () => {},
			};
		}) as unknown as typeof Bun.spawn);
		try {
			const result = await soundcloud.extract(
				"https://soundcloud.com/killa/zavtra",
			);

			expect(result._tag).toBe("Continue");
			if (result._tag !== "Continue" || result.value.type !== "audio") return;
			expect(joined).toBe("[init.mp4][1.m4s][2.m4s]");
			expect((result.value.data as Blob).type).toBe("audio/mp4");
			expect(await (result.value.data as Blob).text()).toBe("m4a");
		} finally {
			site.restore();
			spawnSpy.mockRestore();
		}
	});

	test("sends a long mix at the rate that fits Telegram, and turns down a longer one", async () => {
		const long = (minutes: number) =>
			soundData({
				duration: minutes * 60_000,
				full_duration: minutes * 60_000,
				media: { transcodings: [AAC_160, MP3_FILE] },
			});
		const mixUrl = "https://cf-media.sndcdn.com/mix.128.mp3";
		let site = mockSoundCloud(long(50), (url) => {
			if (url.href.startsWith(MP3_FILE.url))
				return Response.json({ url: mixUrl });
			if (url.href === mixUrl)
				return new Response(new Uint8Array([1]), {
					headers: { "Content-Type": "audio/mpeg" },
				});
			return undefined;
		});
		try {
			const result = await soundcloud.extract(
				"https://soundcloud.com/dj/mix-50",
			);
			expect(result._tag).toBe("Continue");
			expect(
				site.requests.some((url) => url.href.startsWith(AAC_160.url)),
			).toBe(false);
		} finally {
			site.restore();
		}

		site = mockSoundCloud(long(180));
		try {
			expect(
				await soundcloud.extract("https://soundcloud.com/dj/mix-180"),
			).toMatchObject({ _tag: "Fail", error: { code: "MEDIA_TOO_LARGE" } });
		} finally {
			site.restore();
		}
	});

	test("looks for a Go+ track on YouTube Music, since only a preview plays", async () => {
		let query = "";
		const site = mockSoundCloud(
			soundData({
				title: "Blinding Lights",
				duration: 30_000,
				full_duration: 200_040,
				user: { username: "The Weeknd" },
				media: {
					transcodings: [
						transcoding("aac_160k", "hls", "audio/mp4", true),
						transcoding("mp3_0_0", "progressive", "audio/mpeg", true),
					],
				},
			}),
			(url, init) => {
				if (url.href.includes("music.youtube.com/youtubei/v1/search")) {
					query = JSON.parse(String(init?.body)).query;
					return Response.json({});
				}
				return undefined;
			},
		);
		try {
			const result = await soundcloud.extract(
				"https://soundcloud.com/theweeknd/blinding-lights",
			);

			expect(result).toMatchObject({
				_tag: "Fail",
				error: { code: "NO_MATCH" },
			});
			expect(query).toBe("The Weeknd Blinding Lights");
			expect(
				site.requests.some((url) => url.hostname === "api-v2.soundcloud.com"),
			).toBe(false);
		} finally {
			site.restore();
		}
	});
});
