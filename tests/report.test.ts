import { afterEach, describe, expect, it, vi } from "vitest";
import { bundledPacks } from "../src/core/packs";
import { preloadValidators } from "../src/validators";
import { Report } from "../src/validators/report";

const packs = bundledPacks();
const pack = (key: string) => packs.find((candidate) => candidate.manifest.key === key)!;

describe("Report", () => {
	it("formats note, field, batch, and summary locations", () => {
		const report = new Report(["ru:a:general"]);

		report.add("error", "test.field", "field problem", { noteId: "ru:a:general", field: "Word" });
		report.add("review", "test.note", "note problem", { noteId: "ru:a:general" });
		report.add("review", "test.batch", "batch problem", "batch");
		report.add("notice", "test.summary", "Summary line.");

		expect(report.result()).toEqual({
			errors: ['note "ru:a:general", Word: field problem'],
			reviewWarnings: ['note "ru:a:general": note problem', "batch: batch problem"],
			notices: ["Summary line."],
		});
	});

	it("orders findings by note, keeps reporting order within a note, and puts the batch last", () => {
		const report = new Report(["first", "second"]);

		report.add("error", "stress.a", "batch-wide", "batch");
		report.add("error", "stress.a", "second from stress", { noteId: "second" });
		report.add("error", "stress.a", "first from stress", { noteId: "first" });
		report.add("error", "aspect.a", "second from aspect", { noteId: "second" });
		report.add("error", "aspect.a", "first from aspect", { noteId: "first" });

		expect(report.result().errors).toEqual([
			'note "first": first from stress',
			'note "first": first from aspect',
			'note "second": second from stress',
			'note "second": second from aspect',
			"batch: batch-wide",
		]);
	});

	it("drops identical lines but keeps the rule code of every finding", () => {
		const report = new Report(["ru:a:general"]);

		report.add("review", "rule.one", "same text", { noteId: "ru:a:general" });
		report.add("review", "rule.two", "same text", { noteId: "ru:a:general" });

		expect(report.result().reviewWarnings).toEqual(['note "ru:a:general": same text']);
		expect(report.findings.map((finding) => finding.rule)).toEqual(["rule.one", "rule.two"]);
	});

	it("collects a large batch's findings in linear time", () => {
		const noteIds = Array.from({ length: 5000 }, (_, i) => `ru:word${i}:general`);
		const report = new Report(noteIds);
		for (const noteId of noteIds) {
			for (let i = 0; i < 8; i++) report.add("review", "rule", `finding ${i}`, { noteId });
		}

		const started = performance.now();
		const { reviewWarnings } = report.result();

		expect(reviewWarnings).toHaveLength(40_000);
		// checking each line against every earlier one took seconds here
		expect(performance.now() - started).toBeLessThan(500);
	});
});

describe("preloadValidators", () => {
	const realFetch = globalThis.fetch;
	let requested: string[];

	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	function recordRequests() {
		requested = [];
		globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			requested.push(String(input instanceof Request ? input.url : input));
			return realFetch(input, init);
		}) as typeof fetch;
	}

	it("downloads nothing for a pack without validators", () => {
		recordRequests();

		preloadValidators(pack("basic"));

		expect(requested).toEqual([]);
	});

	it("downloads the dictionaries of the Russian validators", () => {
		recordRequests();

		preloadValidators(pack("russian-vocabulary"));

		const assets = requested.map((url) => url.split("/").at(-1));
		expect(assets.sort()).toEqual(["aspects.tsv.zst", "dictionary.txt.zst", "lexicon.txt.zst"]);
	});
});
