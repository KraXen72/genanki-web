import { expect, test } from "@playwright/test";

// Audio is not part of these checks: recordings stream from Tatoeba at answer time.
test.beforeEach(async ({ page }) => {
	await page.route("https://audio.tatoeba.org/**", (route) => route.abort());
});

test("a new device chooses a level, reads a sentence, and keeps its progress", async ({ page }) => {
	await page.goto("./reader.html");
	const settings = page.getByRole("dialog");
	await expect(settings).toBeVisible();

	await settings.getByRole("radio", { name: "4,000 words" }).click();
	await expect(settings.getByRole("radio", { name: "4,000 words" })).toHaveAttribute("aria-checked", "true");
	await settings.getByRole("button", { name: "Close settings" }).first().click();
	await expect(page.getByTitle("Estimated vocabulary size")).toHaveText("≈ 4,000 words");

	const sentence = page.locator(".reader-sentence");
	await expect(sentence).toBeVisible();
	await expect(sentence).not.toContainText("́");

	await page.getByRole("button", { name: "Show answer" }).click();
	await expect(page.locator(".reader-latin").first()).toHaveText(/[a-zščžáéíóúý]/);
	await expect(page.locator(".reader-translation")).toHaveText(/[a-z]/i);

	await page.getByRole("button", { name: "Good" }).click();
	await expect(page.getByText("1 today")).toBeVisible();
	await expect(page.getByRole("button", { name: "Show answer" })).toBeVisible();

	await page.reload();
	await expect(page.getByRole("dialog")).toBeHidden();
	await expect(page.getByTitle("Estimated vocabulary size")).toHaveText(/≈ [\d,]+ words/);
	const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("genanki-web:reader:model") ?? "null"));
	expect(stored.answers).toBe(1);
	expect(Math.exp(stored.theta)).toBeGreaterThan(4000);
	await expect(page.getByText("1 today")).toBeVisible();
});

test("keyboard shortcuts reveal and answer", async ({ page }) => {
	await page.goto("./reader.html");
	await page.getByRole("dialog").getByRole("button", { name: "Close settings" }).first().click();
	await expect(page.locator(".reader-sentence")).toBeVisible();

	await page.keyboard.press("Space");
	await expect(page.getByRole("button", { name: "Again" })).toBeVisible();
	await page.keyboard.press("1");
	await expect(page.getByText("1 today")).toBeVisible();
});

test("swipes reveal and answer anywhere on the page", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium", "Desktop Firefox has no Touch constructor");
	await page.goto("./reader.html");
	await page.getByRole("dialog").getByRole("button", { name: "Close settings" }).first().click();
	await expect(page.locator(".reader-sentence")).toBeVisible();

	const swipe = (dx: number, dy: number, holdMs = 0) =>
		page.evaluate(
			async ([dx, dy, holdMs]) => {
				const touch = (x: number, y: number) =>
					new Touch({ identifier: 1, target: document.body, clientX: x, clientY: y });
				const start = touch(200, 400);
				const end = touch(200 + dx, 400 + dy);
				window.dispatchEvent(new TouchEvent("touchstart", { touches: [start], changedTouches: [start] }));
				await new Promise((resolve) => setTimeout(resolve, holdMs));
				window.dispatchEvent(new TouchEvent("touchmove", { touches: [end], changedTouches: [end] }));
				window.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [end] }));
			},
			[dx, dy, holdMs],
		);

	// a long press before moving selects text instead of swiping
	await swipe(0, -120, 500);
	await expect(page.getByRole("button", { name: "Show answer" })).toBeVisible();

	await swipe(0, -120);
	await expect(page.getByRole("button", { name: "Good" })).toBeVisible();
	await swipe(-120, 0);
	await expect(page.getByText("1 today")).toBeVisible();
	await expect(page.getByRole("button", { name: "Show answer" })).toBeVisible();

	// answers need a revealed sentence
	await swipe(120, 0);
	await expect(page.getByText("1 today")).toBeVisible();
	await swipe(0, -120);
	await swipe(120, 0);
	await expect(page.getByText("2 today")).toBeVisible();
});

