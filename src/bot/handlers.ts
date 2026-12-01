import type { TelegramUser } from "gramio";
import type {
	Ctx,
	MembershipContext,
	MessageContext,
	WithTargets,
} from "bot/types";
import type { ErrorCode } from "bot/constants";

import { logger, trackTask, withDownloadSlot, withRequestId } from "lib";
import { type Flow, F, chain } from "lib/flow";
import {
	logMessage,
	detectLinks,
	matchTargets,
	logTarget,
	checkRateLimit,
	announce,
	extract,
	checkFileSize,
	sendMedia,
	replyError,
} from "bot/transforms";
import { chatLabel } from "bot/telegram";

export const startHandler = (info: TelegramUser) => {
	logger.success(`started as @${info.username}`);
};

export const errorHandler = (kind: string, error: Error) => {
	logger.error(`[${kind}]`, error.message);
};

const isPresent = (status: string): boolean =>
	status !== "left" && status !== "kicked";

// Telegram reports every change of the bot's own place in a chat. A private
// chat changes when a person blocks or unblocks the bot, which is not logged.
export const membershipHandler = (ctx: MembershipContext) => {
	if (ctx.chat.type === "private") return;

	const { status } = ctx.newChatMember;
	const change = !isPresent(status)
		? "removed from"
		: isPresent(ctx.oldChatMember.status)
			? `now ${status} in`
			: "added to";
	logger.info(`[chat] ${change} ${chatLabel(ctx.chat)}`);
};

const inRequest = <T>(run: () => Promise<T>): Promise<T> =>
	withRequestId(() => withDownloadSlot(run));

// The links are sent in turn, and one that fails gets its own card. Past the
// rate limit the rest are dropped: they would only be refused the same way.
const sendEach = async ({ ctx, targets }: WithTargets): Promise<Flow<Ctx>> => {
	for (const target of targets) {
		const sent = await chain(F.of({ ctx, ...target }))
			.pipe(logTarget)
			.pipe(checkRateLimit)
			.pipe(announce)
			.pipe(extract)
			.pipe(checkFileSize)
			.pipe(sendMedia)
			.run();
		if (sent._tag !== "Fail") continue;
		await replyError(ctx, target)(sent.error);
		if (sent.error === ("RATE_LIMITED" satisfies ErrorCode)) break;
	}
	return F.of({ ctx });
};

export const messageHandler = (ctx: MessageContext) =>
	trackTask(async () => {
		if (!ctx.text && !ctx.caption) return;
		if (!ctx.from) return;

		await inRequest(() =>
			chain(F.of({ ctx }))
				.pipe(logMessage)
				.pipe(detectLinks)
				.pipe(matchTargets)
				.pipe(sendEach)
				.recover(replyError(ctx))
				.run(),
		);
	});
