/**
 * Drives Yandex Translate in a visible Brave window. Reads one JSON request per line from stdin
 * and writes one JSON reply per line to stdout, until stdin closes.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const BRAVE =
	process.env.YANDEXTTS_BROWSER ?? "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const PROFILE = path.join(process.env.LOCALAPPDATA ?? process.env.HOME ?? ".", "yandex-tts-profile");
const DEBUG_URL = "http://127.0.0.1:9333";
const PAGE_URL = "https://translate.yandex.com/en/?source_lang=ru&target_lang=en";
// Yandex often changes the label, so look in the button's container first; the labels cover older versions of the page
const VOICE_BUTTON = '#srcSpeaker button, button[aria-label="Voice over"], button[aria-label="Прослушать"]';

const AUDIO_TIMEOUT = 20_000;
const ROBOT_CHECK_TIMEOUT = 10 * 60_000;

async function waitFor(check, timeout, message) {
	const deadline = Date.now() + timeout;
	while (Date.now() < deadline) {
		const value = await check();
		if (value) return value;
		await sleep(200);
	}
	throw new Error(message);
}

/** Connects to one Chrome DevTools Protocol endpoint. */
async function connect(url) {
	const socket = new WebSocket(url);
	await new Promise((resolve, reject) => {
		socket.onopen = resolve;
		socket.onerror = () => reject(new Error("Cannot connect to Brave."));
	});

	const pending = new Map();
	const listeners = new Map();
	let nextId = 1;
	socket.onmessage = ({ data }) => {
		const message = JSON.parse(data);
		if (message.id === undefined) {
			listeners.get(message.method)?.(message.params);
			return;
		}
		const request = pending.get(message.id);
		pending.delete(message.id);
		if (message.error) request?.reject(new Error(message.error.message));
		else request?.resolve(message.result);
	};
	socket.onclose = () => {
		for (const request of pending.values()) request.reject(new Error("The Brave window was closed."));
		pending.clear();
	};

	return {
		on: (method, listener) => listeners.set(method, listener),
		isOpen: () => socket.readyState === WebSocket.OPEN,
		send(method, params = {}) {
			if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error("The Brave window was closed."));
			const id = nextId++;
			return new Promise((resolve, reject) => {
				pending.set(id, { resolve, reject });
				socket.send(JSON.stringify({ id, method, params }));
			});
		},
	};
}

async function findBrowser() {
	try {
		const response = await fetch(`${DEBUG_URL}/json/version`);
		return (await response.json()).webSocketDebuggerUrl;
	} catch {
		return undefined;
	}
}

async function launchBrowser() {
	const running = await findBrowser();
	if (running) return { url: running, launched: false };

	let launchError;
	const args = [
		"--remote-debugging-port=9333",
		`--user-data-dir=${PROFILE}`,
		"--no-first-run",
		"--no-default-browser-check",
		"--mute-audio",
		"about:blank",
	];
	const child = spawn(BRAVE, args, { detached: true, stdio: "ignore" });
	child.on("error", (error) => {
		launchError = error;
	});
	child.unref();

	const url = await waitFor(
		() => {
			if (launchError) throw new Error(`Cannot start Brave: ${launchError.message}`);
			return findBrowser();
		},
		20_000,
		"Brave did not start within 20 seconds.",
	);
	return { url, launched: true };
}

/**
 * Follows the messages between Yandex Translate and its speech service.
 *
 * The page sends a Generate event as JSON. The reply is a Speak message naming a stream, then
 * binary frames that each start with the 4-byte stream number, then a message closing the stream.
 */
function recordSpeech(page) {
	const sockets = new Set();
	const recordings = [];

	page.on("Network.webSocketCreated", ({ requestId, url }) => {
		if (/uniproxy/.test(url)) sockets.add(requestId);
	});
	page.on("Network.webSocketFrameSent", ({ requestId, response }) => {
		if (!sockets.has(requestId) || response.opcode !== 1) return;
		const event = JSON.parse(response.payloadData).event;
		if (event?.header?.namespace !== "TTS" || event.header.name !== "Generate") return;
		recordings.push({
			requestId,
			messageId: event.header.messageId,
			text: event.payload.text,
			chunks: [],
			finished: false,
		});
	});
	page.on("Network.webSocketFrameReceived", ({ requestId, response }) => {
		if (!sockets.has(requestId)) return;
		const ownRecordings = recordings.filter((recording) => recording.requestId === requestId);

		if (response.opcode === 2) {
			const frame = Buffer.from(response.payloadData, "base64");
			const recording = ownRecordings.find(({ streamId }) => streamId === frame.readUInt32BE(0));
			recording?.chunks.push(frame.subarray(4));
			return;
		}
		if (response.opcode !== 1) return;

		const { directive, streamcontrol } = JSON.parse(response.payloadData);
		if (directive) {
			const recording = ownRecordings.find(({ messageId }) => messageId === directive.header?.refMessageId);
			if (!recording) return;
			if (directive.header.name === "Speak") recording.streamId = directive.header.streamId;
			if (directive.header.name === "EventException")
				recording.error = directive.payload?.error?.message ?? "unknown error";
		}
		if (streamcontrol) {
			const recording = ownRecordings.find(({ streamId }) => streamId === streamcontrol.streamId);
			if (recording) recording.finished = true;
		}
	});
	return recordings;
}

/** Length of an Ogg Opus file, read from the last page's sample position (always 48 kHz). */
function measureSeconds(audio) {
	const lastPage = audio.lastIndexOf("OggS");
	return Number(audio.readBigInt64LE(lastPage + 6)) / 48_000;
}

