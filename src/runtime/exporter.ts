import type { ExportPayload } from "../core/export.generated";
import type { ExportResult, ExportStage, WorkerReply, WorkerRequest } from "./protocol";

function runtimeUrl(): string {
	return new URL(`${import.meta.env.BASE_URL}runtime/`, location.origin).href;
}

/** Single package-writer boundary. Cancellation terminates the worker and releases its runtime. */
export class Exporter {
	private worker?: Worker;
	private reject?: (reason: Error) => void;

	/** True while an export waits for the worker. */
	get running(): boolean {
		return this.reject !== undefined;
	}

	/** Starts loading the runtime in the background, so a later export does not wait for it. */
	warmUp(): void {
		if (this.worker) return;
		this.start().postMessage({ type: "warm-up", runtimeUrl: runtimeUrl() } satisfies WorkerRequest);
	}

	/**
	 * Builds one verified package and reports worker stages. Rejects overlapping requests.
	 *
	 * @param overwriteExisting whether importing the package replaces notes with the same ID
	 */
	export(
		payload: ExportPayload,
		overwriteExisting: boolean,
		onStage: (stage: ExportStage) => void,
	): Promise<ExportResult> {
		if (this.reject) return Promise.reject(new Error("An export is already running."));
		const worker = this.worker ?? this.start();
		return new Promise((resolve, reject) => {
			this.reject = reject;
			worker.onmessage = (event: MessageEvent<WorkerReply>) => {
				const message = event.data;
				if (message.type === "status") onStage(message.stage);
				else if (message.type === "complete") {
					this.reject = undefined;
					resolve(message);
				} else {
					this.cancel(new Error(message.message));
				}
			};
			worker.onerror = (event) => {
				event.preventDefault();
				this.cancel(new Error(event.message || "Export worker failed. Retry to reload the runtime."));
			};
			worker.postMessage({
				type: "export",
				payload,
				overwriteExisting,
				runtimeUrl: runtimeUrl(),
			} satisfies WorkerRequest);
		});
	}

	private start(): Worker {
		this.worker = new Worker(new URL("./export.worker.ts", import.meta.url), { type: "module" });
		return this.worker;
	}

	/** Releases the runtime and rejects any pending export; the next export starts a fresh worker. */
	cancel(reason = new Error("Export cancelled. Your TOML is still available.")): void {
		this.worker?.terminate();
		this.worker = undefined;
		this.reject?.(reason);
		this.reject = undefined;
	}
}
