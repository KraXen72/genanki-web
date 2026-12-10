/// <reference lib="webworker" />

import lock from "../../runtime.lock.json";
import { errorMessage } from "../core/errors";
import adapter from "./adapter.py?raw";
import bootstrap from "./bootstrap.py?raw";
import type { PyodideInterface } from "pyodide";
import type { ExportPayload } from "../core/export.generated";
import type { ExportStage, WorkerReply, WorkerRequest } from "./protocol";

// the client terminates this worker after any error, so a failed startup is never retried here
let runtime: Promise<PyodideInterface> | undefined;
let ready = false;
/** A startup failure seen while no export was waiting, reported to the next export. */
let startupError: string | undefined;

function send(message: WorkerReply, transfer: Transferable[] = []) {
	self.postMessage(message, transfer);
}

function status(stage: ExportStage) {
	send({ type: "status", stage });
}

function reportError(error: unknown) {
	send({ type: "error", message: errorMessage(error) });
}

// Pyodide can reject an internal asset promise while its main initialization stays pending.
// Forward that failure so the client can terminate this worker and offer a clean retry.
self.addEventListener("unhandledrejection", (event) => {
	event.preventDefault();
	startupError = errorMessage(event.reason);
	reportError(event.reason);
});

function startRuntime(runtimeUrl: string): Promise<PyodideInterface> {
	runtime ??= initialize(runtimeUrl).then((pyodide) => {
		ready = true;
		return pyodide;
	});
	return runtime;
}

async function initialize(runtimeUrl: string): Promise<PyodideInterface> {
	const { loadPyodide } = await import(/* @vite-ignore */ `${runtimeUrl}pyodide.mjs`);
	const pyodide: PyodideInterface = await loadPyodide({
		indexURL: runtimeUrl,
		packageBaseUrl: runtimeUrl,
	});
	await pyodide.loadPackage(["micropip", "pyyaml"]);
	pyodide.globals.set(
		"_wheel_urls",
		lock.wheels.map((wheel) => `${runtimeUrl}${wheel.file}`),
	);
	try {
		await pyodide.runPythonAsync(bootstrap);
		await pyodide.runPythonAsync(adapter);
	} finally {
		pyodide.globals.delete("_wheel_urls");
	}
	return pyodide;
}

/** Copies package bytes out of Python-owned memory before releasing the proxy. */
function buildPackage(pyodide: PyodideInterface, payload: ExportPayload, overwriteExisting: boolean): ArrayBuffer {
	try {
		pyodide.globals.set("_payload_json", JSON.stringify(payload));
		pyodide.globals.set("_report", status);
		pyodide.globals.set("_overwrite_existing", overwriteExisting);
		const result = pyodide.runPython("build_package(_payload_json, _report, _overwrite_existing)");
		try {
			const bytes: Uint8Array<ArrayBuffer> = result.toJs().slice();
			return bytes.buffer;
		} finally {
			result.destroy();
		}
	} finally {
		pyodide.globals.delete("_payload_json");
		pyodide.globals.delete("_report");
		pyodide.globals.delete("_overwrite_existing");
	}
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
	const request = event.data;
	if (request.type === "warm-up") {
		startRuntime(request.runtimeUrl).catch((error) => {
			// the next export reports this failure
			startupError = errorMessage(error);
		});
		return;
	}

	const start = performance.now();
	try {
		if (startupError) throw new Error(startupError);
		if (!ready) status("initializing");
		const pyodide = await startRuntime(request.runtimeUrl);
		const buffer = buildPackage(pyodide, request.payload, request.overwriteExisting);
		send({ type: "complete", bytes: buffer, elapsedMs: performance.now() - start }, [buffer]);
	} catch (error) {
		reportError(error);
	}
};
