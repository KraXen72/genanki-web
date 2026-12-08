import { describe, expect, it } from "vitest";
import { parse, stringify } from "smol-toml";
import { bundledPacks } from "../src/core/packs";
import { compileBatch, deckId, escapeText } from "../src/core/compiler";
import { assemblePrompt, schemaExample } from "../src/core/prompt";
import queue from "../prompts/queue.md?raw";

const packs = bundledPacks();
const russian = packs.find((pack) => pack.manifest.key === "russian-vocabulary")!;
const example = () => schemaExample(russian) as any;
const compile = (document: ReturnType<typeof example>) => compileBatch(stringify(document), packs);

it("loads two packs without special exporter branches", () => {
	expect(packs.map((pack) => pack.manifest.key).sort()).toEqual(["basic", "russian-vocabulary"]);
});

it.each([1, 2, 3])("compiles %i paired meanings in exact field/card order", async (count) => {
	const document = example();
	document.notes[0].meanings = Array.from({ length: count }, (_, index) => ({
		sk: `Slovak ${index + 1}`,
		en: `English ${index + 1}`,
		sentence: `Ру́сский ${index + 1}`,
		translation: `Translation ${index + 1}`,
	}));
	const result = await compile(document);
	expect(result.payload.model.fields).toEqual([
		"ID",
		"Word",
		"Kind",
		"Aspect",
		"Partner",
		"Motion",
		"Usage",
		"SlovakMeaning1",
		"EnglishGloss1",
		"SlovakMeaning2",
		"EnglishGloss2",
		"SlovakMeaning3",
		"EnglishGloss3",
		"Sentence1",
		"Translation1",
		"Sentence2",
		"Translation2",
		"Sentence3",
		"Translation3",
	]);
	expect(result.payload.model.id).toBe(1401682072);
	expect(result.payload.model.name).toBe("Russian vocabulary v4");
	expect(result.payload.notes[0].fields).toEqual([
		document.notes[0].id,
		document.notes[0].word,
		"sloveso",
		"impf.",
		"сде́лать",
		"",
		"",
		...Array.from({ length: 3 }, (_, index) =>
			index < count ? [`Slovak ${index + 1}`, `English ${index + 1}`] : ["", ""],
		).flat(),
		...Array.from({ length: 3 }, (_, index) =>
			index < count ? [`Ру́сский ${index + 1}`, `Translation ${index + 1}`] : ["", ""],
		).flat(),
	]);
	expect(result.cardCount).toBe(2);
	expect(result.payload.model.cards.map((card) => card.name)).toEqual(["Russian → Slovak", "Slovak → Russian"]);
});

it("keeps unused meaning fields empty, combining stress and ё unchanged", async () => {
	const document = example();
	document.notes[0].word = "всё ещё до́ма";
	const result = await compile(document);
	expect(result.payload.notes[0].fields[1]).toBe("всё ещё до́ма");
	expect(result.payload.notes[0].fields.slice(15)).toEqual(["", "", "", ""]);
});

it("keeps meaning fields editable as escaped text without layout markup", async () => {
	const document = example();
	document.notes[0].meanings = [
		{ sk: "kniha & text", en: 'a "book"', sentence: "Я де́лаю э́то сам.", translation: "Robím." },
	];
	const result = await compile(document);
	expect(result.payload.notes[0].fields.slice(7, 13)).toEqual([
		"kniha &amp; text",
		"a &quot;book&quot;",
		"",
		"",
		"",
		"",
	]);
});

it("escapes text once and only changes newlines for lines mappings", async () => {
	const basic = packs.find((pack) => pack.manifest.key === "basic")!;
	const document = schemaExample(basic) as any;
	document.notes[0].answer = '<b>"A" & B</b>\nNext';
	const result = await compile(document);
	expect(result.payload.notes[0].fields[2]).toBe("&lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;<br>Next");
	expect(escapeText("'&")).toBe("&#39;&amp;");
});

it.each([
	{ sources: ["Lesson 1", "Lesson 1"], destination: "Lesson 1" },
	{ sources: [" Lesson 1 ", "Lesson 1"], destination: "Lesson 1" },
	{ sources: ["Lesson 1", "Lesson 2"], destination: "Mix" },
	{ sources: ["Lesson 1", undefined], destination: "Mix" },
	{ sources: ["", ""], destination: "Mix" },
])("resolves sources $sources to $destination", async ({ sources, destination }) => {
	const document = example();
	document.notes = sources.map((source, index) => ({
		...document.notes[0],
		id: `ru:делать:entry${index}`,
		source,
		meanings: [{ ...document.notes[0].meanings[0], sentence: `Я де́лаю э́то ${index} раз.` }],
	}));
	// smol-toml correctly omits undefined object properties.
	const result = await compile(document);
	expect(result.payload.deck.name).toBe(`Ruština::Vocabulary::${destination}`);
	expect(result.filename).toBe(`${destination.toLowerCase().replaceAll(" ", "_")}__russian_vocabulary.apkg`);
});

