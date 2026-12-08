import type { Severity, ValidatorResult } from "./types";

/** Where a finding applies: one note, optionally one of its fields, or the whole batch. */
export type Location = { noteId: string; field?: string } | "batch";

/** One reported problem; `rule` (such as `stress.missing`) identifies the check that found it. */
export interface Finding {
	severity: Severity;
	rule: string;
	text: string;
	noteId?: string;
}

const RESULT_KEYS = {
	error: "errors",
	review: "reviewWarnings",
	notice: "notices",
} as const satisfies Record<Severity, keyof ValidatorResult>;

function describe(message: string, at: Location | undefined): string {
	if (at === undefined) return message;
	if (at === "batch") return `batch: ${message}`;
	if (at.field) return `note "${at.noteId}", ${at.field}: ${message}`;
	return `note "${at.noteId}": ${message}`;
}

/**
 * Collects findings from every validator of one validation run.
 *
 * Without a location, the message is used as written, which suits summaries such as a list of
 * unchecked words.
 */
export class Report {
	readonly findings: Finding[] = [];

	/** @param noteIds the batch's note order, which orders the result */
	constructor(private readonly noteIds: readonly string[] = []) {}

	add(severity: Severity, rule: string, message: string, at?: Location): void {
		const noteId = typeof at === "object" ? at.noteId : undefined;
		this.findings.push({ severity, rule, text: describe(message, at), noteId });
	}

	/** Orders findings by note, then by the order validators reported them, and drops repeats. */
	result(): ValidatorResult {
		const noteOrder = new Map(this.noteIds.map((id, index) => [id, index]));
		const afterAllNotes = this.noteIds.length + 1;
		const position = (finding: Finding) => {
			if (finding.noteId === undefined) return afterAllNotes;
			return noteOrder.get(finding.noteId) ?? this.noteIds.length;
		};
		// Array.prototype.sort is stable, so findings of one note keep the validators' order
		const ordered = [...this.findings].sort((left, right) => position(left) - position(right));

		const result: ValidatorResult = { errors: [], reviewWarnings: [], notices: [] };
		const reported = { errors: new Set<string>(), reviewWarnings: new Set<string>(), notices: new Set<string>() };
		for (const finding of ordered) {
			const key = RESULT_KEYS[finding.severity];
			if (reported[key].has(finding.text)) continue;
			reported[key].add(finding.text);
			result[key].push(finding.text);
		}
		return result;
	}
}