test("fits one phone screen without page scrolling", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto("./reader.html");
	await page.getByRole("dialog").getByRole("button", { name: "Close settings" }).first().click();
	await page.getByRole("button", { name: "Show answer" }).click();
	await expect(page.locator(".reader-translation")).toHaveText(/[a-z]/i);

	const sizes = await page.evaluate(() => ({
		scroll: document.scrollingElement!.scrollHeight,
		viewport: innerHeight,
	}));
	expect(sizes.scroll).toBeLessThanOrEqual(sizes.viewport);
	await expect(page.getByRole("button", { name: "Again" })).toBeInViewport();
	await expect(page.getByText("genanki", { exact: true })).toBeInViewport();
});

test("answers flash AnkiDroid-style dots above the card", async ({ page }) => {
	await page.goto("./reader.html");
	await page.getByRole("dialog").getByRole("button", { name: "Close settings" }).first().click();

	for (const [name, dots] of [
		["Again", 1],
		["Hard", 2],
		["Good", 3],
		["Easy", 4],
	] as const) {
		await page.getByRole("button", { name: "Show answer" }).click();
		await page.getByRole("button", { name }).click();
		const feedback = page.locator(".reader-feedback");
		await expect(feedback).toHaveAttribute("data-rating", name.toLowerCase());
		await expect(feedback.locator("span")).toHaveCount(dots);
		const [dotBottom, cardTop] = await Promise.all([
			feedback.evaluate((node) => node.getBoundingClientRect().bottom),
			page.locator(".reader-card").evaluate((node) => node.getBoundingClientRect().top),
		]);
		expect(dotBottom).toBeLessThanOrEqual(cardTop);
	}
	await expect(page.locator(".reader-feedback")).toHaveCount(0, { timeout: 3000 });
});

test("font sizes change with the buttons, the input, and reset", async ({ page }) => {
	await page.goto("./reader.html");
	const dialog = page.getByRole("dialog");
	const size = () => page.locator(".reader-sentence").evaluate((node) => getComputedStyle(node).fontSize);

	await dialog.getByRole("button", { name: "Larger Text" }).click();
	await dialog.getByRole("button", { name: "Larger Text" }).click();
	await expect(dialog.getByLabel("Text size in pixels")).toHaveValue("28");
	await dialog.getByLabel("Latin size in pixels").fill("99");
	await dialog.getByLabel("Latin size in pixels").press("Enter");
	await expect(dialog.getByLabel("Latin size in pixels")).toHaveValue("32");
	await dialog.getByRole("button", { name: "Close settings" }).first().click();
	expect(await size()).toBe("28px");

	await page.reload();
	expect(await size()).toBe("28px");
	await page.getByRole("button", { name: "Settings" }).click();
	await dialog.getByRole("button", { name: "Reset Text size" }).click();
	await expect(dialog.getByLabel("Text size in pixels")).toHaveValue("26");
});

test("the largest fonts wrap inside the card and let it scroll on its own", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 640 });
	await page.goto("./reader.html");
	await page.evaluate(() => {
		localStorage.setItem("genanki-web:reader:settings", JSON.stringify({ textSize: 48, latinSize: 32 }));
		localStorage.setItem("genanki-web:reader:model", JSON.stringify({ theta: Math.log(16000), answers: 0 }));
	});
	await page.reload();
	await page.getByRole("button", { name: "Show answer" }).click();

	const sizes = await page.evaluate(() => {
		const card = document.querySelector(".reader-card")!;
		const root = document.scrollingElement!;
		return {
			pageHeight: root.scrollHeight - innerHeight,
			pageWidth: root.scrollWidth - innerWidth,
			cardWidth: card.scrollWidth - card.clientWidth,
		};
	});
	expect(sizes).toEqual({ pageHeight: 0, pageWidth: 0, cardWidth: 0 });
	// sentences are random, so check that the scroll class matches whether this one overflows
	const card = page.locator(".reader-card");
	const overflows = await card.evaluate((node) => node.scrollHeight > node.clientHeight + 1);
	await expect(card).toHaveClass(overflows ? /reader-card-scrolls/ : /^(?!.*reader-card-scrolls)/);
	await expect(page.getByRole("button", { name: "Again" })).toBeInViewport();
});

