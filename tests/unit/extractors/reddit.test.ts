import { describe, test, expect } from "bun:test";
import { reddit } from "extractors/reddit/extractor";
import { decodeHtmlEntities } from "lib";
import {
	extractIReddId,
	extractPostId,
	extractShortId,
	extractVReddId,
	isNativeMediaUrl,
	isRedditChallenge,
	pageUrlOf,
	parseRedditPost,
	renditionOf,
} from "extractors/reddit/utils";
import { captionOf } from "extractors/reddit/strategies/page";

// A post page cut down to what is read from it.
const pageOf = (attributes: string, content = ""): string =>
	`<html><body><shreddit-post class="block" ${attributes}>${content}</shreddit-post><footer></footer></body></html>`;

describe("reddit", () => {
	describe("match", () => {
		test("matches subreddit post URLs", () => {
			expect(
				reddit.match("https://www.reddit.com/r/aww/comments/abc123/cute_dog/"),
			).toBe(true);
		});

		test("matches reddit.com/comments/ URLs (no subreddit)", () => {
			expect(reddit.match("https://reddit.com/comments/abc123/")).toBe(true);
		});

		test("matches redd.it short URLs", () => {
			expect(reddit.match("https://redd.it/abc123")).toBe(true);
		});

		test("matches v.redd.it URLs", () => {
			expect(reddit.match("https://v.redd.it/abcdef")).toBe(true);
		});

		test("matches i.redd.it URLs", () => {
			expect(reddit.match("https://i.redd.it/foo.jpg")).toBe(true);
		});

		test("does not match other domains", () => {
			expect(reddit.match("https://example.com/r/aww")).toBe(false);
		});

		test("does not match reddit profile URLs", () => {
			expect(reddit.match("https://reddit.com/user/foo")).toBe(false);
		});
	});

	describe("extractPostId", () => {
		test("extracts from /r/sub/comments/ URL", () => {
			expect(
				extractPostId("https://reddit.com/r/aww/comments/abc123/cute_dog/"),
			).toBe("abc123");
		});

		test("extracts from /comments/ URL without subreddit", () => {
			expect(extractPostId("https://reddit.com/comments/xyz/")).toBe("xyz");
		});

		test("returns null for short URL", () => {
			expect(extractPostId("https://redd.it/abc")).toBeNull();
		});

		test("returns null for non-post URL", () => {
			expect(extractPostId("https://reddit.com/r/aww")).toBeNull();
		});
	});

	describe("extractShortId / VReddId / IReddId", () => {
		test("short", () => {
			expect(extractShortId("https://redd.it/abc123")).toBe("abc123");
			expect(extractShortId("https://reddit.com/r/x/comments/y/")).toBeNull();
		});
		test("vredd", () => {
			expect(extractVReddId("https://v.redd.it/xyz789")).toBe("xyz789");
		});
		test("iredd", () => {
			expect(extractIReddId("https://i.redd.it/pic.jpg")).toBe("pic");
		});
	});

	describe("isNativeMediaUrl", () => {
		test("true for i.redd.it/v.redd.it", () => {
			expect(isNativeMediaUrl("https://i.redd.it/foo.jpg")).toBe(true);
			expect(isNativeMediaUrl("https://v.redd.it/bar")).toBe(true);
		});

		test("true for reddit.com/gallery", () => {
			expect(isNativeMediaUrl("https://www.reddit.com/gallery/abc")).toBe(true);
		});

		test("false for youtube/imgur/external", () => {
			expect(isNativeMediaUrl("https://youtube.com/watch?v=x")).toBe(false);
			expect(isNativeMediaUrl("https://imgur.com/abc")).toBe(false);
			expect(isNativeMediaUrl("https://example.com")).toBe(false);
		});
	});

	describe("decodeHtmlEntities", () => {
		test("decodes &amp;", () => {
			expect(decodeHtmlEntities("foo&amp;bar=1")).toBe("foo&bar=1");
		});

		test("decodes &#x27; and &quot;", () => {
			expect(decodeHtmlEntities("it&#x27;s &quot;ok&quot;")).toBe('it\'s "ok"');
		});

		test("decodes in one pass", () => {
			expect(decodeHtmlEntities("&amp;lt;b&amp;gt;")).toBe("&lt;b&gt;");
		});
	});

	describe("pageUrlOf", () => {
		test("keeps a full address, on www and without its query", () => {
			expect(
				pageUrlOf(
					"https://old.reddit.com/r/test/comments/abc123/title?utm_source=share",
				),
			).toBe("https://www.reddit.com/r/test/comments/abc123/title/");
		});

		test("keeps the address of a comment", () => {
			expect(
				pageUrlOf("https://www.reddit.com/r/test/comments/abc123/comment/xyz/"),
			).toBe("https://www.reddit.com/r/test/comments/abc123/comment/xyz/");
		});

		test("sends an address that stops at the id through /comments/", () => {
			expect(pageUrlOf("https://www.reddit.com/r/test/comments/abc123/")).toBe(
				"https://www.reddit.com/comments/abc123/",
			);
			expect(pageUrlOf("https://reddit.com/comments/abc123")).toBe(
				"https://www.reddit.com/comments/abc123/",
			);
		});
	});

	describe("isRedditChallenge", () => {
		test("tells the challenge from a page", () => {
			expect(
				isRedditChallenge('<script>await(async e=>e+e)("0a1b2c")</script>'),
			).toBe(true);
			expect(isRedditChallenge(pageOf('post-title="Hi"'))).toBe(false);
		});
	});

	describe("parseRedditPost", () => {
		test("reads what the post tag says of the post", () => {
			const post = parseRedditPost(
				pageOf(
					'permalink="/r/gaming/comments/abc123/cats/" content-href="https://www.reddit.com/r/gaming/comments/abc123/cats/" comment-count="612" created-timestamp="2026-11-21T13:00:30.343000+0000" post-title="Cats &amp; dogs: it&#39;s &quot;on&quot;" post-type="text" score="8421" author="skvot_mag" spoiler subreddit-name="gaming"',
					'<shreddit-post-flair slot="post-flair" post-id="t3_abc123"><a href="/r/gaming/?f=flair_name%3A%22Discussion%22"><span><div class="flair-content"> Discussion </div></span></a></shreddit-post-flair>',
				),
			);

			expect(post).toEqual({
				title: 'Cats & dogs: it\'s "on"',
				author: "skvot_mag",
				community: "gaming",
				flair: "Discussion",
				text: undefined,
				score: 8421,
				comments: 612,
				postedAt: 1795266030,
				sensitive: true,
				url: "https://www.reddit.com/r/gaming/comments/abc123/cats/",
				images: [],
				video: undefined,
			});
		});

		test("drops a deleted author and takes a word in the title for no flag", () => {
			const post = parseRedditPost(
				pageOf(
					'post-title="Is this nsfw or a spoiler" author="[deleted]" score="0"',
					'<shreddit-post-flair slot="post-flair"></shreddit-post-flair>',
				),
			);

			expect(post).toMatchObject({
				title: "Is this nsfw or a spoiler",
				score: 0,
				images: [],
			});
			expect(post?.author).toBeUndefined();
			expect(post?.flair).toBeUndefined();
			expect(post?.sensitive).toBeUndefined();
		});

		test("marks an NSFW post as sensitive", () => {
			expect(
				parseRedditPost(pageOf('post-title="x" nsfw subreddit-nsfw'))
					?.sensitive,
			).toBe(true);
		});

		test("reads the body as plain text and leaves the page's buttons out", () => {
			const post = parseRedditPost(
				pageOf(
					'post-title="Question" post-type="text"',
					`<shreddit-post-text-body slot="text-body"><div slot="text-body">
						<div id="t3_abc-post-rtjson-content" class="md" property="schema:articleBody" dir="auto">
							<p>
								Hi all, it&#39;s  &quot;me&quot;
							</p><p>
								<strong>Background:</strong><br>five years
							</p><ul>
								<li>
									<p>
										<strong>Manual:</strong> all of it
									</p>
								</li><li>
									<p>
										Automation
									</p>
								</li>
							</ul><ol>
								<li><p>How bad is it?</p></li>
								<li><p>See <a rpl href="https://example.com/a?b=1&amp;c=2" rel="nofollow">this page</a> and <a href="https://example.com/b">https://example.com/b</a> and <a href="/r/test">r/test</a></p></li>
							</ol><div class="md-table"><p>inside a div</p></div><p>
								Thanks!
							</p>
						</div>
						<div id="t3_abc-overflow-cover"></div>
						<button id="t3_abc-read-more-button"><span>Read more</span></button>
					</div></shreddit-post-text-body>`,
				),
			);

			expect(post?.text).toBe(
				[
					'Hi all, it\'s "me"',
					"",
					"Background:",
					"five years",
					"",
					"• Manual: all of it",
					"• Automation",
					"",
					"1. How bad is it?",
					"2. See this page (https://example.com/a?b=1&c=2) and https://example.com/b and r/test",
					"",
					"inside a div",
					"",
					"Thanks!",
				].join("\n"),
			);
		});

		test("takes the picture of an image post in full size", () => {
			const post = parseRedditPost(
				pageOf(
					'content-href="https://i.redd.it/cute.jpeg" post-type="image"',
					`<img src="https://styles.redditmedia.com/icon.png" width="32" height="32">
					<div slot="post-media-container">
						<img id="post-image" src="https://preview.redd.it/cute.jpeg?width=640&amp;s=1" width="1080" height="1350">
						<zoomable-img> <img alt="r/aww - cute" class="media-lightbox-img" loading="lazy" src="https://i.redd.it/cute.jpeg"></zoomable-img>
					</div>`,
				),
			);

			expect(post?.images).toEqual([
				{ url: "https://i.redd.it/cute.jpeg", width: 1080, height: 1350 },
			]);
		});

		test("falls back to what an image post links to", () => {
			expect(
				parseRedditPost(pageOf('content-href="https://i.redd.it/cute.png"'))
					?.images,
			).toEqual([{ url: "https://i.redd.it/cute.png" }]);
			expect(
				parseRedditPost(pageOf('content-href="https://example.com/article"'))
					?.images,
			).toEqual([]);
		});

		test("takes every page of a gallery in order", () => {
			const pageOfGallery = (
				index: number,
				id: string,
				size: string,
				source: string,
			) =>
				`<li slot="page-${index}"><img class="post-background-image-filter" ${size} ${source}="https://preview.redd.it/x-${id}.jpeg?width=640"> <figure><img class="media-lightbox-img" ${size} ${source}="https://preview.redd.it/x-${id}.jpeg?width=640"><div class="lightboxed-content hidden"> <zoomable-img style="position: absolute; inset: 0"><img class="media-lightbox-img" loading="lazy" src="https://i.redd.it/${id}.jpeg" alt="r/aww"></zoomable-img> </div></figure></li>`;
			const post = parseRedditPost(
				pageOf(
					'content-href="https://www.reddit.com/gallery/abc123" gallery post-type="gallery"',
					`<gallery-carousel><ul>${pageOfGallery(1, "one", 'width="4284" height="5712"', "src")}${pageOfGallery(2, "two", 'width="3024" height="4032"', "data-lazy-src")}</ul></gallery-carousel>`,
				),
			);

			expect(post?.images).toEqual([
				{ url: "https://i.redd.it/one.jpeg", width: 4284, height: 5712 },
				{ url: "https://i.redd.it/two.jpeg", width: 3024, height: 4032 },
			]);
		});

		test("reads the whole files a video is offered in", () => {
			const packaged = JSON.stringify({
				playbackMp4s: {
					duration: 18,
					permutations: [
						{
							source: {
								bitrateBps: 179030,
								dimensions: { height: 220, width: 392 },
								url: "https://packaged-media.redd.it/vid/pb/m2-res_220p.mp4?m=DASHPlaylist.mpd&v=1&s=aa",
								videoCodec: "H264",
							},
						},
						{
							source: {
								bitrateBps: 1979210,
								dimensions: { height: 720, width: 1280 },
								url: "https://packaged-media.redd.it/vid/pb/m2-res_720p.mp4?m=DASHPlaylist.mpd&v=1&s=bb",
								videoCodec: "H264",
							},
						},
					],
				},
			})
				.replaceAll("&", "&amp;")
				.replaceAll('"', "&quot;");
			const post = parseRedditPost(
				pageOf(
					'content-href="https://v.redd.it/vid" post-type="video"',
					`<shreddit-player src="https://v.redd.it/vid/HLSPlaylist.m3u8?a=1&amp;v=1" autoplay packaged-media-json="${packaged}" post-type="video"></shreddit-player>`,
				),
			);

			expect(post?.images).toEqual([]);
			expect(post?.video).toEqual({
				duration: 18,
				renditions: [
					{
						url: "https://packaged-media.redd.it/vid/pb/m2-res_220p.mp4?m=DASHPlaylist.mpd&v=1&s=aa",
						width: 392,
						height: 220,
						bitrate: 179030,
					},
					{
						url: "https://packaged-media.redd.it/vid/pb/m2-res_720p.mp4?m=DASHPlaylist.mpd&v=1&s=bb",
						width: 1280,
						height: 720,
						bitrate: 1979210,
					},
				],
			});
		});

		test("plays a GIF from the MP4 made of it", () => {
			const post = parseRedditPost(
				pageOf(
					'content-href="https://i.redd.it/loop.gif" post-type="gif"',
					'<shreddit-player src="https://preview.redd.it/loop.gif?width=800&amp;format=mp4&amp;s=cc" autoplay gif post-type="gif"></shreddit-player>',
				),
			);

			expect(post?.video).toEqual({
				renditions: [
					{ url: "https://preview.redd.it/loop.gif?width=800&format=mp4&s=cc" },
				],
			});
		});

		test("leaves a video without whole files to its manifest", () => {
			const post = parseRedditPost(
				pageOf(
					'content-href="https://v.redd.it/vid" post-type="video"',
					'<shreddit-player src="https://v.redd.it/vid/HLSPlaylist.m3u8" packaged-media-json="not json"></shreddit-player>',
				),
			);

			expect(post?.video).toBeUndefined();
			expect(post?.url).toBe("https://v.redd.it/vid");
		});

		test("makes the link of a crosspost a whole address", () => {
			expect(
				parseRedditPost(
					pageOf(
						'content-href="/r/sea/comments/xyz/ocean/" post-type="crosspost"',
					),
				)?.url,
			).toBe("https://www.reddit.com/r/sea/comments/xyz/ocean/");
		});

		test("finds no post in a page without one", () => {
			expect(parseRedditPost("<html><body>Page not found</body></html>")).toBe(
				null,
			);
			expect(
				parseRedditPost(
					"<shreddit-post-overflow-menu></shreddit-post-overflow-menu>",
				),
			).toBe(null);
		});
	});

	describe("renditionOf", () => {
		const renditions = [
			{ url: "https://x/720.mp4", bitrate: 2_000_000 },
			{ url: "https://x/220.mp4", bitrate: 200_000 },
			{ url: "https://x/480.mp4", bitrate: 1_000_000 },
		];

		test("picks the best file", () => {
			expect(renditionOf({ duration: 18, renditions })?.url).toBe(
				"https://x/720.mp4",
			);
		});

		test("steps down to what fits into the upload", () => {
			// 1 Mbit/s for 200 s is 25 MB; 2 Mbit/s would be 50 MB.
			expect(
				renditionOf({ duration: 200, renditions }, 30 * 1024 * 1024)?.url,
			).toBe("https://x/480.mp4");
		});

		test("takes the smallest when nothing fits", () => {
			expect(renditionOf({ duration: 6000, renditions }, 1024)?.url).toBe(
				"https://x/220.mp4",
			);
		});

		test("takes the only file of a GIF, and none of nothing", () => {
			expect(
				renditionOf({ renditions: [{ url: "https://x/loop.mp4" }] })?.url,
			).toBe("https://x/loop.mp4");
			expect(renditionOf({ renditions: [] })).toBeUndefined();
		});
	});

	describe("captionOf", () => {
		test("keeps the title apart and carries community, stats and flags", () => {
			expect(
				captionOf({
					title: "Cats & dogs",
					text: "Body <3",
					author: "skvot_mag",
					community: "gaming",
					flair: "Discussion",
					score: 8421,
					comments: 612,
					postedAt: 1795171477,
					sensitive: true,
					images: [],
				}),
			).toEqual({
				author: "skvot_mag",
				text: "Body <3",
				title: "Cats & dogs",
				flair: "Discussion",
				community: "gaming",
				stats: { score: 8421, comments: 612 },
				postedAt: 1795171477,
				sensitive: true,
			});
		});

		test("carries no stats that the page did not give, and takes other text", () => {
			expect(captionOf({ title: "Only a title", images: [] })).toEqual({
				title: "Only a title",
			});
			expect(
				captionOf({ title: "A link", text: "body", images: [] }, "body\n\nurl"),
			).toEqual({ title: "A link", text: "body\n\nurl" });
		});
	});
});