it.each([
	{
		template: "Russian vocabulary",
		source: "YouTube - ЕГОР ШКРЕД - Smashing Rooms",
		filename: "youtube_-_egor_shkred_-_smashing_rooms__russian_vocabulary.apkg",
	},
	{
		template: "Ruská slovná zásoba",
		source: "  Čítanie / кни́га: урок 1?  ",
		filename: "citanie_kniga_urok_1__ruska_slovna_zasoba.apkg",
	},
	{ template: "📚", source: "🎬", filename: "source__template.apkg" },
])("names downloads $filename", async ({ template, source, filename }) => {
	const document = example();
	document.notes[0].source = source;
	const pack = { ...russian, manifest: { ...russian.manifest, name: template } };
	const result = await compileBatch(stringify(document), [pack]);

	expect(result.filename).toBe(filename);
});

it("uses stable positive safe deck IDs and distinct full paths", async () => {
	const id = await deckId("Ruština::Vocabulary::Lesson 1");
	expect(await deckId("Ruština::Vocabulary::Lesson 1")).toBe(id);
	expect(Number.isSafeInteger(id)).toBe(true);
	expect(id).toBeGreaterThan(0);
	expect(await deckId("Ruština::Vocabulary::Mix")).not.toBe(id);
});

it("deduplicates identical IDs, blocks conflicts, and warns for distinct IDs with identical content", async () => {
	const document = example();
	document.notes.push(structuredClone(document.notes[0]));
	expect((await compile(document)).duplicates).toBe(1);
	document.notes[1].word = "до́м";
	await expect(compile(document)).rejects.toThrow("conflicting content");
	document.notes[1] = { ...document.notes[0], id: "ru:делать:other" };
	await expect(compile(document)).rejects.toThrow("repeats the sentence of note");

	const basic = packs.find((pack) => pack.manifest.key === "basic")!;
	const basicDocument = schemaExample(basic) as any;
	basicDocument.notes.push({ ...basicDocument.notes[0], id: "other" });
	expect((await compile(basicDocument)).warnings).toEqual([
		'IDs "study:photosynthesis" and "other" have the same content. Check whether these are separate entries.',
	]);
});

it("deduplicates reordered nested properties but rejects reordered meanings", async () => {
	const document = example();
	const first = document.notes[0];
	first.meanings = [
		{ sk: "kniha", en: "book", sentence: "Э́то кни́га.", translation: "To je kniha." },
		{ sk: "zväzok", en: "volume", sentence: "Пе́рвый том.", translation: "Prvý zväzok." },
	];
	const reordered = Object.fromEntries(Object.entries(first).reverse());
	const reorderedMeanings = first.meanings.map((meaning: Record<string, unknown>) =>
		Object.fromEntries(Object.entries(meaning).reverse()),
	);
	reordered.meanings = reorderedMeanings;
	document.notes.push(reordered);

	const result = await compile(document);

	expect(result.duplicates).toBe(1);
	expect(result.payload.notes.map((note) => note.id)).toEqual([first.id]);

	reorderedMeanings.reverse();

	await expect(compile(document)).rejects.toThrow("conflicting content");
});

it("unwraps a single pasted TOML fence but requires plain TOML files", async () => {
	const fenced = `\`\`\`toml\n${stringify(example())}\n\`\`\``;
	expect((await compileBatch(fenced, packs)).payload.notes).toHaveLength(1);
	await expect(compileBatch(fenced, packs, false)).rejects.toThrow();
});

it("unwraps a fence pasted with Windows line breaks", async () => {
	const fenced = `\`\`\`toml\r\n${stringify(example()).replaceAll("\n", "\r\n")}\r\n\`\`\``;
	expect((await compileBatch(fenced, packs)).payload.notes).toHaveLength(1);
});

it.each([
	["a zero-width space", "Lesson\u200b 1"],
	["a double space", "Lesson  1"],
	["a leading space", " Lesson 1"],
])("treats a source with %s as the same source", async (_name, variant) => {
	const document = example();
	document.notes[0].source = "Lesson 1";
	document.notes.push({ ...structuredClone(document.notes[0]), source: variant });

	const result = await compile(document);

	expect(result.duplicates).toBe(1);
	expect(result.payload.deck.name.endsWith("::Lesson 1")).toBe(true);
});

it("rejects a deck separator after a line separator in the source", async () => {
	const document = example();
	document.notes[0].source = "Lesson\u2028::Extra";
	await expect(compile(document)).rejects.toThrow("::");
});