const LONG_CARD =
	"Я вчера весь вечер искал ключи от машины, но так и не нашёл их нигде в доме. " +
	"Потом позвонила сестра и сказала, что они всё это время лежали у неё в сумке. " +
	"Мы долго смеялись, а потом решили поехать за город на её машине.";

test("a long card shrinks to fit on the front, then scrolls on the back while sideways swipes answer", async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== "chromium", "Desktop Firefox has no Touch constructor");
	await page.setViewportSize({ width: 360, height: 640 });
	await page.goto("./reader.html");
	await page.evaluate(() => {
		localStorage.setItem("genanki-web:reader:settings", JSON.stringify({ textSize: 40 }));
		localStorage.setItem("genanki-web:reader:model", JSON.stringify({ theta: Math.log(4000), answers: 0 }));
	});
	await page.reload();
	const card = page.locator(".reader-card");
	await expect(page.locator(".reader-sentence")).toBeVisible();

	// the front shrinks its text instead of scrolling, but never below 70%
	const front = await page.evaluate((text) => {
		document.querySelector(".reader-sentence")!.textContent = text;
		return new Promise<{ fit: number; overflow: number }>((resolve) =>
			requestAnimationFrame(() => {
				const node = document.querySelector<HTMLElement>(".reader-card")!;
				resolve({
					fit: Number(node.style.getPropertyValue("--reader-fit")),
					overflow: node.scrollHeight - node.clientHeight,
				});
			}),
		);
	}, LONG_CARD);
	expect(front.fit).toBeLessThan(1);
	expect(front.fit).toBeGreaterThanOrEqual(0.7);
	expect(front.fit === 0.7 || front.overflow <= 1).toBe(true);

	await page.getByRole("button", { name: "Show answer" }).click();
	// make the back taller than the card, as a three-line card with transliteration is
	await page.evaluate((text) => {
		const extra = document.createElement("p");
		extra.className = "reader-sentence";
		extra.textContent = `${text} ${text}`;
		document.querySelector(".reader-card")!.append(extra);
	}, LONG_CARD);
	await expect(card).toHaveClass(/reader-card-scrolls/);
	expect(await card.evaluate((node) => getComputedStyle(node).touchAction)).toContain("pan-y");
	await card.evaluate((node) => (node.scrollTop = 200));
	expect(await card.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);

	// a sideways swipe answers even if the card scrolled a little during it
	await page.evaluate(() => {
		const node = document.querySelector(".reader-card")!;
		const touch = (x: number, y: number) => new Touch({ identifier: 1, target: node, clientX: x, clientY: y });
		const start = touch(300, 400);
		const end = touch(150, 410);
		window.dispatchEvent(new TouchEvent("touchstart", { touches: [start], changedTouches: [start] }));
		node.scrollTop += 10;
		window.dispatchEvent(new TouchEvent("touchmove", { touches: [end], changedTouches: [end] }));
		window.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [end] }));
	});
	await expect(page.getByText("1 today")).toBeVisible();
	await expect(page.locator('[data-rating="good"]')).toBeVisible();
});

test("names can be marked, and a miss blamed only on a name keeps the estimate", async ({ page }) => {
	await page.goto("./reader.html");
	await page.evaluate(() =>
		localStorage.setItem("genanki-web:reader:model", JSON.stringify({ theta: Math.log(4000), answers: 3 })),
	);
	await page.reload();
	const name = page.locator('.reader-word[data-word^="-"]');
	// names are common (Tom and Mary on Tatoeba), so a few sentences are enough to meet one
	for (let i = 0; i < 60; i++) {
		await page.getByRole("button", { name: "Show answer" }).click();
		if (await name.count()) break;
		await page.getByRole("button", { name: "Good" }).click();
	}
	await expect(name.first()).toBeVisible();
	const before = await page.evaluate(() => localStorage.getItem("genanki-web:reader:model"));

	await name.first().click();
	await page.getByRole("menuitem", { name: "Didn't know" }).click();
	await expect(name.first()).toHaveClass(/reader-word-marked/);
	await page.getByRole("button", { name: "Again" }).click();
	expect(await page.evaluate(() => localStorage.getItem("genanki-web:reader:model"))).toBe(before);
});

