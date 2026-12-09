import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// only production builds register the service worker
test.skip(!process.env.E2E_PRODUCTION, "The service worker exists only in production builds.");
test.use({ serviceWorkers: "allow" });

const toml = `format_version = 1
template = "russian-vocabulary"
template_version = 3

[[notes]]
id = "ru:книга:general"
source = "Lesson 1"
kind = "pod.m:ž"
word = "кни́га"

[[notes.meanings]]
sk = "kniha"
en = "book"
sentence = "Э́то моя́ кни́га."
translation = "Toto je moja kniha."
`;

/** Waits until the service worker has stored the whole site and controls the page. */
async function waitForOfflineReady(page: Page) {
	await page.waitForFunction(async () => {
		const registration = await navigator.serviceWorker.ready;
		return registration.active?.state === "activated" && navigator.serviceWorker.controller !== null;
	});
}

test("after saving the site offline, the reader and the generator work without a connection", async ({
	page,
	context,
	browserName,
}) => {
	test.skip(browserName !== "chromium", "Playwright's offline mode in Firefox also bypasses the service worker.");
	await page.route("https://audio.tatoeba.org/**", (route) => route.abort());
	await page.goto("./");
	expect(await page.evaluate(() => navigator.serviceWorker.getRegistration())).toBeUndefined();
	await page.getByRole("button", { name: "Save offline" }).click();
	await expect(page.getByText("Available offline")).toBeVisible({ timeout: 60_000 });
	await waitForOfflineReady(page);
	await context.setOffline(true);

	// the reader was never opened online, and a high level needs shards of the rarer buckets
	await page.goto("./reader.html");
	const settings = page.getByRole("dialog");
	await settings.getByRole("radio", { name: "16,000 words" }).click();
	await settings.getByRole("button", { name: "Close settings" }).first().click();
	await expect(page.locator(".reader-sentence")).toBeVisible();
	await page.getByRole("button", { name: "Show answer" }).click();
	await expect(page.locator(".reader-translation")).toHaveText(/[a-z]/i);

	// validation needs the Russian dictionaries; the export needs the Pyodide runtime
	await page.goto("./");
	await page.getByLabel("Paste the completed TOML batch").fill(toml);
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible({ timeout: 90_000 });
	await expect(page.getByRole("alert")).toHaveCount(0);
});
