import { BAND, bucketsFor, comprehension } from "./model";
import type { Sentence, Word } from "./session";
import { sentenceRanks, sentenceWords } from "./session";

export interface PoolBucket {
	bucket: number;
	minRank: number;
	maxRank: number;
	shards: { file: string }[];
}

/** Enough fresh sentences in the target band that picks stay varied. */
export const FRESH_TARGET = 300;

/**
 * The part of the sentence data that is downloaded. Shards are loaded one per bucket at a time,
 * only for the buckets near the reader's vocabulary, and more only when the fresh sentences in
 * the target band run low, so a phone downloads a few megabytes instead of the whole pool.
 */
export class SentencePool {
	private readonly loaded = new Map<number, Sentence[][]>();
	private readonly ranksCache = new WeakMap<Sentence, number[]>();
	private readonly lemmasCache = new WeakMap<Sentence, string[]>();

	constructor(
		private readonly buckets: readonly PoolBucket[],
		private readonly words: readonly Word[],
		private readonly loadShard: (file: string) => Promise<Sentence[]>,
	) {}

	/** Ranks of the sentence's distinct words, in sentenceWords order. */
	ranks(sentence: Sentence): number[] {
		let ranks = this.ranksCache.get(sentence);
		if (!ranks) {
			ranks = sentenceRanks(sentence, this.words);
			this.ranksCache.set(sentence, ranks);
		}
		return ranks;
	}

	/** Lemmas of the sentence's distinct words, in sentenceWords order. */
	lemmas(sentence: Sentence): string[] {
		let lemmas = this.lemmasCache.get(sentence);
		if (!lemmas) {
			lemmas = sentenceWords(sentence).map((index) => this.words[index]?.[0] ?? "");
			this.lemmasCache.set(sentence, lemmas);
		}
		return lemmas;
	}

	/** Loaded sentences of the buckets that matter for this vocabulary. */
	candidates(theta: number): Sentence[] {
		return bucketsFor(this.buckets, theta).flatMap((bucket) => (this.loaded.get(bucket.bucket) ?? []).flat());
	}

	/** How many shards of a bucket are loaded; for tests and diagnostics. */
	loadedShards(bucket: number): number {
		return this.loaded.get(bucket)?.length ?? 0;
	}

	/** Whether the loaded sentences hold FRESH_TARGET usable ones in the target band; stops counting there. */
	private hasFresh(
		theta: number,
		usable: (sentence: Sentence) => boolean,
		offsetsOf: (sentence: Sentence) => readonly number[] | undefined,
	): boolean {
		let fresh = 0;
		for (const sentence of this.candidates(theta)) {
			if (!usable(sentence)) continue;
			const p = comprehension(theta, this.ranks(sentence), offsetsOf(sentence));
			if (p >= BAND[0] && p <= BAND[1] && ++fresh >= FRESH_TARGET) return true;
		}
		return false;
	}

	/**
	 * Loads shards until the useful buckets hold FRESH_TARGET fresh in-band sentences, or until
	 * every one of their shards is loaded. Each round loads the next shard of every useful bucket.
	 */
	async ensure(
		theta: number,
		usable: (sentence: Sentence) => boolean,
		offsetsOf: (sentence: Sentence) => readonly number[] | undefined = () => undefined,
	): Promise<void> {
		const useful = bucketsFor(this.buckets, theta);
		for (;;) {
			if (this.hasFresh(theta, usable, offsetsOf)) return;
			const missing = useful.filter((bucket) => (this.loaded.get(bucket.bucket)?.length ?? 0) < bucket.shards.length);
			if (!missing.length) return;

			await Promise.all(
				missing.map(async (bucket) => {
					const shards = this.loaded.get(bucket.bucket) ?? [];
					const shard = bucket.shards[shards.length];
					const sentences = await this.loadShard(shard.file);
					// another call may have loaded the same shard meanwhile
					const current = this.loaded.get(bucket.bucket) ?? [];
					if (current.length === shards.length) this.loaded.set(bucket.bucket, [...current, sentences]);
				}),
			);
		}
	}
}
