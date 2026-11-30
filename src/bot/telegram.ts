import type {
	Media,
	RemoteMediaResource,
	TelegramFile,
} from "extractors/types";
import {
	createSingleFlight,
	download,
	getCachedMedia,
	logger,
	normalizeUrl,
	setCachedMedia,
	withHttpContext,
} from "lib";
import { AUDIO_EXT } from "bot/constants";
import { config } from "config";
import type { MessageContext } from "bot/types";
import {
	renderCard,
	richFileId,
	sendDescriptionOverflow,
	sendRichMessage,
} from "bot/rich-message";

export const messageOf = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);

type ChatLike = { id: number; type: string; title?: string; username?: string };

// Groups and channels are named, so the logs show where the bot is used.
// Private chats stay anonymous.
export const chatLabel = ({ id, type, title, username }: ChatLike): string =>
	type === "private"
		? "private"
		: [type, JSON.stringify(title ?? ""), username && `@${username}`, `(${id})`]
				.filter(Boolean)
				.join(" ");

export const bestEffortTelegram = async (
	label: string,
	run: () => Promise<unknown>,
): Promise<void> => {
	try {
		await run();
	} catch (error) {
		logger.warn(`[telegram] ${label} skipped: ${messageOf(error)}`);
	}
};

// Telegram has no action for a song: «upload_voice» reads «sending a voice
// message», so a song goes as a file.
type ChatAction = "upload_video" | "upload_photo" | "upload_document";

// Telegram shows an action for five seconds, or until the bot's next message.
const ACTION_SHOWN_MS = 4_000;
const shownActions = new WeakMap<
	MessageContext,
	{ action: ChatAction; at: number }
>();

// The chat header says what is coming. An action still on screen is not sent
// again, so its request does not take the open connection the upload needs.
export const showChatAction = (
	ctx: MessageContext,
	action: ChatAction,
): void => {
	const shown = shownActions.get(ctx);
	if (
		shown?.action === action &&
		performance.now() - shown.at < ACTION_SHOWN_MS
	)
		return;
	shownActions.set(ctx, { action, at: performance.now() });
	void bestEffortTelegram(`${action} chat action`, () =>
		ctx.sendChatAction(action),
	);
};

// A Bot API call rides a pooled connection. A new one costs a 3 MB upload
// about 0.3 s more than an open one, so a few cheap calls keep spare
// connections open between links.
export const keepConnectionsWarm = (
	ping: () => Promise<unknown>,
	{ everyMs, connections }: { everyMs: number; connections: number } = config
		.telegram.warm,
): (() => void) => {
	const timer = setInterval(() => {
		Array.from({ length: connections }, () => ping().catch(() => {}));
	}, everyMs);
	timer.unref();
	return () => clearInterval(timer);
};

type TelegramMediaInput = Blob | string;
export type DeliveryRoute = "file-id" | "remote-url" | "multipart";

type DeliveryResult<T> = {
	value: T;
	route: DeliveryRoute;
	bytes?: number;
};

export const isRemoteMediaResource = (
	value: unknown,
): value is RemoteMediaResource =>
	typeof value === "object" &&
	value !== null &&
	"kind" in value &&
	value.kind === "remote";

export const isTelegramFile = (value: unknown): value is TelegramFile =>
	typeof value === "object" &&
	value !== null &&
	"kind" in value &&
	value.kind === "telegram";

const inputOf = (data: Blob | string | TelegramFile): TelegramMediaInput =>
	isTelegramFile(data) ? data.fileId : data;

const elapsedMs = (startedAt: number): string =>
	`${(performance.now() - startedAt).toFixed(0)}ms`;

const sizeLabel = (bytes: number | undefined): string =>
	bytes === undefined ? "?MB" : `${(bytes / 1024 / 1024).toFixed(2)}MB`;

const isRemoteFetchRejection = (error: unknown): boolean =>
	/(?:failed to get http url content|wrong file identifier\/http url specified|wrong type of the web page content|failed to get .* content)/i.test(
		messageOf(error),
	);

export const isInvalidFileId = (error: unknown): boolean =>
	/(?:wrong file identifier|file reference .*expired|invalid file[_ ]?id)/i.test(
		messageOf(error),
	);

// Nobody is left in the chat to read an error card.
export const isChatUnreachable = (error: unknown): boolean =>
	/(?:bot was blocked by the user|user is deactivated|chat not found|bot was kicked|bot is not a member)/i.test(
		messageOf(error),
	);

