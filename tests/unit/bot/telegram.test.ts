import { describe, expect, test } from "bun:test";
import {
	chatLabel,
	deliverMedia,
	keepConnectionsWarm,
	showChatAction,
} from "bot/telegram";
import type { MessageContext } from "bot/types";
import { getHttpContext } from "lib";

describe("chat label", () => {
	test("names a group with its title, public handle and id", () => {
		expect(
			chatLabel({
				id: -1001234567890,
				type: "supergroup",
				title: "Мемы и котики",
				username: "memes",
			}),
		).toBe('supergroup "Мемы и котики" @memes (-1001234567890)');
		expect(chatLabel({ id: -42, type: "group", title: "Семья" })).toBe(
			'group "Семья" (-42)',
		);
	});

	test("keeps a title on one log line", () => {
		expect(chatLabel({ id: -1, type: "group", title: 'a "b"\nc' })).toBe(
			'group "a \\"b\\"\\nc" (-1)',
		);
	});

	test("leaves private chats anonymous", () => {
		expect(chatLabel({ id: 456, type: "private", username: "someone" })).toBe(
			"private",
		);
	});
});

describe("telegram delivery", () => {
	test("sends an upload Blob as multipart", async () => {
		const blob = new Blob(["video"]);
		const seen: unknown[] = [];

		const result = await deliverMedia(blob, async (input) => {
			seen.push(input);
			return "sent";
		});

		expect(seen).toEqual([blob]);
		expect(result).toEqual({
			value: "sent",
			route: "multipart",
			bytes: blob.size,
		});
	});

	test("passes a Telegram file_id through without downloading", async () => {
		const result = await deliverMedia(
			{ kind: "telegram", fileId: "cached-file-id" },
			async (input) => input,
		);

		expect(result).toEqual({
			value: "cached-file-id",
			route: "file-id",
		});
	});

	test("lets Telegram fetch a remote resource directly", async () => {
		let downloads = 0;
		const result = await deliverMedia(
			{
				kind: "remote",
				url: "https://cdn.test/video.mp4",
				headers: { Referer: "https://tiktok.com/" },
				size: 1024,
			},
			async (input) => input,
			async () => {
				downloads += 1;
				return new Blob(["fallback"]);
			},
		);

		expect(downloads).toBe(0);
		expect(result).toEqual({
			value: "https://cdn.test/video.mp4",
			route: "remote-url",
			bytes: 1024,
		});
	});

	test("falls back to multipart when Telegram rejects a remote URL", async () => {
		const fallback = new Blob(["fallback"]);
		const seen: unknown[] = [];
		const result = await deliverMedia(
			{
				kind: "remote",
				url: "https://cdn.test/video.mp4",
				headers: { Cookie: "session=value" },
			},
			async (input) => {
				seen.push(input);
				if (typeof input === "string") {
					throw new Error("failed to get HTTP URL content");
				}
				return "uploaded";
			},
			async (_url, options) => {
				expect(options?.headers).toEqual({ Cookie: "session=value" });
				return fallback;
			},
		);

		expect(seen).toEqual(["https://cdn.test/video.mp4", fallback]);
		expect(result).toEqual({
			value: "uploaded",
			route: "multipart",
			bytes: fallback.size,
		});
	});

	test("skips Telegram URL fetch for a header-bound resource", async () => {
		const fallback = new Blob(["fallback"]);
		const seen: unknown[] = [];
		const result = await deliverMedia(
			{
				kind: "remote",
				url: "https://cdn.test/video.mp4",
				telegramFetch: false,
			},
			async (input) => {
				seen.push(input);
				return "uploaded";
			},
			async () => fallback,
		);

		expect(seen).toEqual([fallback]);
		expect(result.route).toBe("multipart");
	});

	test("downloads a route-bound resource in its captured HTTP context", async () => {
		const context = { forceProxy: true, proxySession: "youtube-session" };
		let seenContext: ReturnType<typeof getHttpContext>;
		let seenHeaders: HeadersInit | undefined;
		let seenConnections: number | undefined;

		const result = await deliverMedia(
			{
				kind: "remote",
				url: "https://cdn.test/video.mp4",
				headers: { "User-Agent": "youtube-client" },
				telegramFetch: false,
				connections: 6,
				httpContext: context,
			},
			async () => "uploaded",
			async (_url, options) => {
				seenContext = getHttpContext();
				seenHeaders = options?.headers;
				seenConnections = options?.connections;
				return new Blob(["video"]);
			},
		);

		expect(seenContext).toEqual(context);
		expect(seenHeaders).toEqual({ "User-Agent": "youtube-client" });
		expect(seenConnections).toBe(6);
		expect(result.route).toBe("multipart");
	});

	test("does not download when Telegram rejects the chat", async () => {
		let downloads = 0;
		const task = deliverMedia(
			{ kind: "remote", url: "https://cdn.test/video.mp4" },
			async () => {
				throw new Error("Forbidden: bot was blocked by the user");
			},
			async () => {
				downloads += 1;
				return new Blob();
			},
		);

		await expect(task).rejects.toThrow("blocked by the user");
		expect(downloads).toBe(0);
	});

	test("does not retry an ambiguous Telegram timeout as multipart", async () => {
		let downloads = 0;
		const task = deliverMedia(
			{ kind: "remote", url: "https://cdn.test/video.mp4" },
			async () => {
				throw new Error("network timeout after request");
			},
			async () => {
				downloads += 1;
				return new Blob();
			},
		);

		await expect(task).rejects.toThrow("network timeout");
		expect(downloads).toBe(0);
	});
});

describe("chat action", () => {
	const makeCtx = () => {
		const actions: string[] = [];
		const ctx = {
			sendChatAction: async (action: string) => {
				actions.push(action);
			},
		} as unknown as MessageContext;
		return { ctx, actions };
	};

	test("is not sent again while the same action is still on screen", () => {
		const { ctx, actions } = makeCtx();
		showChatAction(ctx, "upload_video");
		showChatAction(ctx, "upload_video");
		showChatAction(ctx, "upload_photo");
		expect(actions).toEqual(["upload_video", "upload_photo"]);
	});

	test("is shown separately for every message", () => {
		const first = makeCtx();
		const second = makeCtx();
		showChatAction(first.ctx, "upload_video");
		showChatAction(second.ctx, "upload_video");
		expect([...first.actions, ...second.actions]).toEqual([
			"upload_video",
			"upload_video",
		]);
	});
});

describe("warm connections", () => {
	test("pings once per spare connection on every tick, until stopped", async () => {
		let pings = 0;
		const stop = keepConnectionsWarm(
			async () => {
				pings++;
				throw new Error("a failed ping is only skipped");
			},
			{ everyMs: 20, connections: 2 },
		);
		await Bun.sleep(50);
		stop();
		expect(pings).toBe(4);
		await Bun.sleep(40);
		expect(pings).toBe(4);
	});
});
