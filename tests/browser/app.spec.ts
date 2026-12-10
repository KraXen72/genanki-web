import { expect, test } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { strToU8, zipSync } from "fflate";
import { parse, stringify } from "smol-toml";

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

test("exports locally, downloads verified packages, retries, and clears on reload", async ({
	page,
	context,
}, testInfo) => {
	const externalRequests: string[] = [];
	const pageErrors: string[] = [];
	const baseURL = testInfo.project.use.baseURL!;
	context.on("request", (request) => {
		const url = request.url();
		if (!url.startsWith("blob:") && new URL(url).origin !== new URL(baseURL).origin) {
			externalRequests.push(url);
		}
	});
	page.on("pageerror", (error) => pageErrors.push(error.message));
	await page.goto("./");
	await expect(page.getByRole("heading", { name: "TOML", exact: true })).toBeVisible();
	await page.getByLabel("Paste the completed TOML batch").fill(toml);
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();
	await expect(page.getByText("Ruština::Vocabulary::Lesson 1", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("button", { name: "Generate .apkg" })).toBeEnabled({
		timeout: 90_000,
	});
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible();
	await expect(page.getByRole("link", { name: "Download .apkg" })).toHaveAttribute(
		"download",
		"lesson_1__russian_vocabulary.apkg",
	);
	const firstDownload = page.waitForEvent("download");
	await page.getByRole("link", { name: "Download .apkg" }).click();
	await (await firstDownload).saveAs(testInfo.outputPath("first.apkg"));

	await page.getByLabel("Paste the completed TOML batch").fill(toml.replace('kniha"', 'knižka"'));
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible();
	const secondDownload = page.waitForEvent("download");
	await page.getByRole("link", { name: "Download .apkg" }).click();
	await (await secondDownload).saveAs(testInfo.outputPath("updated.apkg"));
	execFileSync("python3", [
		"tests/inspect_package.py",
		testInfo.outputPath("first.apkg"),
		testInfo.outputPath("updated.apkg"),
	]);
	expect(externalRequests).toEqual([]);
	expect(pageErrors).toEqual([]);
	if (process.env.UPDATE_SCREENSHOT && testInfo.project.name === "chromium") {
		await page.setViewportSize({ width: 1920, height: 1080 });
		await page.getByRole("button", { name: "Dark theme", exact: true }).click();
		await page.locator("#toml").evaluate((element) => {
			element.scrollTop = 0;
		});
		await page.screenshot({ path: "docs/screenshot.png", animations: "disabled" });
	}
	await page.reload();
	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue("");
});

test("reports invalid fields without losing input and recovers", async ({ page }) => {
	await page.goto("./");
	const editor = page.getByLabel("Paste the completed TOML batch");
	const invalid = toml.replace('word = "кни́га"', "word = 42");
	await editor.fill(invalid);
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByRole("alert")).toContainText("notes.0.word");
	await expect(editor).toHaveValue(invalid);
	await editor.fill(toml);
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByText("Batch valid")).toBeVisible();
});

test("copies the selected schema-derived prompt and offers a clipboard fallback", async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: async (text: string) => {
					(window as any).copiedPrompt = text;
				},
			},
			configurable: true,
		});
	});
	await page.goto("./");
	await page.getByLabel("Note type").selectOption("basic");
	await page.getByRole("button", { name: "Copy LLM prompt" }).click();
	const copied = await page.evaluate(() => (window as any).copiedPrompt as string);
	expect(copied).toContain("## Session");
	expect(copied).toContain("question");
	expect(copied).toMatch(/template = "basic"/);
	expect(copied).toMatch(/```$/);

	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: async () => {
					throw new Error("Denied");
				},
			},
		});
	});
	await page.getByRole("button", { name: "Copy LLM prompt" }).click();
	await expect(page.getByLabel("LLM instructions")).toHaveValue(copied);
});

test("opens plain TOML files and accepts a single outer fence only on paste", async ({ page }) => {
	await page.goto("./");
	const upload = page.getByLabel("Open TOML", { exact: true });
	await upload.setInputFiles({
		name: "notes.toml",
		mimeType: "text/plain",
		buffer: Buffer.from(toml),
	});
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();

	const fenced = `\`\`\`toml\n${toml}\n\`\`\``;
	await upload.setInputFiles({
		name: "notes.toml",
		mimeType: "text/plain",
		buffer: Buffer.from(fenced),
	});
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByRole("alert")).toBeVisible();
	await page.getByLabel("Paste the completed TOML batch").fill(fenced);
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();
});

