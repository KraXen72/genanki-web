import { Match, Show, Switch } from "solid-js";
import { canInstall, install, offlineState, offlineSupported, removeOffline, saveOffline } from "../pwa";

const isIos =
	/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/**
 * Buttons to install the app or save the site for offline use, with the download size.
 *
 * `class` adds classes to the row holding the buttons and status text.
 */
export function OfflineControls(props: { button: string; class?: string }) {
	const size = `≈ ${__BUILD_INFO__.offlineMegabytes} MB`;

	return (
		<Show when={offlineSupported}>
			<div class={`flex flex-wrap items-center gap-x-3 gap-y-2 ${props.class ?? ""}`}>
				<Switch>
					<Match when={offlineState() === "saved"}>
						<span class="flex items-center gap-1.5 text-success">
							<span class="iconify lucide--cloud-check size-5" aria-hidden="true" />
							Available offline
						</span>
						<button type="button" class={`${props.button} btn-ghost`} onClick={() => void removeOffline()}>
							Remove
						</button>
					</Match>
					<Match when={offlineState() === "saving"}>
						<span class="flex items-center gap-2" role="status">
							<span class="loading loading-spinner loading-sm" aria-hidden="true" />
							Downloading {size} for offline use…
						</span>
					</Match>
					<Match when={true}>
						<Show when={canInstall()}>
							<button type="button" class={props.button} onClick={() => void install()}>
								<span class="iconify lucide--monitor-down size-5" aria-hidden="true" />
								Install app
							</button>
						</Show>
						<button type="button" class={props.button} onClick={saveOffline}>
							<span class="iconify lucide--cloud-download size-5" aria-hidden="true" />
							Save offline
						</button>
						<span class="min-w-24 flex-1 text-sm leading-tight text-base-content/65">{size}, also when installed</span>
						<Show when={offlineState() === "failed"}>
							<span class="text-sm text-error" role="alert">
								The download stopped. Try again with a connection.
							</span>
						</Show>
					</Match>
				</Switch>
			</div>
			<Show when={isIos && offlineState() !== "saved"}>
				<p class="mt-1 basis-full text-sm text-base-content/65">To install on iPhone: Share → Add to Home Screen.</p>
			</Show>
		</Show>
	);
}