export const deliverMedia = async <T>(
	resource: Blob | string | RemoteMediaResource | TelegramFile,
	send: (input: TelegramMediaInput) => Promise<T>,
	fetchRemote: typeof download = download,
): Promise<DeliveryResult<T>> => {
	if (resource instanceof Blob) {
		return {
			value: await send(resource),
			route: "multipart",
			bytes: resource.size,
		};
	}

	if (typeof resource === "string") {
		return { value: await send(resource), route: "remote-url" };
	}

	if (isTelegramFile(resource)) {
		return { value: await send(resource.fileId), route: "file-id" };
	}

	if (resource.telegramFetch !== false) {
		const remoteStartedAt = performance.now();
		try {
			const value = await send(resource.url);
			logger.info(
				`[delivery] Telegram fetched ${sizeLabel(resource.size)} in ${elapsedMs(remoteStartedAt)}`,
			);
			return { value, route: "remote-url", bytes: resource.size };
		} catch (error) {
			if (!isRemoteFetchRejection(error)) throw error;
			logger.warn(
				`[delivery] Telegram URL fetch rejected in ${elapsedMs(remoteStartedAt)}: ${messageOf(error)}`,
			);
		}
	}

	const downloadStartedAt = performance.now();
	const fetch = () =>
		fetchRemote(resource.url, {
			headers: resource.headers,
			connections: resource.connections,
			label: "telegram-media",
		});
	const blob = resource.httpContext
		? await withHttpContext(resource.httpContext, fetch)
		: await fetch();
	logger.info(
		`[delivery] fallback downloaded ${sizeLabel(blob.size)} in ${elapsedMs(downloadStartedAt)}`,
	);
	return {
		value: await send(blob),
		route: "multipart",
		bytes: blob.size,
	};
};

const toAudioFile = (
	data: Blob | string | TelegramFile,
	title?: string,
	performer?: string,
): Blob | string => {
	if (!(data instanceof Blob)) return inputOf(data);
	const filename = [performer, title].filter(Boolean).join(" - ") || "audio";
	const ext = AUDIO_EXT[data.type] ?? "mp3";
	return new File([data], `${filename}.${ext}`);
};

type CoordinatedVideoSend = {
	owner: symbol | null;
	fileId?: string;
	route?: DeliveryRoute;
	bytes?: number;
	error?: unknown;
};

const videoSendSingle = createSingleFlight<CoordinatedVideoSend>();

const sendVideo = async (
	ctx: MessageContext,
	url: string,
	media: Extract<Media, { type: "video" }>,
): Promise<void> => {
	showChatAction(ctx, "upload_video");
	const expectedBytes =
		media.data instanceof Blob
			? media.data.size
			: isRemoteMediaResource(media.data)
				? media.data.size
				: undefined;

	logger.info(
		`[send] video ${media.width ?? "?"}x${media.height ?? "?"} ${media.duration ?? "?"}s ${sizeLabel(expectedBytes)}`,
	);

	const params = {
		type: "video" as const,
		supports_streaming: true,
		width: media.width,
		height: media.height,
		duration: media.duration,
	};
	const send = (input: Blob | string) => {
		const attachments = [{ ...params, media: input }];
		return sendRichMessage(
			ctx,
			renderCard({ ...media.caption, link: url }, attachments),
			attachments,
		);
	};
	let route: DeliveryRoute;
	let bytes = expectedBytes;

	if (isTelegramFile(media.data)) {
		route = (await deliverMedia(media.data, send)).route;
	} else {
		const owner = Symbol("video-send");
		const coordinated = await videoSendSingle(normalizeUrl(url), async () => {
			try {
				const cached = await getCachedMedia(url);
				if (cached && (cached.type === undefined || cached.type === "video")) {
					return {
						owner: null,
						fileId: cached.fileId,
						route: "file-id" as const,
					};
				}

				const delivered = await deliverMedia(media.data, send);
				const fileId = richFileId(delivered.value, "video");
				if (fileId) {
					await setCachedMedia(url, {
						fileId,
						type: "video",
						width: media.width,
						height: media.height,
						duration: media.duration,
						caption: media.caption,
					});
				}

				return {
					owner,
					fileId,
					route: delivered.route,
					bytes: delivered.bytes,
				};
			} catch (error) {
				return { owner, error };
			}
		});

		if (coordinated.owner === owner) {
			if (coordinated.error) throw coordinated.error;
			route = coordinated.route ?? "multipart";
			bytes = coordinated.bytes;
		} else if (coordinated.fileId) {
			await deliverMedia(
				{ kind: "telegram", fileId: coordinated.fileId },
				send,
			);
			route = "file-id";
			logger.info("[delivery] joined in-flight video send via file_id");
		} else {
			const delivered = await deliverMedia(media.data, send);
			route = delivered.route;
			bytes = delivered.bytes;
		}
	}

	logger.info(`[send] video delivered via ${route} ${sizeLabel(bytes)}`);
	await sendDescriptionOverflow(ctx, media.caption);
};