test("replaces file input with clipboard TOML, including an empty clipboard", async ({
	page,
	context,
	browserName,
}) => {
	test.skip(browserName !== "chromium", "Clipboard permissions require Chromium.");
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await page.goto("./");
	await page.getByLabel("Open TOML", { exact: true }).setInputFiles({
		name: "old.toml",
		mimeType: "text/plain",
		buffer: Buffer.from(toml.replace('word = "кни́га"', "word = 42")),
	});
	const fenced = `\`\`\`toml\n${toml}\n\`\`\``;
	await page.evaluate((text) => navigator.clipboard.writeText(text), fenced);

	await page.getByRole("button", { name: "Paste TOML from clipboard" }).click();
	await page.getByRole("button", { name: "Validate", exact: true }).click();

	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue(fenced);
	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();

	await page.evaluate(() => navigator.clipboard.writeText(""));
	await page.getByRole("button", { name: "Paste TOML from clipboard" }).click();

	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue("");
	await expect(page.getByRole("button", { name: "Validate", exact: true })).toBeDisabled();
	await expect(page.getByText("Batch valid", { exact: true })).toHaveCount(0);
});

test("preserves editor contents when clipboard reading fails", async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: {
				readText: async () => {
					throw new Error("Denied");
				},
			},
		});
	});
	await page.goto("./");
	await page.getByLabel("Paste the completed TOML batch").fill(toml);

	await page.getByRole("button", { name: "Paste TOML from clipboard" }).click();

	await expect(page.getByRole("status")).toContainText("Clipboard unavailable");
	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue(toml);
	await expect(page.getByRole("button", { name: "Paste TOML from clipboard" })).toBeEnabled();
});

for (const width of [320, 360, 390]) {
	test(`keeps export controls readable while busy at ${width}px`, async ({ page }) => {
		const { promise: runtimeHeld, resolve: releaseRuntime } = Promise.withResolvers<void>();
		await page.route("**/runtime/pyodide.asm.wasm", async (route) => {
			await runtimeHeld;
			await route.abort();
		});
		await page.setViewportSize({ width, height: 844 });
		await page.goto("./");
		await page.getByLabel("Paste the completed TOML batch").fill(toml);

		await page.getByRole("button", { name: "Generate .apkg" }).click();
		await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();

		for (const name of ["Validate", "Generate .apkg", "Cancel"]) {
			const button = page.getByRole("button", { name, exact: true });
			const bounds = await button.evaluate((element) => {
				const box = element.getBoundingClientRect();
				const text = [...element.childNodes].find(
					(node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
				)!;
				const range = document.createRange();
				range.selectNodeContents(text);
				const lines = [...range.getClientRects()];
				return {
					left: box.left,
					right: box.right,
					singleLine: lines.every((line) => Math.abs(line.top - lines[0].top) < 1),
					textFits: lines.every((line) => line.top >= box.top && line.bottom <= box.bottom),
				};
			});
			expect(bounds.left).toBeGreaterThanOrEqual(0);
			expect(bounds.right).toBeLessThanOrEqual(width);
			expect(bounds.singleLine).toBe(true);
			expect(bounds.textFits).toBe(true);
		}
		await expect(page.getByLabel("Open TOML", { exact: true })).toBeDisabled();
		await expect(page.getByRole("button", { name: "Paste TOML from clipboard" })).toBeDisabled();

		await page.getByRole("button", { name: "Cancel", exact: true }).click();
		releaseRuntime();
		await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue(toml);
	});
}

test("cancels, retains input, and retries with a fresh worker", async ({ page }) => {
	await page.goto("./");
	await page.getByLabel("Paste the completed TOML batch").fill(toml);
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(page.getByRole("alert")).toContainText("cancelled");
	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue(toml);
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("button", { name: "Generate .apkg" })).toBeEnabled();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible();
});

