import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import envelopeSchema from "../../schemas/envelope.schema.json";
import type { OutputGroup } from "./ValidationOutput";
import { ValidationOutput } from "./ValidationOutput";
import { ExportResult } from "./ExportResult";
import { FileButton } from "./FileButton";
import type { Compilation } from "../core/compiler";
import type { Pack } from "../core/packs";
import type { ExportStage } from "../runtime/protocol";
import type { Download } from "./ExportResult";

/** An idle editor, browser-side compilation, or one of the package worker's stages. */
export type ProcessingStage = "" | "compiling" | ExportStage;
const stageLabels: Record<ProcessingStage, string> = {
	"": "",
	compiling: "Compiling fields…",
	initializing: "Loading local Python runtime…",
	packaging: "Building Anki package…",
	verifying: "Verifying ZIP and SQLite…",
};
/** Fast runs finish before this, so their progress line never flashes and shifts the layout. */
const PROGRESS_DELAY_MS = 400;

const inputActionClass =
	"btn-square h-11 min-h-11 w-11 shrink-0 rounded-md p-0 btn-secondary btn-soft border-secondary/30";

interface BatchEditorProps {
	pack: Pack;
	input: string;
	stage: ProcessingStage;
	error: string;
	compilation?: Compilation;
	download?: Download;
	onEdit: (text: string) => void;
	onOpen: (file: File) => void;
	onValidate: () => void;
	onGenerate: () => void;
	onExportAnyway: () => void;
	onCancel: () => void;
	overwriteExisting: boolean;
	onOverwriteExistingChange: (value: boolean) => void;
}

const overwriteHelp = [
	"Off: importing adds new notes and leaves notes already in your deck as they are, even when a new note has the same ID.",
	"On: notes with the same ID are replaced.",
	"How: when off, the package marks its notes as last edited in 2000, and Anki only updates a note from a newer copy.",
].join("\n");

/**
 * A multi-line tooltip that fits narrow screens. It stays out of the layout until shown, because an
 * invisible tooltip near the right edge would still widen the page. Touch screens have no hover,
 * so a tap shows it while the checkbox has focus.
 */
const helpTooltipClass = [
	"before:max-w-[min(20rem,calc(100vw-2rem))] before:text-left before:whitespace-pre-line",
	"before:hidden after:hidden [&:hover]:before:block [&:hover]:after:block",
	"has-focus-visible:before:block has-focus-visible:after:block",
	"pointer-coarse:has-focus:before:block pointer-coarse:has-focus:after:block",
	"pointer-coarse:has-focus:before:opacity-100 pointer-coarse:has-focus:after:opacity-100",
].join(" ");