test("undo puts the last answered sentence back to answer again", async ({ page }) => {
	await page.goto("./reader.html");
	await page.getByRole("dialog").getByRole("button", { name: "Close settings" }).first().click();
	const undo = page.getByRole("button", { name: "Undo last answer" });
	await expect(undo).toBeDisabled();

	const sentence = page.locator(".reader-sentence");
	await page.getByRole("button", { name: "Show answer" }).click();
	const first = await sentence.textContent();
	const model = await page.evaluate(() => localStorage.getItem("genanki-web:reader:model"));
	await page.getByRole("button", { name: "Good" }).click();
	await expect(page.getByText("1 today")).toBeVisible();

	await page.getByRole("button", { name: "Show answer" }).click();
	await page.getByRole("button", { name: "Easy" }).click();
	await expect(page.getByText("2 today")).toBeVisible();

	await undo.click();
	await expect(page.getByText("1 today")).toBeVisible();
	await expect(page.getByRole("button", { name: "Again" })).toBeVisible();
	await page.keyboard.press("u");
	await expect(page.getByText("0 today")).toBeVisible();
	expect(await sentence.textContent()).toBe(first);
	await expect(undo).toBeDisabled();
	expect(await page.evaluate(() => localStorage.getItem("genanki-web:reader:model"))).toBe(model);

	await page.getByRole("button", { name: "Again" }).click();
	await expect(page.locator(".reader-feedback")).toHaveAttribute("data-rating", "again");
	await expect(page.getByText("1 today")).toBeVisible();
});

test("on phones the settings sheet follows a downward drag and closes past 30%", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium", "Desktop Firefox has no Touch constructor");
	await page.setViewportSize({ width: 390, height: 780 });
	await page.goto("./reader.html");
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	await page.waitForTimeout(400);

	const drag = (distance: number, steps: number, stepMs: number) =>
		page.evaluate(
			async ([distance, steps, stepMs]) => {
				const box = document.querySelector(".modal-box")!;
				const target = box.querySelector("h2")!;
				const rect = target.getBoundingClientRect();
				const at = (y: number) => new Touch({ identifier: 7, target, clientX: rect.left + 10, clientY: y });
				const y0 = rect.top + 5;
				const fire = (type: string, touch: Touch, active: Touch[]) =>
					target.dispatchEvent(
						new TouchEvent(type, {
							touches: active,
							changedTouches: [touch],
							bubbles: true,
							cancelable: true,
						}),
					);
				fire("touchstart", at(y0), [at(y0)]);
				let offset = "";
				for (let i = 1; i <= steps; i++) {
					await new Promise((resolve) => setTimeout(resolve, stepMs));
					const touch = at(y0 + (distance * i) / steps);
					fire("touchmove", touch, [touch]);
					if (i === steps) offset = (box as HTMLElement).style.transform;
				}
				fire("touchend", at(y0 + distance), []);
				return offset;
			},
			[distance, steps, stepMs],
		);

	// a short, slow drag follows the finger and springs back
	expect(await drag(60, 6, 40)).toBe("translateY(60px)");
	await page.waitForTimeout(400);
	await expect(dialog).toBeVisible();
	expect(await page.locator(".modal-box").evaluate((box) => box.style.transform)).toBe("");

	// a long drag dismisses the sheet
	await drag(300, 10, 30);
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("button", { name: "Show answer" })).toBeVisible();
});

test("an old level score becomes a vocabulary estimate", async ({ page }) => {
	await page.goto("./reader.html");
	await page.evaluate(() => {
		localStorage.clear();
		localStorage.setItem("genanki-web:reader:level", "4.5");
	});
	await page.reload();
	await expect(page.getByRole("dialog")).toBeHidden();
	await expect(page.getByTitle("Estimated vocabulary size")).toHaveText("≈ 5,250 words");
});

const closeFirstVisit = async (page: import("@playwright/test").Page) => {
	await page.getByRole("dialog").getByRole("button", { name: "Close settings" }).first().click();
	await expect(page.getByRole("dialog")).toBeHidden();
};

