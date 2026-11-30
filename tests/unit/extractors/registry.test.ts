import { describe, test, expect } from "bun:test";
import { findExtractor } from "extractors/registry";

describe("extractor registry", () => {
	test("all platforms have registered extractors", () => {
		const urls = [
			{ url: "https://instagram.com/p/ABC123", platform: "instagram" },
			{ url: "https://youtube.com/shorts/ABC123", platform: "youtube" },
			{ url: "https://tiktok.com/@user/video/123", platform: "tiktok" },
			{ url: "https://vm.tiktok.com/ABC123", platform: "tiktok" },
			{ url: "https://www.tiktok.com/t/ZTRabc123/", platform: "tiktok" },
			{
				url: "https://www.threads.com/@user/post/ABC123",
				platform: "threads",
			},
			{ url: "https://twitter.com/user/status/123", platform: "twitter" },
			{ url: "https://x.com/user/status/123", platform: "twitter" },
			{
				url: "https://reddit.com/r/sub/comments/abc/title",
				platform: "reddit",
			},
			{ url: "https://redd.it/abc", platform: "reddit" },
			{ url: "https://v.redd.it/abcdef", platform: "reddit" },
			{
				url: "https://music.youtube.com/watch?v=IggmRD5NJuU&si=yMfYN4y74kMT_aTo",
				platform: "youtube-music",
			},
			{
				url: "https://open.spotify.com/track/7IkfggIgJF8NUqrV4eCgaL?si=abc",
				platform: "spotify",
			},
			{
				url: "https://open.spotify.com/intl-de/track/7IkfggIgJF8NUqrV4eCgaL",
				platform: "spotify",
			},
			{ url: "https://spotify.link/aBcD1234Efg", platform: "spotify" },
		] as const;

		for (const { url, platform } of urls) {
			const extractor = findExtractor(url);
			expect(extractor).toBeDefined();
			expect(extractor?.platform).toBe(platform);
		}
	});

	test("extractors have required methods", () => {
		const extractor = findExtractor("https://instagram.com/p/ABC");

		expect(extractor).toBeDefined();
		expect(typeof extractor?.match).toBe("function");
		expect(typeof extractor?.extract).toBe("function");
		expect(typeof extractor?.platform).toBe("string");
	});

	test("returns undefined for unsupported URL", () => {
		const extractor = findExtractor("https://facebook.com/user/posts/123");
		expect(extractor).toBeUndefined();
	});

	test("passes over music links that are not one song", () => {
		for (const url of [
			"https://open.spotify.com/album/5d2vrwvK9NqOd5S54Hu50A?si=91yUW0tXQNa",
			"https://open.spotify.com/playlist/3MGrsXlyoTOrYog1Nagzax",
			"https://open.spotify.com/episode/1Qf31iMaEJv63SveDoEtJB",
			"https://open.spotify.com/artist/1Xyo4u8uXC1ZmMpatF05PJ",
			"https://music.youtube.com/playlist?list=OLAK5uy_abc",
			"https://music.youtube.com/watch?list=RDAMVM",
			"https://www.youtube.com/watch?v=IggmRD5NJuU",
		]) {
			expect(findExtractor(url)).toBeUndefined();
		}
	});

	test("does not route a supported domain embedded in another URL", () => {
		expect(
			findExtractor("http://[fd00::1]/tiktok.com/@user/video/123"),
		).toBeUndefined();
		expect(
			findExtractor("https://evil.test/instagram.com/reel/ABC123"),
		).toBeUndefined();
	});
});
