import { randomBytes } from "node:crypto";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "config";
import { createSemaphore } from "./concurrency";
import {
	extractionError,
	isResponseTooLargeFailure,
	responseTooLargeFailure,
} from "./errors";
import { readResponseBytes } from "./http";
import { logger } from "./logger";
import { downloadInRanges } from "./ranged-download";
import { assertPublicHttpUrl } from "./url";

type MuxOptions = {
	videoUrl: string;
	audioUrl: string;
	videoBytes?: number;
	audioBytes?: number;
	headers?: Record<string, string>;
	timeout?: number;
	signal?: AbortSignal;
	videoCodecCompatible?: boolean;
};

const CONNECTIONS_VIDEO = 6;
const CONNECTIONS_AUDIO = 2;
const muxSemaphore = createSemaphore(2);

const MAX_STDERR_BYTES = 64 * 1024;

const readTail = async (
	stream: ReadableStream<Uint8Array>,
	maxBytes: number,
): Promise<string> => {
	const reader = stream.getReader();
	let tail = new Uint8Array();

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			const fromValue = Math.min(value.length, maxBytes);
			const fromTail = Math.min(tail.length, maxBytes - fromValue);
			const next = new Uint8Array(fromTail + fromValue);
			next.set(tail.subarray(tail.length - fromTail), 0);
			next.set(value.subarray(value.length - fromValue), fromTail);
			tail = next;
		}
	} finally {
		reader.releaseLock();
	}

	return new TextDecoder().decode(tail);
};

const settleSiblingsOnFailure = async <T>(
	operations: readonly Promise<T>[],
	abort: (reason: unknown) => void,
): Promise<T[]> => {
	try {
		return await Promise.all(operations);
	} catch (error) {
		abort(error);
		await Promise.allSettled(operations);
		throw error;
	}
};

