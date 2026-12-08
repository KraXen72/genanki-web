/** The reader's localStorage, under one key prefix. Storage errors never break reading. */

const PREFIX = "genanki-web:reader:";

export function readText(key: string): string | null {
	try {
		return localStorage.getItem(PREFIX + key);
	} catch {
		return null;
	}
}

export function writeText(key: string, value: string): void {
	try {
		localStorage.setItem(PREFIX + key, value);
	} catch {
		// reading still works for this visit when browser storage is full or unavailable
	}
}

/** The parsed JSON value under a key, or undefined when it is missing or damaged. */
export function readJson(key: string): unknown {
	const text = readText(key);
	if (text === null) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

export function writeJson(key: string, value: unknown): void {
	writeText(key, JSON.stringify(value));
}

export function remove(key: string): void {
	try {
		localStorage.removeItem(PREFIX + key);
	} catch {
		// nothing to clear when browser storage is unavailable
	}
}