test("loads the runtime once a batch is edited, and recovers from unavailable runtime assets", async ({
	page,
	context,
}, testInfo) => {
	const runtimeRequests: string[] = [];
	const base = testInfo.project.use.baseURL!.replace(/\/$/, "");
	const runtimePrefix = `${base}/runtime/`;
	context.on("request", (request) => {
		if (request.url().startsWith(runtimePrefix)) runtimeRequests.push(request.url());
	});
	await context.route("**/runtime/pyodide.asm.wasm", (route) => route.abort("failed"));
	await page.goto("./");
	await expect(page.getByRole("heading", { name: "TOML", exact: true })).toBeVisible();
	expect(runtimeRequests).toEqual([]);

	// the runtime starts loading in the background as soon as a batch is edited
	await page.getByLabel("Paste the completed TOML batch").fill(toml);
	await expect.poll(() => runtimeRequests.some((url) => url.endsWith("pyodide.asm.wasm"))).toBe(true);
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue(toml);
	await context.unroute("**/runtime/pyodide.asm.wasm");
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("button", { name: "Generate .apkg" })).toBeEnabled();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible();
});

test("waits for confirmation before exporting a batch with stress warnings", async ({ page }) => {
	await page.goto("./");
	const wrongStress = toml.replace("Э́то моя́ кни́га.", "У него́ фу́тболка.");
	await page.getByLabel("Paste the completed TOML batch").fill(wrongStress);

	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByText("Batch valid, with warnings")).toBeVisible();
	await expect(page.getByText('"фу́тболка" has unexpected stress')).toBeVisible();
	await expect(page.getByRole("link", { name: "Download .apkg" })).toHaveCount(0);

	await page.getByRole("button", { name: "Export anyway" }).click();
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible();
	await expect(page.getByText('"фу́тболка" has unexpected stress')).toBeVisible();
});

test("lists every validation problem with its note", async ({ page }) => {
	await page.goto("./");
	const invalid = toml.replace('word = "кни́га"', 'word = "кни́га — <b>"\nextra = 1');
	await page.getByLabel("Paste the completed TOML batch").fill(invalid);

	await page.getByRole("button", { name: "Validate", exact: true }).click();
	const alert = page.getByRole("alert");
	await expect(alert).toContainText('contains "—", "<", ">", which is not allowed');
	await expect(alert).toContainText('notes.0.extra (note "ru:книга:general")');
});

test("copies complete current diagnostics when errors are corrected to warnings", async ({
	page,
	context,
	browserName,
}) => {
	test.skip(browserName !== "chromium", "Clipboard read permission requires Chromium.");
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await page.goto("./");
	const editor = page.getByLabel("Paste the completed TOML batch");
	await editor.fill(toml.replace('word = "кни́га"', 'word = "кни́га — <b>"\nextra = 1'));

	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await page.getByRole("button", { name: "Copy all errors and warnings" }).click();

	const errors = await page.evaluate(() => navigator.clipboard.readText());
	expect(errors).toContain('contains "—", "<", ">", which is not allowed');
	expect(errors).toContain('notes.0.extra (note "ru:книга:general")');

	await editor.fill(toml.replace("Э́то моя́ кни́га.", "Ку́пил фу́тболка бла́бла."));
	await page.getByRole("button", { name: "Validate", exact: true }).click();
	await page.getByRole("button", { name: "Copy all errors and warnings" }).click();

	const warnings = await page.evaluate(() => navigator.clipboard.readText());
	expect(warnings).toContain("Stress not checked (not in the dictionary): бла́бла.");
	expect(warnings).toContain(
		'[warning] note "ru:книга:general", Sentence1: "Ку́пил" has unexpected stress; the dictionary has "купи́л".',
	);
	expect(warnings).toContain(
		'[warning] note "ru:книга:general", Sentence1: "фу́тболка" has unexpected stress; the dictionary has "футбо́лка".',
	);
	expect(warnings).not.toContain("notes.0.extra");
});