test("tapping a word opens a small menu that marks and clears it", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 780 });
	await page.goto("./reader.html");
	await closeFirstVisit(page);
	await page.getByRole("button", { name: "Show answer" }).click();

	const word = page.locator(".reader-word").first();
	await word.click();
	const menu = page.getByRole("menu");
	await expect(menu).toBeVisible();
	const [wordBox, menuBox] = [await word.boundingBox(), await menu.boundingBox()];
	expect(menuBox!.x).toBeGreaterThanOrEqual(8);
	expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(390 - 7);
	expect(menuBox!.y).toBeGreaterThanOrEqual(wordBox!.y + wordBox!.height);

	await menu.getByRole("menuitem", { name: "Didn't know" }).click();
	await expect(menu).toBeHidden();
	await expect(word).toHaveClass(/reader-word-marked/);

	await word.click();
	await page.getByRole("menuitem", { name: "Clear" }).click();
	await expect(word).not.toHaveClass(/reader-word-marked/);

	// a tap elsewhere closes the menu, and the answer buttons still work while it is open
	await word.click();
	await expect(menu).toBeVisible();
	await page.getByTitle("Estimated vocabulary size").click();
	await expect(menu).toBeHidden();
	await word.click();
	await page.getByRole("button", { name: "Again" }).click();
	await expect(page.getByText("1 today")).toBeVisible();
	await expect(menu).toBeHidden();
});

test("the word menu stays on screen next to the right edge", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 640 });
	await page.goto("./reader.html");
	await closeFirstVisit(page);
	await page.getByRole("button", { name: "Show answer" }).click();
	const words = page.locator(".reader-word");
	const count = await words.count();
	let rightmost = words.first();
	let best = -1;
	for (let i = 0; i < count; i++) {
		const box = await words.nth(i).boundingBox();
		if (box && box.x > best) {
			best = box.x;
			rightmost = words.nth(i);
		}
	}
	await rightmost.click();
	const box = await page.getByRole("menu").boundingBox();
	expect(box!.x + box!.width).toBeLessThanOrEqual(360);
	expect(box!.y + box!.height).toBeLessThanOrEqual(640);
});

test("marked words and answered sentences are remembered, and undo restores them", async ({ page }) => {
	await page.goto("./reader.html");
	await closeFirstVisit(page);
	const card = page.locator(".reader-card");

	await page.getByRole("button", { name: "Show answer" }).click();
	const first = await card.getAttribute("data-sentence");
	await page.getByRole("button", { name: "Good" }).click();
	await expect(card).not.toHaveAttribute("data-sentence", first!);
	const stored = () =>
		page.evaluate(() => ({
			understood: localStorage.getItem("genanki-web:reader:understood") ?? "",
			later: localStorage.getItem("genanki-web:reader:later") ?? "",
			words: JSON.parse(localStorage.getItem("genanki-web:reader:words") ?? "{}"),
		}));
	expect((await stored()).understood.split(",")).toContain(first);

	await page.getByRole("button", { name: "Show answer" }).click();
	const second = await card.getAttribute("data-sentence");
	const word = page.locator(".reader-word").first();
	await word.click();
	await page.getByRole("menuitem", { name: "Didn't know" }).click();
	await page.getByRole("button", { name: "Again" }).click();
	const afterAgain = await stored();
	expect(afterAgain.later).toContain(`${second}:`);
	const negative = Object.values(afterAgain.words as Record<string, [number, number]>).filter(([offset]) => offset < 0);
	expect(negative.length).toBeGreaterThan(0);

	await page.getByRole("button", { name: "Undo last answer" }).click();
	await expect(card).toHaveAttribute("data-sentence", second!);
	await expect(word).toHaveClass(/reader-word-marked/);
	const undone = await stored();
	expect(undone.later).not.toContain(`${second}:`);
	expect(Object.values(undone.words as Record<string, [number, number]>).some(([o]) => o < 0)).toBe(false);

	await page.reload();
	await page.getByRole("button", { name: "Show answer" }).click();
	// the sentence understood before the reload never comes back
	await expect(card).not.toHaveAttribute("data-sentence", first!);
});

