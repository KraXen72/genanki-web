import { createSignal, For, Show } from "solid-js";

/** Lines of one diagnostic severity: errors block export, warnings need confirmation, notices do not. */
export interface OutputGroup {
	tone: "error" | "warning" | "notice";
	lines: readonly string[];
}

const toneClasses: Record<OutputGroup["tone"], string> = {
	error: "text-(--flexoki-red-dim)",
	warning: "text-(--flexoki-yellow-dim)",
	notice: "text-base-content",
};

/** Lines as shown and copied, e.g. `[warning] note "ru:книга:general", Sentence1: …`. */
function prefixed(group: OutputGroup): string[] {
	return group.lines.map((line) => `[${group.tone}] ${line}`);
}

/** All errors, warnings and notices in one scrollable card, copied together with one button. */
export function ValidationOutput(props: { groups: readonly OutputGroup[] }) {
	const [status, setStatus] = createSignal<"ready" | "copied" | "failed">("ready");
	const text = () => props.groups.flatMap(prefixed).join("\n");
	const hasErrors = () => props.groups.some((group) => group.tone === "error");

	async function copy() {
		try {
			await navigator.clipboard.writeText(text());
			setStatus("copied");
		} catch {
			setStatus("failed");
		}
	}

	return (
		<Show when={props.groups.length}>
			<section
				class="mt-5 rounded-box border border-base-content/20 bg-base-100"
				role={hasErrors() ? "alert" : "status"}
				aria-label="Validation output"
			>
				<div class="flex items-center justify-between gap-3 border-b border-base-content/20 px-4 py-2">
					<span class="text-lg">Validation output</span>
					<button
						type="button"
						class="btn btn-primary btn-sm text-[17px] font-bold shrink-0 rounded-md"
						aria-label="Copy all errors and warnings"
						title="Copy all errors and warnings"
						onClick={copy}
					>
						<span class="iconify lucide--copy size-4" aria-hidden="true" />
						{status() === "copied" ? "Copied" : "Copy"}
					</button>
				</div>
				<Show when={status() === "failed"}>
					<label class="block border-b border-base-content/20 px-4 py-3 text-sm">
						Clipboard unavailable; select and copy the diagnostics.
						<textarea
							class="textarea mt-2 w-full font-mono text-sm"
							aria-label="Errors and warnings to copy"
							readonly
							value={text()}
							onFocus={(event) => event.currentTarget.select()}
						/>
					</label>
				</Show>
				<div
					class="max-h-[17rem] space-y-3 overflow-y-auto px-4 py-3 text-[15px] wrap-anywhere scrollbar-thin"
					// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need focus to scroll the list
					tabindex="0"
				>
					<For each={props.groups}>
						{(group) => (
							<ul class={`space-y-1 ${toneClasses[group.tone]}`}>
								<For each={prefixed(group)}>{(line) => <li class="whitespace-pre">{line}</li>}</For>
							</ul>
						)}
					</For>
				</div>
			</section>
		</Show>
	);
}