test("offers all diagnostics for manual copying when clipboard access is unavailable", async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", { value: undefined });
	});
	await page.goto("./");
	await page
		.getByLabel("Paste the completed TOML batch")
		.fill(toml.replace("Э́то моя́ кни́га.", "Ку́пил фу́тболка и кни́гу."));
	await page.getByRole("button", { name: "Validate", exact: true }).click();

	await page.getByRole("button", { name: "Copy all errors and warnings" }).click();
	const fallback = page.getByRole("textbox", { name: "Errors and warnings to copy" });
	await fallback.focus();

	await expect(fallback).toHaveValue(
		'[warning] note "ru:книга:general", Sentence1: "Ку́пил" has unexpected stress; the dictionary has "купи́л".\n' +
			'[warning] note "ru:книга:general", Sentence1: "фу́тболка" has unexpected stress; the dictionary has "футбо́лка".',
	);
	expect(
		await fallback.evaluate((element: HTMLTextAreaElement) =>
			element.value.slice(element.selectionStart, element.selectionEnd),
		),
	).toBe(await fallback.inputValue());
});

test("shows fixed build metadata and remains readable on a narrow viewport", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("./");
	const metadata = await page.getByTestId("build-info").innerText();
	expect(metadata).toMatch(/^build .+ · genanki 0\.13\.1 · .+ UTC$/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("genanki web");
	const layout = await page.evaluate(() => ({
		viewportWidth: innerWidth,
		contentWidth: document.documentElement.scrollWidth,
		bodySize: Number.parseFloat(getComputedStyle(document.body).fontSize),
		selectAppearance: getComputedStyle(document.querySelector("select")!).appearance,
		editorWidth: document.querySelector("textarea")!.getBoundingClientRect().width,
		buttonSize: Number.parseFloat(getComputedStyle(document.querySelector("label.btn")!).fontSize),
	}));
	expect(layout.contentWidth).toBeLessThanOrEqual(layout.viewportWidth);
	expect(layout.bodySize).toBeGreaterThanOrEqual(15);
	expect(layout.selectAppearance).toBe("none");
	expect(layout.editorWidth).toBeGreaterThanOrEqual(layout.viewportWidth - 40);
	expect(layout.buttonSize).toBe(17);
	await page.reload();
	await expect(page.getByTestId("build-info")).toHaveText(metadata);
});