/** Brave reopens the tabs of its last session, so without this they would add up with every start. */
async function closeOtherTabs(browser, tabId) {
	const { targetInfos } = await browser.send("Target.getTargets");
	const others = targetInfos.filter(({ type, targetId }) => type === "page" && targetId !== tabId);
	await Promise.all(others.map(({ targetId }) => browser.send("Target.closeTarget", { targetId })));
}

async function openPage() {
	const response = await fetch(`${DEBUG_URL}/json/new?about:blank`, { method: "PUT" });
	const tab = await response.json();
	const page = await connect(tab.webSocketDebuggerUrl);
	await page.send("Network.enable");
	await page.send("Page.enable");
	const recordings = recordSpeech(page);

	async function evaluate(expression) {
		const { result, exceptionDetails } = await page.send("Runtime.evaluate", { expression, returnByValue: true });
		if (exceptionDetails) throw new Error(`Page error: ${exceptionDetails.text}`);
		return result.value;
	}

	const hasRobotCheck = () =>
		evaluate(`/showcaptcha/i.test(location.href) ||
			[...document.querySelectorAll('[class*="captcha" i], iframe[src*="captcha" i]')]
				.some((element) => element.getBoundingClientRect().height > 30)`).catch((error) => {
			// evaluation fails briefly while the page navigates
			if (!page.isOpen()) throw error;
			return false;
		});

	/** Waits for the user when a robot check is showing. Returns whether there was one. */
	async function passRobotCheck() {
		if (!(await hasRobotCheck())) return false;
		console.error("Yandex shows a robot check. Solve it in the Brave window to continue...");
		await page.send("Page.bringToFront");
		await waitFor(async () => !(await hasRobotCheck()), ROBOT_CHECK_TIMEOUT, "The robot check was not solved.");
		return true;
	}

	async function load() {
		await page.send("Page.navigate", { url: PAGE_URL });
		await waitFor(
			async () => {
				if (await passRobotCheck()) return false;
				return evaluate(`Boolean(document.querySelector('#fakeArea, [contenteditable="true"], textarea')
					&& document.readyState === "complete")`).catch(() => false);
			},
			ROBOT_CHECK_TIMEOUT + 30_000,
			"Yandex Translate did not load.",
		);
		await sleep(1500);
	}

	/** Clicks the first visible element matching the selector, using real mouse events. */
	async function click(selector) {
		const position = await evaluate(`(() => {
			const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
				.find((candidate) => candidate.getBoundingClientRect().width > 0);
			if (!element) return null;
			const box = element.getBoundingClientRect();
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		})()`);
		if (!position) throw new Error(`Yandex Translate has no element matching ${selector}.`);
		const mouse = { ...position, button: "left", clickCount: 1 };
		await page.send("Input.dispatchMouseEvent", { ...mouse, type: "mousePressed" });
		await page.send("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased" });
	}

	async function enterText(text) {
		await click('#fakeArea, [contenteditable="true"], textarea');
		const selectAll = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 };
		await page.send("Input.dispatchKeyEvent", { ...selectAll, type: "keyDown", commands: ["selectAll"] });
		await page.send("Input.dispatchKeyEvent", { ...selectAll, type: "keyUp" });
		await page.send("Input.insertText", { text });
		await sleep(1500);
	}

	async function speak(sentence) {
		const firstNew = recordings.length;
		await enterText(sentence);
		await click(VOICE_BUTTON);

		const recording = await waitFor(
			() => {
				const current = recordings[firstNew];
				if (current?.error) throw new Error(`Yandex reported: ${current.error}`);
				return current?.finished ? current : undefined;
			},
			AUDIO_TIMEOUT,
			"Yandex sent no audio.",
		);
		const audio = Buffer.concat(recording.chunks);
		if (audio.subarray(0, 4).toString() !== "OggS") throw new Error("Yandex sent audio in an unknown format.");
		if (recording.text.trim().replace(/\s+/g, " ") !== sentence) {
			throw new Error(`Yandex was asked to read something else: "${recording.text}"`);
		}
		return audio;
	}

	let loaded = false;
	let readyAt = 0;

	async function attempt(sentence) {
		if (!loaded) await load();
		loaded = true;
		// clicking the button during playback would stop it, so let the previous sentence finish
		await sleep(Math.max(0, readyAt - Date.now()));

		try {
			const audio = await speak(sentence);
			readyAt = Date.now() + measureSeconds(audio) * 1000 + 1000 + Math.random() * 1500;
			return audio;
		} catch (error) {
			loaded = false;
			throw error;
		}
	}

	return {
		tabId: tab.id,
		isOpen: page.isOpen,
		/** Returns the sentence's Ogg audio, reloading the page and trying once more if the first try fails. */
		async generate(sentence) {
			try {
				return await attempt(sentence);
			} catch (error) {
				if (!page.isOpen()) throw error;
				await passRobotCheck();
				return attempt(sentence);
			}
		},
		close: () => page.send("Page.close"),
	};
}

const reply = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function main() {
	const { url, launched } = await launchBrowser();
	const browser = await connect(url);
	const page = await openPage();
	if (launched) await closeOtherTabs(browser, page.tabId);

	async function closeAll() {
		if (!launched) return page.close();
		await closeOtherTabs(browser, page.tabId);
		await browser.send("Browser.close");
	}
	// close Brave at once when the caller exits, even in the middle of a sentence
	process.stdin.once("end", async () => {
		await Promise.race([closeAll().catch(() => {}), sleep(2000)]);
		process.exit();
	});

	for await (const line of createInterface({ input: process.stdin })) {
		const { sentence } = JSON.parse(line);
		try {
			const audio = await page.generate(sentence);
			reply({ audio: audio.toString("base64") });
		} catch (error) {
			reply({ error: error.message, fatal: !page.isOpen() });
		}
	}
}

main().catch(async (error) => {
	reply({ error: error.message, fatal: true });
	await sleep(200);
	process.exit(1);
});
