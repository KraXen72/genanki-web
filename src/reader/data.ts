import { decompress } from "fzstd";
import manifestJson from "./data/manifest.json";
import type { Sentence, Word } from "./session";

export interface Shard {
	file: string;
	sentences: number;
}

export interface Bucket {
	bucket: number;
	minRank: number;
	maxRank: number;
	sentences: number;
	shards: Shard[];
}

export interface Manifest {
	words: number;
	buckets: Bucket[];
	sources: Record<string, number>;
}

export const MANIFEST: Manifest = manifestJson;

/** Every data file with its content-hashed URL; unchanged files keep their URL across deploys. */
const fileUrls = import.meta.glob<string>("./data/*.json.zst", {
	query: "?url",
	import: "default",
	eager: true,
});

function urlOf(file: string): URL {
	const path = fileUrls[`./data/${file}`];
	if (!path) throw new Error(`Missing sentence data: ${file}`);
	return new URL(path, location.href);
}

async function loadJson<T>(file: string): Promise<T> {
	const response = await fetch(urlOf(file));
	if (!response.ok) throw new Error(`Could not load sentences: ${response.status}`);
	const bytes = new Uint8Array(await response.arrayBuffer());
	return JSON.parse(new TextDecoder().decode(decompress(bytes))) as T;
}

const pending = new Map<string, Promise<unknown>>();

function once<T>(file: string): Promise<T> {
	let promise = pending.get(file) as Promise<T> | undefined;
	if (!promise) {
		promise = loadJson<T>(file).catch((error: unknown) => {
			// the next attempt tries again instead of keeping the failure
			pending.delete(file);
			throw error;
		});
		pending.set(file, promise);
	}
	return promise;
}

export function loadWords(): Promise<Word[]> {
	return once<Word[]>("words.json.zst");
}

export function loadShard(file: string): Promise<Sentence[]> {
	return once<Sentence[]>(file);
}