const muxWithPermit = async (
	options: MuxOptions,
	controller: AbortController,
): Promise<Blob | null> => {
	const {
		videoUrl,
		audioUrl,
		videoBytes,
		audioBytes,
		headers = {},
		videoCodecCompatible,
	} = options;

	const id = randomBytes(8).toString("hex");
	const videoPath = join(tmpdir(), `mux-v-${id}`);
	const audioPath = join(tmpdir(), `mux-a-${id}`);

	const videoCodecArgs = videoCodecCompatible
		? ["-c:v", "copy"]
		: [
				"-c:v",
				"libx264",
				"-preset",
				"veryfast",
				"-crf",
				"23",
				"-pix_fmt",
				"yuv420p",
				"-profile:v",
				"main",
				"-level:v",
				"4.0",
			];

	const t0 = performance.now();
	let inputBytes = 0;
	const takeInputBytes = (bytes: number): void => {
		inputBytes += bytes;
		if (inputBytes > config.telegram.maxFileSize) {
			throw responseTooLargeFailure(config.telegram.maxFileSize, inputBytes);
		}
	};

	try {
		const downloads = [
			downloadInRanges(videoUrl, {
				headers,
				connections: CONNECTIONS_VIDEO,
				expectedBytes: videoBytes,
				maxBytes: config.telegram.maxFileSize,
				label: "video",
				signal: controller.signal,
				onBytes: takeInputBytes,
			}),
			downloadInRanges(audioUrl, {
				headers,
				connections: CONNECTIONS_AUDIO,
				expectedBytes: audioBytes,
				maxBytes: config.telegram.maxFileSize,
				label: "audio",
				signal: controller.signal,
				onBytes: takeInputBytes,
			}),
		];
		const buffers = await settleSiblingsOnFailure(downloads, (reason) =>
			controller.abort(reason),
		);
		const videoBuf = buffers[0]?.bytes;
		const audioBuf = buffers[1]?.bytes;
		if (!videoBuf || !audioBuf) throw new Error("missing mux input");
		const writes = [
			Bun.write(videoPath, videoBuf),
			Bun.write(audioPath, audioBuf),
		];
		await settleSiblingsOnFailure(writes, (reason) => controller.abort(reason));
		const downloadMs = (performance.now() - t0).toFixed(0);
		logger.info(
			`[ffmpeg] downloads done in ${downloadMs}ms, muxing (${videoCodecCompatible ? "copy" : "transcode"})...`,
		);

		const args = [
			"-y",
			"-loglevel",
			"error",
			"-i",
			videoPath,
			"-i",
			audioPath,
			"-map",
			"0:v:0",
			"-map",
			"1:a:0",
			...videoCodecArgs,
			"-c:a",
			"copy",
			"-movflags",
			"frag_keyframe+empty_moov+default_base_moof",
			"-f",
			"mp4",
			"pipe:1",
		];

		const subprocess = Bun.spawn(["ffmpeg", ...args], {
			stdout: "pipe",
			stderr: "pipe",
		});

		const killOnAbort = () => {
			try {
				subprocess.kill();
			} catch {}
		};
		controller.signal.addEventListener("abort", killOnAbort, { once: true });
		try {
			const outputTask = readResponseBytes(
				new Response(subprocess.stdout as ReadableStream<Uint8Array>),
				config.telegram.maxFileSize,
			);
			const stderrTask = readTail(
				subprocess.stderr as ReadableStream<Uint8Array>,
				MAX_STDERR_BYTES,
			);
			const exitTask = subprocess.exited;

			let output: Uint8Array;
			let stderrOutput: string;
			let exitCode: number;
			try {
				[output, stderrOutput, exitCode] = await Promise.all([
					outputTask,
					stderrTask,
					exitTask,
				]);
			} catch (error) {
				if (!controller.signal.aborted) controller.abort(error);
				await Promise.allSettled([outputTask, stderrTask, exitTask]);
				throw error;
			}

			if (exitCode !== 0) {
				logger.error(`[ffmpeg] failed with code ${exitCode}`);
				logger.error(`[ffmpeg] ${stderrOutput.slice(-500)}`);
				return null;
			}
			const sizeMB = (output.byteLength / 1024 / 1024).toFixed(2);
			const total = (performance.now() - t0).toFixed(0);
			logger.info(`[ffmpeg] done: ${sizeMB}MB in ${total}ms total`);

			return new Blob([output.buffer as ArrayBuffer], { type: "video/mp4" });
		} finally {
			controller.signal.removeEventListener("abort", killOnAbort);
		}
	} catch (error) {
		if (!controller.signal.aborted) controller.abort(error);
		if (isResponseTooLargeFailure(error)) throw error;
		const message = error instanceof Error ? error.message : String(error);
		// Called off by the caller, as when another route has already won.
		if (options.signal?.aborted) logger.info(`[ffmpeg] stopped: ${message}`);
		else logger.error(`[ffmpeg] error: ${message}`);
		return null;
	} finally {
		await Promise.all([
			unlink(videoPath).catch(() => {}),
			unlink(audioPath).catch(() => {}),
		]);
	}
};

// A fresh container's first ffmpeg run reads ~120 shared libraries from disk,
// about 0.6s on the server. A throwaway run started before the downloads
// loads them while the network works.
export const warmFfmpeg = (): void => {
	try {
		Bun.spawn(["ffmpeg", "-hide_banner", "-version"], {
			stdout: "ignore",
			stderr: "ignore",
		});
	} catch {
		// The real mux reports a missing ffmpeg.
	}
};

