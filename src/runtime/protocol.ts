import type { ExportPayload } from "../core/export.generated";

/** Progress stages reported by the package worker, after browser-side compilation. */
export type ExportStage = "initializing" | "packaging" | "verifying";

/** Verified package bytes, and the time from the export request to the verified package. */
export interface ExportResult {
	bytes: ArrayBuffer;
	elapsedMs: number;
}

/**
 * A request to start loading the runtime ahead of an export, or one compiled batch to package.
 * `runtimeUrl` is the same-origin directory containing the pinned runtime. Without
 * `overwriteExisting`, importing the package leaves notes already in the collection unchanged.
 */
export type WorkerRequest =
	| { type: "warm-up"; runtimeUrl: string }
	| { type: "export"; payload: ExportPayload; overwriteExisting: boolean; runtimeUrl: string };

/** Worker progress, a verified package, or a recoverable failure. */
export type WorkerReply =
	| { type: "status"; stage: ExportStage }
	| ({ type: "complete" } & ExportResult)
	| { type: "error"; message: string };