test("imports a local pack, exports without renderer changes, and forgets it on reload", async ({ page }) => {
	const members: Record<string, Uint8Array> = {};
	for (const name of await readdir("templates/basic", { recursive: true })) {
		if (!name.includes(".")) continue;
		members[name] = new Uint8Array(await readFile(`templates/basic/${name}`));
	}
	const manifest = parse(new TextDecoder().decode(members["template.toml"])) as any;
	manifest.key = "local-basic";
	manifest.name = "Local question & answer";
	// Use a fixture-only ID distinct from all bundled note types.
	manifest.model.id = 8765432101;
	members["template.toml"] = strToU8(stringify(manifest));
	const schema = JSON.parse(new TextDecoder().decode(members["input.schema.json"]));
	schema.properties.template.const = manifest.key;
	members["input.schema.json"] = strToU8(JSON.stringify(schema));
	members["cards/front.html"] = strToU8('<div id="pack-dom-sentinel">{{Question}}</div>');

	await page.goto("./");
	await page.getByLabel("Import template ZIP", { exact: true }).setInputFiles({
		name: "local-basic.zip",
		mimeType: "application/zip",
		buffer: Buffer.from(zipSync(members)),
	});
	await expect(page.getByLabel("Note type")).toHaveValue("local-basic");
	await expect(page.locator("#pack-dom-sentinel")).toHaveCount(0);
	await expect(page.locator("iframe")).toHaveCount(0);
	const input =
		'format_version = 1\ntemplate = "local-basic"\ntemplate_version = 1\n[[notes]]\nid = "study:one"\nquestion = "What?"\nanswer = "This."';
	await page.getByLabel("Paste the completed TOML batch").fill(input);
	await page.getByRole("button", { name: "Generate .apkg" }).click();
	await expect(page.getByRole("button", { name: "Generate .apkg" })).toBeEnabled();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Download .apkg" })).toBeVisible();
	await page.reload();
	await expect(page.getByLabel("Note type").locator("option")).toHaveCount(2);
});

test("shows template import errors next to the template picker", async ({ page }) => {
	await page.goto("./");
	await page.getByLabel("Import template ZIP", { exact: true }).setInputFiles({
		name: "broken.zip",
		mimeType: "application/zip",
		buffer: Buffer.from(zipSync({ "template.toml": strToU8("key = ") })),
	});

	const alert = page.getByRole("alert");
	await expect(alert).toContainText("Could not import the template: template.toml:");
	await expect(page.getByRole("alert", { name: "Validation output" })).toHaveCount(0);
});

test("follows system appearance, persists explicit choices, and stores no user content", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "dark" });
	await page.goto("./");
	const root = page.locator("html");
	await expect(root).toHaveAttribute("data-theme", "flexoki-dark");
	await expect(page.getByRole("button", { name: "System theme" })).toHaveAttribute("aria-pressed", "true");
	await page.emulateMedia({ colorScheme: "light" });
	await expect(root).toHaveAttribute("data-theme", "flexoki-light");

	await page.getByRole("button", { name: "Dark theme" }).click();
	await expect(root).toHaveAttribute("data-theme", "flexoki-dark");
	await page.getByLabel("Paste the completed TOML batch").fill(toml);
	const stored = await page.evaluate(() => ({ ...localStorage }));
	expect(stored).toEqual({ "genanki-web:theme": "dark" });
	await page.reload();
	await expect(root).toHaveAttribute("data-theme", "flexoki-dark");
	await expect(page.getByLabel("Paste the completed TOML batch")).toHaveValue("");

	await page.getByRole("button", { name: "Light theme" }).click();
	await expect(root).toHaveAttribute("data-theme", "flexoki-light");
	await page.getByRole("button", { name: "System theme" }).click();
	expect(await page.evaluate(() => localStorage.length)).toBe(0);
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(root).toHaveAttribute("data-theme", "flexoki-dark");
});

test("theme controls still work when local storage is disabled", async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(window, "localStorage", {
			get() {
				throw new Error("Disabled");
			},
		});
	});
	await page.goto("./");
	await page.getByRole("button", { name: "Light theme" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "flexoki-light");
	await page.getByRole("button", { name: "Dark theme" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "flexoki-dark");
});