export const mux = async (options: MuxOptions): Promise<Blob | null> => {
	assertPublicHttpUrl(options.videoUrl);
	assertPublicHttpUrl(options.audioUrl);

	const controller = new AbortController();
	const abortFromParent = () => controller.abort(options.signal?.reason);
	if (options.signal?.aborted) abortFromParent();
	else
		options.signal?.addEventListener("abort", abortFromParent, { once: true });
	const timeoutId = setTimeout(
		() => controller.abort("mux deadline exceeded"),
		options.timeout ?? config.ffmpeg.timeout,
	);

	try {
		return await muxSemaphore.withPermit(
			() => muxWithPermit(options, controller),
			controller.signal,
		);
	} catch (error) {
		if (isResponseTooLargeFailure(error)) throw error;
		const message = error instanceof Error ? error.message : String(error);
		// Called off by the caller, as when another route has already won.
		if (options.signal?.aborted) logger.info(`[ffmpeg] stopped: ${message}`);
		else logger.error(`[ffmpeg] error: ${message}`);
		return null;
	} finally {
		clearTimeout(timeoutId);
		options.signal?.removeEventListener("abort", abortFromParent);
	}
};

export type AudioTags = Readonly<{
	artwork?: Uint8Array;
	title?: string;
	performer?: string;
}>;

const tagArgs = (
	mp4: boolean,
	{ artwork, title, performer }: AudioTags,
): string[] => [
	...(title ? ["-metadata", `title=${title}`] : []),
	...(performer ? ["-metadata", `artist=${performer}`] : []),
	...(artwork
		? mp4
			? ["-disposition:v:0", "attached_pic"]
			: [
					"-metadata:s:v",
					"title=Album cover",
					"-metadata:s:v",
					"comment=Cover (front)",
				]
		: []),
	...(mp4
		? ["-movflags", "+faststart", "-f", "mp4"]
		: ["-id3v2_version", "3", "-f", "mp3"]),
];

// Copies an M4A or MP3 file into a plain one, without re-encoding, with the
// cover and the names in it when they are given. The pieces of an HLS stream
// joined in order make a fragmented MP4 whose header knows no length; copied,
// it is a file any player can seek in.
export const remuxAudio = (
	input: Uint8Array,
	type: string,
	tags: AudioTags = {},
	signal?: AbortSignal,
): Promise<Blob> =>
	muxSemaphore.withPermit(async () => {
		const mp4 = type.startsWith("audio/mp4");
		const id = randomBytes(8).toString("hex");
		const inputPath = join(tmpdir(), `remux-in-${id}`);
		const artworkPath = join(tmpdir(), `remux-art-${id}`);
		const outputPath = join(tmpdir(), `remux-out-${id}`);
		try {
			await Promise.all([
				Bun.write(inputPath, input),
				...(tags.artwork ? [Bun.write(artworkPath, tags.artwork)] : []),
			]);
			const subprocess = Bun.spawn(
				[
					"ffmpeg",
					"-y",
					"-loglevel",
					"error",
					"-i",
					inputPath,
					...(tags.artwork
						? ["-i", artworkPath, "-map", "0:a", "-map", "1:v"]
						: ["-map", "0:a"]),
					"-c",
					"copy",
					...tagArgs(mp4, tags),
					outputPath,
				],
				{ stdout: "ignore", stderr: "pipe" },
			);
			const kill = () => {
				try {
					subprocess.kill();
				} catch {}
			};
			signal?.addEventListener("abort", kill, { once: true });
			const timer = setTimeout(kill, config.ffmpeg.timeout);
			try {
				const [stderr, code] = await Promise.all([
					readTail(
						subprocess.stderr as ReadableStream<Uint8Array>,
						MAX_STDERR_BYTES,
					),
					subprocess.exited,
				]);
				if (code !== 0) {
					throw extractionError(
						"DOWNLOAD_FAILED",
						`ffmpeg remux failed with code ${code}: ${stderr.slice(-300)}`,
					);
				}
			} finally {
				clearTimeout(timer);
				signal?.removeEventListener("abort", kill);
			}
			return new Blob([await Bun.file(outputPath).arrayBuffer()], {
				type: mp4 ? "audio/mp4" : "audio/mpeg",
			});
		} finally {
			await Promise.all(
				[inputPath, artworkPath, outputPath].map((path) =>
					unlink(path).catch(() => {}),
				),
			);
		}
	}, signal);
