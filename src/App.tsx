import type { JSX } from "solid-js";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { OfflineControls } from "./components/OfflineControls";
import { BatchEditor } from "./components/BatchEditor";
import { TemplatePicker } from "./components/TemplatePicker";
import { ThemePicker } from "./components/ThemePicker";
import { compileBatch } from "./core/compiler";
import { errorMessage } from "./core/errors";
import { bundledPacks, importPack } from "./core/packs";
import { assemblePrompt } from "./core/prompt";
import { formatLimit, LIMITS } from "./core/validation";
import { setupOffline } from "./pwa";
import { Exporter } from "./runtime/exporter";
import { preloadValidators } from "./validators";
import type { ProcessingStage } from "./components/BatchEditor";
import type { Download } from "./components/ExportResult";
import type { Compilation } from "./core/compiler";
import type { Pack } from "./core/packs";

type BatchAction = "validate" | "export" | "export-reviewed";

/** A collapsible footer topic; closed by default so the footer stays short. */
function FooterSection(props: { title: string; children: JSX.Element }) {
	return (
		<details class="group">
			<summary class="flex cursor-pointer list-none items-center justify-between gap-3 py-2.5 font-medium text-base-content/85 hover:text-base-content [&::-webkit-details-marker]:hidden">
				{props.title}
				<span
					class="iconify lucide--chevron-down size-4 transition-transform group-open:rotate-180"
					aria-hidden="true"
				/>
			</summary>
			<div class="space-y-2 pb-3">{props.children}</div>
		</details>
	);
}