test("shows the shared queue prompt in an accessible modal and links its source", async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: async (text: string) => {
					(window as any).copiedQueue = text;
				},
			},
			configurable: true,
		});
	});
	await page.goto("./");
	await page.getByRole("button", { name: "Queue prompt", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Queue prompt" });
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText("## Session");
	const codeBlock = dialog.locator("pre");
	await dialog.getByRole("button", { name: "Copy", exact: true }).click();
	await expect(dialog.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
	expect(await page.evaluate(() => (window as any).copiedQueue)).toBe(await codeBlock.innerText());
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: {
				writeText: async () => {
					throw new Error("Denied");
				},
			},
		});
	});
	await dialog.getByRole("button", { name: "Copied", exact: true }).click();
	await expect(dialog.getByRole("status")).toContainText("copy the selected text");
	expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(await codeBlock.innerText());
	const closeButton = dialog.getByRole("button", { name: "Close queue prompt", exact: true });
	const closeSize = await closeButton.boundingBox();
	expect(closeSize!.width).toBe(44);
	expect(closeSize!.height).toBe(44);
	await expect(dialog.getByRole("link", { name: "Edit on GitHub." })).toHaveAttribute(
		"href",
		"https://github.com/KraXen72/genanki-web/edit/main/prompts/queue.md",
	);
	await dialog.getByRole("button", { name: "Close queue prompt", exact: true }).click();
	await expect(dialog).not.toBeVisible();
	await page.getByRole("button", { name: "Queue prompt", exact: true }).click();
	await page.keyboard.press("Escape");
	await expect(dialog).not.toBeVisible();
	await page.getByRole("button", { name: "Queue prompt", exact: true }).click();
	await page.mouse.click(5, 5);
	await expect(dialog).not.toBeVisible();
});

test("aligns desktop inputs and footer, with icons at the start of buttons", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 1080 });
	await page.goto("./");
	const layout = await page.evaluate(() => {
		const select = document.querySelector("select")!;
		const editor = document.querySelector("#toml")!;
		const footer = document.querySelector("footer")!;
		const copyButton = document.querySelector("button.btn-primary")!;
		return {
			selectTop: select.getBoundingClientRect().top,
			editorTop: editor.getBoundingClientRect().top,
			editorLeft: editor.getBoundingClientRect().left,
			footerLeft: footer.getBoundingClientRect().left,
			buttonAlignment: getComputedStyle(copyButton).justifyContent,
			buttonSize: getComputedStyle(copyButton).fontSize,
			selectSize: getComputedStyle(select).fontSize,
			backgroundPosition: getComputedStyle(document.body, "::before").position,
		};
	});
	expect(layout.selectTop).toBeCloseTo(layout.editorTop);
	expect(layout.editorLeft).toBeCloseTo(layout.footerLeft);
	expect(layout.buttonAlignment).toBe("flex-start");
	expect(layout.buttonSize).toBe(layout.selectSize);
	expect(layout.backgroundPosition).toBe("absolute");
	const themeButtons = await page
		.getByRole("group", { name: "Appearance" })
		.locator("button")
		.evaluateAll((buttons) => {
			return buttons.map((button) => ({
				width: button.getBoundingClientRect().width,
				height: button.getBoundingClientRect().height,
			}));
		});
	expect(themeButtons).toEqual(Array(3).fill({ width: 44, height: 44 }));
});

test("validates a basic batch without downloading Russian validator data", async ({ page }) => {
	const dictionaryRequests: string[] = [];
	// the default Russian pack starts its downloads on load; they fail here, so any later use shows
	await page.route(/\.(?:tsv|txt)(?:-[^/]+)?\.zst$/, async (route) => {
		dictionaryRequests.push(route.request().url());
		await route.abort();
	});
	await page.goto("./");
	await page.getByLabel("Note type").selectOption("basic");
	const requestsBeforeValidation = dictionaryRequests.length;

	await page.getByLabel("Paste the completed TOML batch").fill(`format_version = 1
template = "basic"
template_version = 1
[[notes]]
id = "study:photosynthesis"
question = "What does photosynthesis produce?"
answer = "Glucose and oxygen."
`);
	await page.getByRole("button", { name: "Validate", exact: true }).click();

	await expect(page.getByText("Batch valid", { exact: true })).toBeVisible();
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(dictionaryRequests).toHaveLength(requestsBeforeValidation);
});
