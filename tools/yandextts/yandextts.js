#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const USAGE = `Usage:
  node yandextts.js "sentence" [-o out.mp3] [-d folder]
  node yandextts.js -i sentences.txt [-d folder]
  node yandextts.js --apkg deck.apkg 794,1392:2 [-o patch.apkg] [-d folder]
  node yandextts.js --apkg deck.apkg -i fixes.txt [-o patch.apkg] [-d folder]

  -i, --input   text file with one sentence per line
  -o, --output  MP3 path for a single sentence; with --apkg, the patch to write
  -d, --dir     folder for the MP3s, created if missing (default: current folder;
                with --apkg, a folder named after the patch)
      --apkg    re-record notes of this Anki package, and write a package to import
                that holds only those notes
  -f, --force   replace MP3s that already exist
  -h, --help    show this help

Notes to re-record:
  794           all audio of the note with Index 794
  1392:2        only Sentence 2
  1392:word     only the Word field
  1702935216310:1   the same, with a note ID

Each line of fixes.txt names one of these. To correct the text too, add it after "=".
Write it with stress marks; the unstressed copy is updated with it:
  794:1 = Наш орке́стр отправля́ется в гастро́льный тур по США.`;

const BROWSER_SCRIPT = fileURLToPath(new URL("browser.js", import.meta.url));
const APKG_SCRIPT = fileURLToPath(new URL("apkg.py", import.meta.url));
// Anki cuts media file names to 120 bytes, including the extension
const MAX_NAME_BYTES = 116;
const STRESS_MARK = "\u0301";

class UserError extends Error {}

function readOptions() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			input: { type: "string", short: "i" },
			output: { type: "string", short: "o" },
			dir: { type: "string", short: "d" },
			apkg: { type: "string" },
			force: { type: "boolean", short: "f", default: false },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	if (values.help) return values;

	if (positionals.length > 1) throw new UserError("Put the sentence or the list of notes in quotes.");
	if ((positionals.length === 1) === (values.input !== undefined)) {
		throw new UserError(`Give either one argument or -i with a text file.\n\n${USAGE}`);
	}
	if (values.apkg) {
		if (values.output && !values.output.endsWith(".apkg")) throw new UserError("With --apkg, -o must end in .apkg.");
	} else {
		if (values.output && values.input) throw new UserError("-o works with a single sentence. Use -d with -i.");
		if (values.output && values.dir) throw new UserError("Use either -o or -d.");
	}
	return { ...values, argument: positionals[0] };
}

const cleanSpaces = (text) => text.trim().replace(/\s+/g, " ");

function readLines(file) {
	const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
	return text.split(/\r?\n/).map(cleanSpaces).filter(Boolean);
}

function removeStress(sentence) {
	return sentence.normalize("NFD").replaceAll(STRESS_MARK, "").normalize("NFC");
}

/**
 * The sentence as a file name: stress marks become apostrophes, and characters that Windows or Anki
 * reject become underscores. A long name is cut and ends in a hash, so that it stays unique.
 */
function nameFile(sentence) {
	let name = sentence
		.normalize("NFD")
		.replaceAll(STRESS_MARK, "'")
		.normalize("NFC")
		.replace(/[\\/:*?"<>|[\]^\p{Cc}]+/gu, "_")
		.replace(/^[_.\s]+|[.\s]+$/g, "");
	if (!name) throw new UserError(`Cannot make a file name from "${sentence}".`);

	if (Buffer.byteLength(name) > MAX_NAME_BYTES) {
		const suffix = `_${createHash("sha256").update(sentence).digest("hex").slice(0, 6)}`;
		while (Buffer.byteLength(name + suffix) > MAX_NAME_BYTES) name = [...name].slice(0, -1).join("");
		name += suffix;
	}
	return `${name}.mp3`;
}

/** Chooses an MP3 path for each distinct sentence. */
function planFiles(sentences, folder) {
	const sentenceByFile = new Map();
	for (const sentence of new Set(sentences)) {
		const file = path.resolve(folder, nameFile(sentence));
		const other = sentenceByFile.get(file);
		if (other) throw new UserError(`Two sentences would save to the same file:\n  ${other}\n  ${sentence}`);
		sentenceByFile.set(file, sentence);
	}
	return [...sentenceByFile].map(([file, sentence]) => ({ file, sentence }));
}

/** Starts the browser script. Under WSL it runs in Windows Node, which can reach the Windows browser. */
function startBrowser() {
	const isWsl = Boolean(process.env.WSL_DISTRO_NAME);
	const node = isWsl ? "node.exe" : process.execPath;
	const script = isWsl
		? spawnSync("wslpath", ["-w", BROWSER_SCRIPT], { encoding: "utf8" }).stdout.trim()
		: BROWSER_SCRIPT;
	const child = spawn(node, [script], { stdio: ["pipe", "pipe", "inherit"] });
	child.stdin.on("error", () => {});

	let failure = "The browser script stopped unexpectedly.";
	child.on("error", (error) => {
		failure = `Cannot start ${node}: ${error.message}`;
	});
	const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

	return {
		/** Returns Yandex's Ogg audio for one sentence. */
		async generate(sentence) {
			child.stdin.write(`${JSON.stringify({ sentence })}\n`);
			const { value, done } = await replies.next();
			if (done) throw new UserError(failure);
			const reply = JSON.parse(value);
			if (reply.fatal) throw new UserError(reply.error);
			if (reply.error) throw new Error(reply.error);
			return Buffer.from(reply.audio, "base64");
		},
		close: () => child.stdin.end(),
	};
}

function saveMp3(audio, file) {
	mkdirSync(path.dirname(file), { recursive: true });
	const partial = `${file}.part`;
	const result = spawnSync(
		"ffmpeg",
		["-v", "error", "-y", "-i", "pipe:0", "-codec:a", "libmp3lame", "-q:a", "0", "-f", "mp3", `file:${partial}`],
		{ input: audio, encoding: "utf8" },
	);
	if (result.error) throw new UserError(`Cannot start ffmpeg: ${result.error.message}`);
	if (result.status !== 0) {
		rmSync(partial, { force: true });
		throw new Error(`ffmpeg failed: ${result.stderr.trim()}`);
	}
	renameSync(partial, file);
}

async function generateAll(jobs) {
	const browser = startBrowser();
	let failures = 0;
	try {
		for (const [index, { sentence, file }] of jobs.entries()) {
			const progress = `[${index + 1}/${jobs.length}]`;
			try {
				saveMp3(await browser.generate(removeStress(sentence)), file);
				console.log(`${progress} ${path.relative(".", file)}`);
			} catch (error) {
				if (error instanceof UserError) throw error;
				failures++;
				console.error(`${progress} FAILED ${sentence}\n  ${error.message}`);
			}
		}
	} finally {
		browser.close();
	}
	return failures;
}

/** Saves the sentences that have no MP3 yet. */
async function saveMissing(files, force) {
	const jobs = force ? files : files.filter(({ file }) => !existsSync(file) || statSync(file).size === 0);
	const skipped = files.length - jobs.length;
	if (skipped) console.log(`Skipping ${skipped} already saved (use -f to replace).`);
	if (jobs.length === 0) return;

	const failures = await generateAll(jobs);
	if (failures) throw new UserError(`${failures} failed. Run the same command again to retry them.`);
}

/** Reads "794:1 = Corrected text", where the field and the text are optional. */
function parseRequest(line) {
	const match = line.match(/^(\d+)(?:\s*:\s*([^=]+?))?(?:\s*=\s*(.+))?$/);
	if (!match) throw new UserError(`Cannot read "${line}". Expected, for example, 794:1 or 794:1 = Corrected text.`);
	const [, id, field, text] = match;
	if (text && !field) throw new UserError(`"${line}" needs a field for its text, such as ${id}:1.`);
	return { id: Number(id), field, text };
}

function runApkgScript(command, apkg, input, ...args) {
	const result = spawnSync("uv", ["run", "-q", "--script", APKG_SCRIPT, command, apkg, ...args], {
		input: JSON.stringify(input),
		encoding: "utf8",
		maxBuffer: 64 * 1024 * 1024,
	});
	if (result.error) throw new UserError(`Cannot start uv: ${result.error.message}`);
	if (result.status !== 0) throw new UserError(result.stderr.trim());
	return result.stdout;
}

/** Re-records notes of an Anki package and writes a package that updates only those notes. */
async function patchApkg({ apkg, argument, input, output, dir, force }) {
	const lines = input ? readLines(input).filter((line) => !line.startsWith("#")) : argument.split(",").map(cleanSpaces);
	const requests = lines.filter(Boolean).map(parseRequest);
	const targets = JSON.parse(runApkgScript("plan", apkg, requests));

	const patch = path.resolve(output ?? `${path.basename(apkg, ".apkg")}.patch.apkg`);
	if (patch === path.resolve(apkg)) throw new UserError("The patch would replace the package it is made from.");
	const folder = dir ?? patch.replace(/\.apkg$/, "");
	const sentences = targets.map(({ sentence }) => cleanSpaces(sentence));
	const files = planFiles(sentences, folder);
	await saveMissing(files, force);

	const fileBySentence = new Map(files.map(({ sentence, file }) => [sentence, file]));
	const edits = targets.map((target, index) => ({
		...target,
		audio: fileBySentence.get(sentences[index]),
		plainText: removeStress(target.sentence),
	}));
	runApkgScript("build", apkg, edits, patch);
	console.log(`Import this into Anki: ${patch}`);
}

async function saveSentences({ argument, input, output, dir, force }) {
	const sentences = input ? readLines(input) : [cleanSpaces(argument)].filter(Boolean);
	if (sentences.length === 0) throw new UserError("There are no sentences to read.");

	const files = output
		? [{ sentence: sentences[0], file: path.resolve(output) }]
		: planFiles(sentences, path.resolve(dir ?? "."));
	await saveMissing(files, force);
}

async function main() {
	const options = readOptions();
	if (options.help) console.log(USAGE);
	else if (options.apkg) await patchApkg(options);
	else await saveSentences(options);
}

main().catch((error) => {
	const isUsageError =
		error instanceof UserError || error.code?.startsWith?.("ERR_PARSE_ARGS") || error.code === "ENOENT";
	console.error(isUsageError ? error.message : error);
	process.exitCode = 1;
});