it.each([
	[
		"unknown property",
		(d: any) => {
			d.notes[0].typo = "x";
		},
		"notes.0.typo",
	],
	[
		"wrong type",
		(d: any) => {
			d.notes[0].word = 12;
		},
		"notes.0.word",
	],
	[
		"missing required field",
		(d: any) => {
			delete d.notes[0].word;
		},
		"notes.0.word",
	],
	[
		"unsupported version",
		(d: any) => {
			d.template_version = 1;
		},
		"template_version",
	],
	[
		"unsupported format",
		(d: any) => {
			d.format_version = 2;
		},
		"format_version",
	],
	[
		"unknown template",
		(d: any) => {
			d.template = "absent";
		},
		"Unknown template",
	],
	[
		"too many meanings",
		(d: any) => {
			d.notes[0].meanings = Array(4).fill(d.notes[0].meanings[0]);
		},
		"3 items",
	],
	[
		"em dash",
		(d: any) => {
			d.notes[0].word = "сло́во—";
		},
		'contains "—"',
	],
	[
		"HTML",
		(d: any) => {
			d.notes[0].word = "<b>сло́во</b>";
		},
		'contains "<", ">"',
	],
	[
		"Anki syntax",
		(d: any) => {
			d.notes[0].word = "{{Word}}";
		},
		'contains "{{", "}}"',
	],
	[
		"unpaired example",
		(d: any) => {
			delete d.notes[0].meanings[0].translation;
		},
		"translation",
	],
	[
		"deck hierarchy",
		(d: any) => {
			d.notes[0].source = "Lesson::1";
		},
		'notes.0.source (note "ru:делать:general"): contains "::"',
	],
	[
		"control characters",
		(d: any) => {
			d.notes[0].word = "a\x1fb";
		},
		"control characters",
	],
	[
		"blank ID",
		(d: any) => {
			d.notes[0].id = " ";
		},
		"must not be blank",
	],
])("rejects %s without coercion", async (_label, mutate, expected) => {
	const document = example();
	mutate(document);
	await expect(compile(document)).rejects.toThrow(expected);
});

it("enforces input and note limits", async () => {
	await expect(compileBatch("x".repeat(4 * 1024 * 1024 + 1), packs)).rejects.toThrow("4 MiB");
	const document = example();
	document.notes = Array(2001).fill(document.notes[0]);
	await expect(compile(document)).rejects.toThrow("2000");
});

describe.each(packs)("schema-derived prompt for $manifest.key", (pack) => {
	it("uses the shared queue and ends with valid, schema-compatible TOML", () => {
		const prompt = assemblePrompt(pack);
		expect(prompt.startsWith(queue.trim())).toBe(true);
		expect(prompt).toContain(pack.prompt.trim());
		expect(prompt.indexOf(pack.prompt.trim())).toBeGreaterThan(queue.trim().length);
		const match = prompt.match(/```toml\n([\s\S]+)\n```$/)!;
		expect(match).not.toBeNull();
		const parsed = parse(match[1]);
		expect(pack.validate(parsed), JSON.stringify(pack.validate.errors)).toBe(true);
		expect(parsed.template).toBe(pack.manifest.key);
		expect(parsed.template_version).toBe(pack.manifest.input_version);
	});
});

it("rejects formatting syntax and em dashes after newlines too", async () => {
	const document = example();
	document.notes[0].word = "сло́во\n—";
	await expect(compile(document)).rejects.toThrow('contains "—"');
});

it("reports every problem in one run with its note and failing text", async () => {
	const document = example();
	const [note] = document.notes;
	const notes = Array.from({ length: 40 }, (_, index) => {
		return { ...structuredClone(note), id: `ru:слово${index}:general`, word: "сло́во—" };
	});
	notes.push({ ...notes[0], word: "друго́е" });
	notes.push({ ...note, id: "ru:нота:general", word: "a\x1fb" });
	notes.push({ ...note, id: "ru:лишнее:general", extra: "x" });
	document.notes = notes;

	const error = await compile(document).catch((failure: Error) => failure);
	const lines = (error as Error).message.split("\n");

	expect(lines).toHaveLength(43);
	expect(lines).toContain(
		'notes.39.word (note "ru:слово39:general"): contains "—", which is not allowed. Value: "сло́во—".',
	);
	expect(lines).toContain('notes.41.word (note "ru:нота:general"): control characters are not allowed.');
	expect(lines).toContain('notes.42.extra (note "ru:лишнее:general"): is not a known field; remove it.');
	expect(lines).toContain('notes.40.id: conflicting content for ID "ru:слово0:general".');
});

it("explains a pattern it cannot break down by showing the value", async () => {
	const document = example();
	document.notes[0].source = "bad\x1fsource";
	await expect(compile(document)).rejects.toThrow("does not match the pattern");
});

it("reports wrong constants with the expected value", async () => {
	const document = example();
	document.format_version = 2;
	await expect(compile(document)).rejects.toThrow("format_version: must be 1, not 2.");
});

it("checks the size of escaped fields rather than just source character counts", async () => {
	const document = example();
	document.notes[0].meanings = Array.from({ length: 3 }, () => ({
		sk: "&".repeat(4000),
		en: "gloss",
		sentence: "Я де́лаю э́то сам.",
		translation: "Robím to sám.",
	}));
	const pack = {
		...russian,
		manifest: {
			...russian.manifest,
			fields: [{ name: "Meanings", path: "meanings", format: "list" as const, item_path: "sk" }],
		},
	};
	await expect(compileBatch(stringify(document), [pack])).rejects.toThrow("32 KiB");
});