/** Coordinates session-only inputs, compilation, and cancellable package downloads. */
function App() {
	const bundled = bundledPacks();
	const [packs, setPacks] = createSignal(bundled);
	const [selectedKey, setSelectedKey] = createSignal("russian-vocabulary");
	const [input, setInput] = createSignal("");
	const [isFileInput, setIsFileInput] = createSignal(false);
	const [error, setError] = createSignal("");
	const [notice, setNotice] = createSignal("");
	const [importError, setImportError] = createSignal("");
	const [promptFallback, setPromptFallback] = createSignal("");
	const [compilation, setCompilation] = createSignal<Compilation>();
	const [stage, setStage] = createSignal<ProcessingStage>("");
	const [download, setDownload] = createSignal<Download>();
	// off by default: a re-mined word must not replace a note that has a better sentence
	const [overwriteExisting, setOverwriteExisting] = createSignal(false);

	const exporter = new Exporter();
	const selectedPack = () => packs().find((pack) => pack.manifest.key === selectedKey())!;
	// TOML and imported packs live only in memory, so an update reload waits until both are gone
	setupOffline(() => input().trim() !== "" || packs() !== bundled);
	createEffect(() => preloadValidators(selectedPack()));
	let operation = 0;

	function releaseDownload() {
		const previous = download();
		if (previous) URL.revokeObjectURL(previous.url);
		setDownload(undefined);
	}

	function clearResult() {
		releaseDownload();
		setCompilation(undefined);
		setError("");
	}

	function editInput(text: string, fromFile = false) {
		// someone editing a batch will probably export it, so the runtime starts loading now
		exporter.warmUp();
		clearResult();
		setInput(text);
		setIsFileInput(fromFile);
	}

	function selectPack(key: string) {
		setSelectedKey(key);
		setPromptFallback("");
		setNotice("");
		setImportError("");
	}

	async function copyPrompt() {
		const text = assemblePrompt(selectedPack());

		try {
			await navigator.clipboard.writeText(text);
			setNotice("LLM prompt copied. Paste it into your conversation.");
			setPromptFallback("");
		} catch {
			setPromptFallback(text);
			setNotice("Clipboard access is unavailable. Select and copy the prompt below.");
		}
	}

	async function openToml(file: File) {
		try {
			if (file.size > LIMITS.inputBytes) throw new Error(`TOML file exceeds ${formatLimit(LIMITS.inputBytes)}.`);
			const buffer = await file.arrayBuffer();
			const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
			editInput(text, true);
		} catch (error) {
			setError(errorMessage(error));
		}
	}

	function addPack(imported: Pack) {
		const { key, model } = imported.manifest;
		if (packs().some((pack) => pack.manifest.key === key)) {
			throw new Error(`Template key "${key}" is already loaded. Reload to reset imported packs.`);
		}
		if (packs().some((pack) => pack.manifest.model.id === model.id)) {
			throw new Error("This pack reuses the model ID of another loaded pack. Use a unique model ID.");
		}

		setPacks([...packs(), imported]);
		selectPack(key);
		clearResult();
	}

	async function openPack(file: File) {
		setImportError("");
		try {
			if (file.size > LIMITS.packBytes) throw new Error(`Pack ZIP exceeds ${formatLimit(LIMITS.packBytes)}.`);
			const bytes = new Uint8Array(await file.arrayBuffer());
			const imported = importPack(bytes);
			addPack(imported);
			setNotice(`Imported ${imported.manifest.name} for this session.`);
		} catch (error) {
			setImportError(errorMessage(error));
		}
	}

	async function processBatch(action: BatchAction) {
		const currentOperation = ++operation;
		exporter.warmUp();
		clearResult();
		setStage("compiling");

		try {
			const result = await compileBatch(input(), packs(), !isFileInput());
			if (currentOperation !== operation) return;
			setCompilation(result);
			selectPack(result.payload.packKey);

			const needsReview = result.reviewWarnings.length > 0 && action !== "export-reviewed";
			if (action === "validate" || needsReview) return;

			const output = await exporter.export(result.payload, overwriteExisting(), setStage);
			if (currentOperation !== operation) return;
			const blob = new Blob([output.bytes], { type: "application/octet-stream" });
			setDownload({
				url: URL.createObjectURL(blob),
				name: result.filename,
				size: output.bytes.byteLength,
				seconds: (output.elapsedMs / 1000).toFixed(1),
			});
		} catch (error) {
			if (currentOperation === operation) setError(errorMessage(error));
		} finally {
			if (currentOperation === operation) setStage("");
		}
	}

	function cancelBatch() {
		// ignore any compilation/export completion that arrives after cancellation
		operation++;
		setStage("");
		if (!exporter.running) {
			// compilation runs on this page, so the idle worker keeps its loaded runtime
			setError("Cancelled. Your TOML is still available; you can retry.");
			return;
		}
		exporter.cancel();
		setError("Export cancelled. Your TOML is still available; you can retry.");
	}

	onCleanup(() => {
		exporter.cancel();
		releaseDownload();
	});

	return (
		<main class="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-14">
			<div class="mb-9">
				<div class="flex items-start justify-between gap-4">
					<h1 class="mb-4 text-4xl font-medium tracking-[-0.055em] sm:text-5xl">
						<span class="text-primary">genanki</span> <span class="text-base-content dark:text-[#fffcf0]">web</span>
					</h1>
					<ThemePicker />
				</div>
				<p class="max-w-3xl text-base leading-relaxed text-base-content/80">
					Ask your LLM for translations, example sentences, or other note content in TOML. Paste the TOML here to
					validate it and create an Anki package{" "}
					<code class="rounded bg-base-300/60 px-1.5 py-0.5 text-primary">.apkg</code>.
				</p>
			</div>
			<div class="grid items-start gap-7 md:grid-cols-[260px_minmax(0,1fr)] md:gap-x-10 md:gap-y-6 lg:gap-x-14">
				<TemplatePicker
					packs={packs()}
					selected={selectedPack()}
					busy={!!stage()}
					onSelect={selectPack}
					onCopy={copyPrompt}
					importError={importError()}
					onImport={openPack}
				/>
				<BatchEditor
					pack={selectedPack()}
					input={input()}
					stage={stage()}
					error={error()}
					compilation={compilation()}
					download={download()}
					onEdit={editInput}
					onOpen={openToml}
					onValidate={() => processBatch("validate")}
					onGenerate={() => processBatch("export")}
					onExportAnyway={() => processBatch("export-reviewed")}
					onCancel={cancelBatch}
					overwriteExisting={overwriteExisting()}
					onOverwriteExistingChange={(value) => {
						// a package built with the other setting would import differently
						releaseDownload();
						setOverwriteExisting(value);
					}}
				/>
				<Show when={notice()}>
					<p class="text-[15px] text-primary md:col-start-2" role="status">
						{notice()}
					</p>
				</Show>
				<Show when={promptFallback()}>
					<section class="min-w-0 md:col-start-2">
						<label class="mb-3" for="prompt">
							LLM instructions
						</label>
						<textarea
							id="prompt"
							class="textarea min-h-80 w-full bg-base-100 font-mono"
							readonly
							value={promptFallback()}
							onFocus={(event) => event.currentTarget.select()}
						/>
					</section>
				</Show>
				<footer class="space-y-5 border-t border-base-content/15 pt-6 text-[15px] leading-relaxed text-base-content/75 md:col-start-2">
					<div class="flex flex-col gap-5 md:flex-row md:flex-wrap md:items-center md:gap-3">
						<nav class="flex flex-wrap gap-3" aria-label="More pages">
							<a
								class="btn btn-outline border-base-content/20 bg-base-100 text-base-content"
								href={`${import.meta.env.BASE_URL}docs.html`}
								target="_blank"
								rel="noopener noreferrer"
							>
								<span class="iconify lucide--book-open size-5" aria-hidden="true" />
								Template docs
								<span class="iconify lucide--arrow-up-right size-4" aria-hidden="true" />
								<span class="sr-only">(opens in a new tab)</span>
							</a>
							<a
								class="btn btn-outline border-base-content/20 bg-base-100 text-base-content"
								href={`${import.meta.env.BASE_URL}reader.html`}
							>
								<span class="iconify lucide--book-open-text size-5" aria-hidden="true" />
								genanki read
							</a>
						</nav>
						<OfflineControls
							button="btn btn-outline border-base-content/20 bg-base-100 text-base-content"
							class="md:contents"
						/>
					</div>
					<div class="divide-y divide-base-content/10 border-y border-base-content/10">
						<FooterSection title="Importing into Anki">
							<p>
								Packages use the <code>genanki</code> Python library in Pyodide. Import the downloaded package into Anki
								or AnkiDroid. Russian TTS requires AnkiDroid <code>2.17+</code> and a Russian voice.
							</p>
							<p>
								A note's ID decides which note in Anki it is. By default, importing only adds new notes and leaves notes
								with the same ID unchanged, so a re-mined word keeps its original sentence. To update notes you already
								imported, tick <strong>Overwrite existing notes</strong> before generating the package.
							</p>
						</FooterSection>
						<FooterSection title="Data sources and licenses">
							<p>
								The Russian checks use data from{" "}
								<a class="link" href="https://en.wiktionary.org" target="_blank" rel="noreferrer">
									Wiktionary
								</a>{" "}
								and{" "}
								<a class="link" href="https://en.openrussian.org" target="_blank" rel="noreferrer">
									OpenRussian
								</a>{" "}
								(CC BY-SA 4.0). genanki read uses sentences from{" "}
								<a class="link" href="https://tatoeba.org" target="_blank" rel="noreferrer">
									Tatoeba
								</a>{" "}
								(CC BY 2.0 FR),{" "}
								<a class="link" href="https://opus.nlpl.eu" target="_blank" rel="noreferrer">
									OpenSubtitles via OPUS
								</a>{" "}
								and the{" "}
								<a class="link" href="https://wortschatz.uni-leipzig.de" target="_blank" rel="noreferrer">
									Leipzig Corpora Collection
								</a>
								, word ranks from{" "}
								<a class="link" href="https://github.com/rspeer/wordfreq" target="_blank" rel="noreferrer">
									wordfreq
								</a>{" "}
								(CC BY-SA 4.0), stress marks from{" "}
								<a class="link" href="https://github.com/Den4ikAI/ruaccent" target="_blank" rel="noreferrer">
									ruaccent
								</a>{" "}
								(MIT), and translations from{" "}
								<a class="link" href="https://github.com/Helsinki-NLP/Opus-MT" target="_blank" rel="noreferrer">
									OPUS-MT
								</a>{" "}
								(CC BY 4.0). Licenses and details are in the{" "}
								<a
									class="link"
									href="https://github.com/KraXen72/genanki-web/blob/main/docs/third-party-notices.md"
									target="_blank"
									rel="noreferrer"
								>
									third-party notices
								</a>
								.
							</p>
						</FooterSection>
					</div>
					<p class="font-mono text-sm text-base-content/55" data-testid="build-info">
						build {__BUILD_INFO__.commit} · genanki {__BUILD_INFO__.genanki} · {__BUILD_INFO__.timestamp}
					</p>
				</footer>
			</div>
		</main>
	);
}

export default App;