test("the source filter limits sentences and explains when none is on", async ({ page }) => {
	await page.goto("./reader.html");
	const dialog = page.getByRole("dialog");
	const sources = dialog.getByRole("group", { name: "Sentence sources" });
	await sources.getByRole("button", { name: "Tatoeba" }).click();
	await sources.getByRole("button", { name: "Web" }).click();
	await closeFirstVisit(page);
	const card = page.locator(".reader-card");
	for (let i = 0; i < 4; i++) {
		await page.getByRole("button", { name: "Show answer" }).click();
		expect(await card.getAttribute("data-sentence")).toMatch(/^s/);
		await page.getByRole("button", { name: "Good" }).click();
	}

	await page.getByRole("button", { name: "Settings" }).click();
	await sources.getByRole("button", { name: "Film and TV subtitles" }).click();
	await expect(sources.getByRole("button", { name: "Film and TV subtitles" })).toHaveAttribute("aria-pressed", "false");
	await closeFirstVisit(page);
	// the unrevealed sentence is replaced at once, and with no source there is nothing to show
	await expect(page.getByRole("alert")).toContainText("Turn on at least one sentence source");
	await expect(page.getByRole("button", { name: "Show answer" })).toBeDisabled();
});

test("an Again sentence comes back after five other sentences", async ({ page }) => {
	await page.goto("./reader.html");
	await closeFirstVisit(page);
	const card = page.locator(".reader-card");

	await page.getByRole("button", { name: "Show answer" }).click();
	const missed = await card.getAttribute("data-sentence");
	await page.getByRole("button", { name: "Again" }).click();
	for (let i = 0; i < 5; i++) {
		await expect(card).not.toHaveAttribute("data-sentence", missed!);
		await page.getByRole("button", { name: "Show answer" }).click();
		await page.getByRole("button", { name: "Good" }).click();
	}

	await expect(card).toHaveAttribute("data-sentence", missed!);
});

test("while the next sentences download, the answered one cannot be answered again", async ({ page }) => {
	await page.goto("./reader.html");
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("radio", { name: "500 words" }).click();
	await closeFirstVisit(page);
	const card = page.locator(".reader-card");
	await page.getByRole("button", { name: "Show answer" }).click();
	const answered = await card.getAttribute("data-sentence");

	// a much larger vocabulary needs shards that fail to download
	// dev serves b2-1.json.zst; production adds a content hash, as in b2-1.json-AbC123.zst
	await page.route(/\/b[2-7]-\d+\.json[^/]*\.zst$/, (route) => route.abort());
	await page.getByRole("button", { name: "Settings" }).click();
	await dialog.getByRole("radio", { name: "16,000 words" }).click();
	await closeFirstVisit(page);
	await page.getByRole("button", { name: "Good" }).click();

	await expect(page.getByRole("alert")).toBeVisible();
	await expect(card).not.toHaveAttribute("data-sentence", answered!);
	await expect(page.getByRole("button", { name: "Show answer" })).toBeDisabled();
	await expect(page.getByText("1 today")).toBeVisible();
});

test.describe("at midnight", () => {
	test.use({ timezoneId: "Europe/Prague" });

	test("the daily count starts over", async ({ page }) => {
		await page.clock.install({ time: new Date("2026-12-08T23:58:00+01:00") });
		await page.goto("./reader.html");
		await closeFirstVisit(page);
		for (let i = 0; i < 2; i++) {
			await page.getByRole("button", { name: "Show answer" }).click();
			await page.getByRole("button", { name: "Good" }).click();
		}
		await expect(page.getByText("2 today")).toBeVisible();

		await page.clock.setSystemTime(new Date("2026-12-09T00:05:00+01:00"));
		await page.getByRole("button", { name: "Show answer" }).click();
		await page.getByRole("button", { name: "Good" }).click();
		await expect(page.getByText("1 today")).toBeVisible();

		// undoing an answer from before midnight leaves the new day's count alone
		await page.getByRole("button", { name: "Undo last answer" }).click();
		await expect(page.getByText("0 today")).toBeVisible();
		await page.getByRole("button", { name: "Undo last answer" }).click();
		await expect(page.getByText("0 today")).toBeVisible();
	});
});