/** TOML editor and export progress; input remains in memory through recoverable failures. */
export function BatchEditor(props: BatchEditorProps) {
	const busy = () => !!props.stage;
	const [pasteError, setPasteError] = createSignal("");
	const [pasting, setPasting] = createSignal(false);
	const [showProgress, setShowProgress] = createSignal(false);
	// tracks only whether work runs, so the delay is not restarted at every stage change
	createEffect(
		on(busy, (isBusy) => {
			setShowProgress(false);
			if (!isBusy) return;
			const timer = setTimeout(() => setShowProgress(true), PROGRESS_DELAY_MS);
			onCleanup(() => clearTimeout(timer));
		}),
	);
	const outputGroups = (): OutputGroup[] => {
		const groups: OutputGroup[] = [
			{ tone: "error", lines: props.error.split("\n").filter(Boolean) },
			{ tone: "warning", lines: props.compilation?.reviewWarnings ?? [] },
			{ tone: "notice", lines: props.compilation?.warnings ?? [] },
		];
		return groups.filter((group) => group.lines.length > 0);
	};
	const placeholder = () =>
		[
			`format_version = ${envelopeSchema.properties.format_version.const}`,
			`template = ${JSON.stringify(props.pack.manifest.key)}`,
			`template_version = ${props.pack.manifest.input_version}`,
			"",
			"[[notes]]",
			"…",
		].join("\n");

	async function pasteClipboard() {
		setPasteError("");
		setPasting(true);
		try {
			const text = await navigator.clipboard.readText();
			if (!busy()) props.onEdit(text);
		} catch {
			setPasteError("Clipboard unavailable. Paste directly into the TOML editor.");
		} finally {
			setPasting(false);
		}
	}

	return (
		<section class="min-w-0">
			<div>
				<div class="mb-4 flex h-11 items-center justify-between gap-3">
					<h2 class="text-lg font-normal">TOML</h2>
					<div class="flex items-center gap-2">
						<FileButton
							label="Open TOML"
							icon="lucide--folder-open"
							iconOnly
							class={inputActionClass}
							accept=".toml,text/plain"
							disabled={busy() || pasting()}
							onSelect={props.onOpen}
						/>
						<button
							type="button"
							class={`btn ${inputActionClass}`}
							aria-label="Paste TOML from clipboard"
							title="Paste TOML from clipboard"
							disabled={busy() || pasting()}
							onClick={pasteClipboard}
						>
							<span class="iconify lucide--clipboard-paste size-5 shrink-0" aria-hidden="true" />
						</button>
					</div>
				</div>
				<Show when={pasteError()}>
					<p class="mb-3 text-[15px] text-warning" role="status">
						{pasteError()}
					</p>
				</Show>
				<label class="sr-only" for="toml">
					Paste the completed TOML batch
				</label>
				<textarea
					id="toml"
					class="textarea min-h-88 w-full resize-y rounded-md border-base-content/20 bg-base-100 p-3.5 sm:p-5 font-mono text-[15px] leading-relaxed focus:border-primary/60 focus:outline-primary/30"
					spellcheck={false}
					disabled={busy()}
					value={props.input}
					onInput={(event) => props.onEdit(event.currentTarget.value)}
					placeholder={placeholder()}
				/>
				<div class="mt-5 flex flex-wrap items-center gap-3">
					<button
						type="button"
						class="btn btn-outline shrink-0 whitespace-nowrap rounded-md border-base-content/20 text-[17px] font-bold shadow-none"
						disabled={busy() || !props.input.trim()}
						onClick={props.onValidate}
					>
						<span class="iconify lucide--check size-5" aria-hidden="true" />
						Validate
					</button>
					<button
						type="button"
						class="btn btn-primary shrink-0 whitespace-nowrap rounded-md text-[17px] font-bold shadow-none"
						disabled={busy() || !props.input.trim()}
						onClick={props.onGenerate}
					>
						<span class="iconify lucide--package size-5 shrink-0" aria-hidden="true" />
						Generate .apkg
					</button>
					<Show when={busy()}>
						<button
							type="button"
							class="btn btn-ghost shrink-0 whitespace-nowrap text-[17px] font-bold"
							onClick={props.onCancel}
						>
							Cancel
						</button>
					</Show>
					<label
						class={`tooltip tooltip-bottom tooltip-start flex cursor-pointer items-center gap-2 text-[15px] ${helpTooltipClass}`}
						data-tip={overwriteHelp}
					>
						<input
							type="checkbox"
							class="checkbox checkbox-sm checkbox-primary"
							checked={props.overwriteExisting}
							disabled={busy()}
							aria-describedby="overwrite-help"
							onChange={(event) => props.onOverwriteExistingChange(event.currentTarget.checked)}
						/>
						Overwrite existing notes
						<span id="overwrite-help" class="sr-only">
							{overwriteHelp}
						</span>
					</label>
				</div>
				<div aria-live="polite" aria-atomic="true">
					<Show when={showProgress() ? props.stage : ""}>
						{(stage) => (
							<p class="mt-5 flex items-center gap-3 text-[15px] text-base-content/80">
								<span class="loading loading-spinner loading-sm shrink-0 text-primary" />
								<span class="min-w-0">{stageLabels[stage()]}</span>
							</p>
						)}
					</Show>
					<Show when={props.compilation} fallback={<ValidationOutput groups={outputGroups()} />}>
						{(compilation) => (
							<ExportResult
								compilation={compilation()}
								download={props.download}
								busy={busy()}
								onExportAnyway={props.onExportAnyway}
							>
								<ValidationOutput groups={outputGroups()} />
							</ExportResult>
						)}
					</Show>
				</div>
			</div>
		</section>
	);
}
