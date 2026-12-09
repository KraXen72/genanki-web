import { createSignal } from "solid-js";
import { registerSW } from "virtual:pwa-register";

/** What this device keeps for offline use. */
export type OfflineState = "off" | "saving" | "saved" | "failed";

/** Chromium's deferred install prompt; other browsers only offer installing from their own menus. */
interface InstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Caches that the pages filled themselves before the service worker stored the whole site. */
const LEGACY_CACHES = ["genanki-web:reader-data:v1", "genanki-web:dictionary-assets:v1"];

/** How often an open page asks the server for a new deploy. */
const UPDATE_INTERVAL_MS = 60 * 60 * 1000;

/** Development builds register no service worker, so they hide the offline controls. */
export const offlineSupported = import.meta.env.PROD && "serviceWorker" in navigator;

const [state, setState] = createSignal<OfflineState>("off");
const [installEvent, setInstallEvent] = createSignal<InstallPromptEvent>();
export const offlineState = state;
export const canInstall = () => installEvent() !== undefined;

let hasUnsavedWork = () => false;
let registered = false;

/**
 * Prepares offline use on page load. A device that already saved the site, or runs it as an
 * installed app, registers the service worker again so it picks up new deploys. Other devices
 * download nothing until the user saves the site or installs the app.
 *
 * Updates download in the background and then reload the page, unless `unsavedWork` reports
 * something a reload would lose; then the update waits until the next page load.
 */
export function setupOffline(unsavedWork?: () => boolean): void {
	if (unsavedWork) hasUnsavedWork = unsavedWork;
	if (!offlineSupported) return;

	for (const name of LEGACY_CACHES) void caches.delete(name);
	addEventListener("beforeinstallprompt", (event) => {
		event.preventDefault();
		setInstallEvent(event as InstallPromptEvent);
	});
	// installing from the browser menu also counts as asking for the offline copy
	addEventListener("appinstalled", () => {
		setInstallEvent(undefined);
		saveOffline();
	});

	if (matchMedia("(display-mode: standalone)").matches) {
		saveOffline();
		return;
	}
	void navigator.serviceWorker.getRegistration().then((registration) => {
		if (registration) saveOffline();
	});
}

/** Registers the service worker, which downloads the whole site for offline use. */
export function saveOffline(): void {
	if (!offlineSupported || registered) return;
	registered = true;
	setState("saving");

	const fail = () => {
		registered = false;
		setState("failed");
	};
	const update = registerSW({
		immediate: true,
		onOfflineReady: () => setState("saved"),
		onNeedRefresh() {
			if (!hasUnsavedWork()) void update();
		},
		// another tab activated the update; this tab keeps its old files until it is safe to reload
		onNeedReload() {
			if (!hasUnsavedWork()) location.reload();
		},
		onRegisteredSW(_url, registration) {
			if (registration) watchForUpdates(registration);
			if (registration?.active) {
				setState("saved");
				return;
			}
			// a dropped connection during the first download discards the new service worker
			const worker = registration?.installing;
			worker?.addEventListener("statechange", () => {
				if (worker.state === "redundant" && state() === "saving") fail();
			});
		},
		onRegisterError: fail,
	});
}

/**
 * Browsers look for a new service worker only when a page loads. An installed app can stay open
 * for days, so the page also checks every hour, when it becomes visible, and when it goes online.
 */
function watchForUpdates(registration: ServiceWorkerRegistration): void {
	const check = () => {
		if (!navigator.onLine || registration.installing) return;
		// a failed check (server down, flaky network) just waits for the next one
		registration.update().catch(() => {});
	};
	setInterval(check, UPDATE_INTERVAL_MS);
	addEventListener("online", check);
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") check();
	});
}

/** Unregisters the service worker and deletes the stored site. */
export async function removeOffline(): Promise<void> {
	const registration = await navigator.serviceWorker.getRegistration();
	await registration?.unregister();
	for (const name of await caches.keys()) {
		if (name.startsWith("workbox-precache")) await caches.delete(name);
	}
	registered = false;
	setState("off");
}

/** Shows the browser's install dialog; the `appinstalled` event then saves the site. */
export async function install(): Promise<void> {
	const event = installEvent();
	if (!event) return;
	await event.prompt();
	if ((await event.userChoice).outcome === "accepted") setInstallEvent(undefined);
}
