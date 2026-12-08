/**
 * Reads stressed word forms from OpenRussian's public database on TogetherDB.
 *
 * The GitHub CSVs from 2020 lack newer words and the declined forms of participles. The
 * TogetherDB export is newer but stopped updating on 2026-01-06, although the website itself
 * still receives new words.
 */

const SOURCE_URL = "https://worker.togetherdb.com/connections/fwoedz5fvtwvq03v/databases/openrussian_public";

async function downloadTable(table) {
	const exportUrl = `${SOURCE_URL}/tables/${table}/export?expand=false&filter=&separator=%2C`;
	const exportResponse = await fetch(exportUrl, { method: "POST" });
	if (!exportResponse.ok) throw new Error(`Could not export ${table}: ${exportResponse.status}`);
	const { result } = await exportResponse.json();

	const response = await fetch(`https://worker.togetherdb.com/exports/${result.exportKey}`);
	if (!response.ok) throw new Error(`Could not download ${table}: ${response.status}`);

	return await response.text();
}

/** Reads a quoted field that starts at `start`; returns its text and the index after it. */
function readQuoted(text, start) {
	let value = "";
	let index = start + 1;
	for (;;) {
		const quote = text.indexOf('"', index);
		if (quote < 0) return { value: value + text.slice(index), end: text.length };
		value += text.slice(index, quote);
		// a doubled quote stands for one quote character
		if (text[quote + 1] !== '"') return { value, end: quote + 1 };
		value += '"';
		index = quote + 2;
	}
}

/**
 * Parses CSV with quoted fields, which can contain commas, quotes and line breaks, and calls
 * `onRow` with the fields of each row.
 *
 * Fields are sliced from the text whole: building them a character at a time made the
 * OpenRussian forms table take about a gigabyte.
 */
function parseCsv(text, onRow) {
	let row = [];
	let index = 0;
	while (index < text.length) {
		let field = "";
		if (text[index] === '"') {
			const quoted = readQuoted(text, index);
			field = quoted.value;
			index = quoted.end;
		}
		let end = index;
		while (end < text.length && text[end] !== "," && text[end] !== "\n") end++;
		field += text.slice(index, end).replaceAll("\r", "");
		row.push(field);
		index = end + 1;
		if (end >= text.length || text[end] === "\n") {
			onRow(row);
			row = [];
		}
	}
}

/** Turns CSV rows into objects with only the named columns, which the table must have. */
export function parseTable(text, columns) {
	let indices;
	const rows = [];
	parseCsv(text.replace(/^\uFEFF/, ""), (row) => {
		if (!indices) {
			indices = columns.map((column) => {
				const index = row.indexOf(column);
				if (index < 0) throw new Error(`OpenRussian table lacks column "${column}".`);
				return index;
			});
			return;
		}
		rows.push(Object.fromEntries(columns.map((column, i) => [column, row[indices[i]]])));
	});
	return rows;
}

/**
 * Cells can hold several comma-separated forms, such as "ко'фтой, ко'фтою". OpenRussian marks
 * stress with an apostrophe after the stressed vowel.
 */
export function splitApostropheForms(cell) {
	return (cell ?? "").toLowerCase().split(/[,;/\s]+/);
}

/** Downloads shared word metadata and the tables needed by the selected dictionary builds. */
export async function downloadOpenRussianData({ includeForms = false, includeVerbs = false } = {}) {
	const [wordsCsv, formsCsv, verbsCsv] = await Promise.all([
		downloadTable("words"),
		includeForms ? downloadTable("words_forms") : undefined,
		includeVerbs ? downloadTable("verbs") : undefined,
	]);
	const words = parseTable(wordsCsv, ["id", "type", "accented", "disabled", "created_at", "rank"]);
	// created_at holds ISO timestamps, so the latest one sorts last
	const createdDates = words.map((word) => word.created_at ?? "").sort();
	return {
		words,
		wordForms: formsCsv ? parseTable(formsCsv, ["word_id", "form"]) : [],
		verbs: verbsCsv ? parseTable(verbsCsv, ["word_id", "aspect", "partner"]) : [],
		newestWord: createdDates.at(-1) ?? "",
	};
}

/**
 * Downloads the headwords and inflected forms of all words that are not disabled.
 *
 * Forms keep OpenRussian's apostrophe stress marks. `newestWord` is the date the newest word was
 * added, to record which state of the database the dictionary was built from.
 */
export async function downloadOpenRussianForms(data) {
	const { words, wordForms, newestWord } = data ?? (await downloadOpenRussianData({ includeForms: true }));

	const enabledWords = words.filter((word) => word.disabled !== "1");
	const enabledIds = new Set(enabledWords.map((word) => word.id));
	const enabledForms = wordForms.filter((wordForm) => enabledIds.has(wordForm.word_id));

	const forms = new Set([
		...enabledWords.flatMap((word) => splitApostropheForms(word.accented)),
		...enabledForms.flatMap((wordForm) => splitApostropheForms(wordForm.form)),
	]);

	return { forms: [...forms], newestWord };
}