const sendPhoto = async (
	ctx: MessageContext,
	url: string,
	media: Extract<Media, { type: "photo" }>,
): Promise<void> => {
	showChatAction(ctx, "upload_photo");
	logger.info(`[send] photo ${media.width ?? "?"}x${media.height ?? "?"}`);

	const attachments = [{ type: "photo" as const, media: inputOf(media.data) }];
	const message = await sendRichMessage(
		ctx,
		renderCard({ ...media.caption, link: url }, attachments),
		attachments,
	);
	const fileId = richFileId(message, "photo");
	if (fileId) {
		await setCachedMedia(url, {
			fileId,
			type: "photo",
			width: media.width,
			height: media.height,
			caption: media.caption,
		});
	}

	await sendDescriptionOverflow(ctx, media.caption);
};

const sendAudio = async (
	ctx: MessageContext,
	url: string,
	media: Extract<Media, { type: "audio" }>,
): Promise<void> => {
	showChatAction(ctx, "upload_document");

	logger.info(
		`[send] audio "${media.title ?? "?"}" by ${media.performer ?? "?"} ${media.duration ?? "?"}s${media.thumbnail ? " with cover" : ""}`,
	);

	const message = await ctx.sendAudio(
		toAudioFile(media.data, media.title, media.performer),
		{
			duration: media.duration,
			title: media.title,
			performer: media.performer,
			// Telegram keeps a cover only with a file it is sent.
			...(media.thumbnail && media.data instanceof Blob
				? {
						thumbnail: new File([media.thumbnail], "cover.jpg", {
							type: "image/jpeg",
						}),
					}
				: {}),
		},
	);

	const fileId = message.audio?.fileId;
	if (fileId) {
		await setCachedMedia(url, {
			fileId,
			type: "audio",
			duration: media.duration,
			title: media.title,
			performer: media.performer,
		});
	}
};

const sendText = async (
	ctx: MessageContext,
	url: string,
	media: Extract<Media, { type: "text" }>,
): Promise<void> => {
	logger.info(`[send] text @${media.caption.author ?? "?"}`);
	await sendRichMessage(ctx, renderCard({ ...media.caption, link: url }));
	await sendDescriptionOverflow(ctx, media.caption);
};

const RICH_MEDIA_LIMIT = 50;

const sendCarousel = async (
	ctx: MessageContext,
	url: string,
	media: Extract<Media, { type: "carousel" }>,
): Promise<void> => {
	showChatAction(ctx, "upload_photo");
	logger.info(`[send] carousel ${media.items.length} items`);
	if (media.items.length === 0) throw new Error("empty carousel");
	const partial = media.total
		? { shown: media.items.length, total: media.total }
		: undefined;

	for (
		let offset = 0;
		offset < media.items.length;
		offset += RICH_MEDIA_LIMIT
	) {
		const attachments = media.items
			.slice(offset, offset + RICH_MEDIA_LIMIT)
			.map((item) => ({
				type: item.type,
				media: item.data,
				...(item.type === "video"
					? {
							width: item.width,
							height: item.height,
							duration: item.duration,
							supports_streaming: true,
						}
					: {}),
			}));
		const startedAt = performance.now();
		await sendRichMessage(
			ctx,
			renderCard(
				offset === 0
					? { ...media.caption, link: url, partial }
					: { sensitive: media.caption?.sensitive },
				attachments,
			),
			attachments,
		);
		logger.info(
			`[send] carousel card ${attachments.length} items in ${elapsedMs(startedAt)}`,
		);
	}

	if (media.audio) {
		const { data, duration, title, performer } = media.audio;
		const startedAt = performance.now();
		// The card is already out, so a lost track must not turn into an error card.
		await bestEffortTelegram("carousel audio", async () => {
			await ctx.sendAudio(toAudioFile(data, title, performer), {
				duration,
				title,
				performer,
			});
			logger.info(
				`[send] carousel audio via ${typeof data === "string" ? "url" : "multipart"} in ${elapsedMs(startedAt)}`,
			);
		});
	}

	await sendDescriptionOverflow(ctx, media.caption);
};

export const sendTelegramMedia = async (
	ctx: MessageContext,
	url: string,
	media: Media,
): Promise<void> => {
	switch (media.type) {
		case "video":
			return sendVideo(ctx, url, media);
		case "photo":
			return sendPhoto(ctx, url, media);
		case "audio":
			return sendAudio(ctx, url, media);
		case "carousel":
			return sendCarousel(ctx, url, media);
		case "text":
			return sendText(ctx, url, media);
		default:
			media satisfies never;
	}
};
