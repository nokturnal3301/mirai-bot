import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Bot, ChatMemberContext } from "gramio";
import * as rich from "bot/rich-message";
import * as transforms from "bot/transforms";
import { membershipHandler, messageHandler } from "bot/handlers";
import type { MembershipContext, MessageContext } from "bot/types";
import type { Media } from "extractors/types";
import { F, logger } from "lib";

const bot = new Bot("test");
const user = { id: 1, is_bot: true, first_name: "Mirai" };
const GROUP = { id: -1001234567890, type: "supergroup", title: "Мемы" };

const membership = (
	chat: object,
	before: string,
	after: string,
): MembershipContext =>
	new ChatMemberContext({
		bot,
		update_id: 1,
		payload: {
			chat,
			from: { id: 2, is_bot: false, first_name: "Admin" },
			date: 0,
			old_chat_member: { status: before, user },
			new_chat_member: { status: after, user },
		},
	} as never) as unknown as MembershipContext;

describe("membershipHandler", () => {
	let infoSpy: ReturnType<typeof spyOn<typeof logger, "info">>;
	beforeEach(() => {
		infoSpy = spyOn(logger, "info").mockImplementation(() => {});
	});
	afterEach(() => infoSpy.mockRestore());

	test("logs the group the bot was added to", () => {
		membershipHandler(membership(GROUP, "left", "member"));

		expect(infoSpy).toHaveBeenCalledWith(
			'[chat] added to supergroup "Мемы" (-1001234567890)',
		);
	});

	test("logs the group the bot was removed from", () => {
		membershipHandler(membership(GROUP, "member", "kicked"));

		expect(infoSpy).toHaveBeenCalledWith(
			'[chat] removed from supergroup "Мемы" (-1001234567890)',
		);
	});

	test("logs a change of the bot's rights inside a group", () => {
		membershipHandler(membership(GROUP, "member", "administrator"));

		expect(infoSpy).toHaveBeenCalledWith(
			'[chat] now administrator in supergroup "Мемы" (-1001234567890)',
		);
	});

	test("stays silent when a person blocks the bot in a private chat", () => {
		membershipHandler(
			membership({ id: 456, type: "private" }, "member", "kicked"),
		);

		expect(infoSpy).not.toHaveBeenCalled();
	});
});

describe("messageHandler", () => {
	const song = (id: string) => `https://music.youtube.com/watch?v=${id}`;
	const message = (songs: string[], from: number): MessageContext =>
		({
			id: 10,
			updateId: 1,
			text: songs.map(song).join(" "),
			from: { id: from, username: "listener" },
			chat: { id: -1001234567890, type: "supergroup", title: "Мемы" },
			sendChatAction: async () => {},
		}) as unknown as MessageContext;

	let sent: string[];
	let spies: { mockRestore: () => void }[];
	let cardSpy: ReturnType<typeof spyOn<typeof rich, "sendRichMessage">>;
	beforeEach(() => {
		sent = [];
		cardSpy = spyOn(rich, "sendRichMessage").mockResolvedValue({} as never);
		spies = [
			cardSpy,
			spyOn(logger, "info").mockImplementation(() => {}),
			spyOn(logger, "warn").mockImplementation(() => {}),
			spyOn(transforms, "extract").mockImplementation(async ({ ctx, url }) =>
				url.endsWith("missingsong")
					? F.fail("TRACK_NOT_FOUND")
					: F.of({ ctx, url, media: { type: "audio", data: url } as Media }),
			),
			spyOn(transforms, "sendMedia").mockImplementation(
				async ({ ctx, url }) => {
					sent.push(url);
					return F.of({ ctx });
				},
			),
		];
	});
	afterEach(() => {
		for (const spy of spies) spy.mockRestore();
	});

	test("sends each song of a message in turn, with a card for the one that fails", async () => {
		await messageHandler(
			message(["TY3yC6d6uaE", "missingsong", "B-w-_pEKWig"], 2001),
		);

		expect(sent).toEqual([song("TY3yC6d6uaE"), song("B-w-_pEKWig")]);
		expect(cardSpy).toHaveBeenCalledTimes(1);
		expect(String(cardSpy.mock.calls[0]?.[1])).toContain(song("missingsong"));
	});

	test("stops at the rate limit with a single card", async () => {
		const songs = ["aaaaaaaaaa1", "aaaaaaaaaa2", "aaaaaaaaaa3"];
		await messageHandler(
			message([...songs, "aaaaaaaaaa4", "aaaaaaaaaa5"], 2002),
		);
		await messageHandler(message(["bbbbbbbbbb1", "bbbbbbbbbb2"], 2002));

		expect(sent).toHaveLength(5);
		expect(cardSpy).toHaveBeenCalledTimes(1);
		expect(String(cardSpy.mock.calls[0]?.[1])).toContain("Too many links");
	});
});
