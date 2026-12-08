/**
 * Reading-comprehension model for genanki read.
 *
 * Each word is known with a Rasch (one-parameter logistic) probability that falls with its
 * frequency rank: P(known) = σ(SLOPE · (θ − ln rank)), where θ = ln(vocabulary size). A word
 * whose rank equals the vocabulary size is known half the time. A sentence is understood when
 * all of its words are known, so its probability is the product over its distinct words; this
 * matches the lexical-coverage finding that one or two unknown words break a sentence.
 *
 * After each answer θ takes one online gradient step on the log-likelihood of that answer, the
 * Elo-style update of adaptive practice systems: θ += K · (outcome − p) · w. The weight w is
 * Σ(1 − p_i) / (1 − p), the exact gradient of the product model divided by the slope; for a
 * one-word sentence it is 1 and the step is the classic Elo step. K shrinks with the number of
 * answers, so a new learner settles quickly and a calibrated one stays steady.
 *
 * The reader answers almost only Again or Good, so those two carry the model: Again is outcome
 * 0 and Good is outcome 1. Sentences are picked so about 85% are understood; at that rate a
 * Good moves θ by about K · 0.15 and an Again by about K · 0.85, so the estimate stays put when
 * the reader understands as much as predicted.
 */

export type Rating = "again" | "hard" | "good" | "easy";

export interface LearnerState {
	/** ln(estimated vocabulary size). */
	theta: number;
	/** Answers since the estimate was last set by hand; drives the step size. */
	answers: number;
}

/** How sharply word knowledge drops around the vocabulary size (Rasch discrimination). */
export const SLOPE = 1.5;
export const MIN_VOCABULARY = 100;
export const MAX_VOCABULARY = 30_000;
export const DEFAULT_VOCABULARY = 2000;
/** Share of sentences the reader should understand. */
export const TARGET = 0.85;
/** Predicted comprehension that still counts as a good pick. */
export const BAND: readonly [number, number] = [0.75, 0.93];
/** When the band holds fewer fresh sentences, the ones closest to the target are used. */
export const MIN_CANDIDATES = 12;

/** Step size for the first answer and the floor it decays to. */
export const STEP_START = 1.2;
export const STEP_FLOOR = 0.06;
/** Answers after which the step has halved. */
export const STEP_HALF_LIFE = 12;
/** No single answer moves the estimate by more than a factor of two. */
export const MAX_STEP = Math.LN2;

export const OUTCOME: Record<Rating, number> = { again: 0, hard: 0.5, good: 1, easy: 1 };
/** Easy is a Good that also says the sentence was too easy, so it moves twice as far. */
export const STEP_MULTIPLIER: Record<Rating, number> = { again: 1, hard: 1, good: 1, easy: 2 };

/** Personal word offsets stay within ±6 log-odds (about 0.25% to 99.75% from even odds). */
export const MAX_OFFSET = 6;
/** Offset step for a word's first answers, the floor it decays to, and the decay pace. */
export const WORD_STEP_START = 1.0;
export const WORD_STEP_FLOOR = 0.2;
export const WORD_STEP_HALF_LIFE = 3;
/** No single answer moves a word's offset by more than this. */
export const MAX_WORD_STEP = 1.5;
/**
 * How much an unmarked word counts as known when the reader marked other words. With Good the
 * reader read the sentence and pointed out every gap; with Again some gaps may be unmarked.
 */
export const UNMARKED_CONFIDENCE: Record<Rating, number> = {
	again: 0.5,
	hard: 0.5,
	good: 1,
	easy: 1,
};

export const MIN_THETA = Math.log(MIN_VOCABULARY);
export const MAX_THETA = Math.log(MAX_VOCABULARY);

export function clampTheta(theta: number): number {
	if (!Number.isFinite(theta)) return Math.log(DEFAULT_VOCABULARY);
	return Math.min(MAX_THETA, Math.max(MIN_THETA, theta));
}

export function thetaForVocabulary(vocabulary: number): number {
	return clampTheta(Math.log(vocabulary));
}

/** Estimated vocabulary size, rounded to a readable number. */
export function vocabularyOf(theta: number): number {
	const size = Math.exp(clampTheta(theta));
	const unit = size < 1000 ? 10 : size < 10_000 ? 50 : 100;
	return Math.round(size / unit) * unit;
}

export function initialState(vocabulary = DEFAULT_VOCABULARY): LearnerState {
	return { theta: thetaForVocabulary(vocabulary), answers: 0 };
}

/** A stored state that is missing or damaged falls back to the default. */
export function normalizeState(value: unknown): LearnerState {
	const state = value as Partial<LearnerState> | null;
	if (!state || typeof state !== "object" || typeof state.theta !== "number") {
		return initialState();
	}
	const answers =
		typeof state.answers === "number" && Number.isFinite(state.answers) && state.answers > 0
			? Math.floor(state.answers)
			: 0;
	return { theta: clampTheta(state.theta), answers };
}

/** ln σ(x), accurate for large |x|. */
function logSigmoid(x: number): number {
	return x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x));
}

function safeOffset(offset: number | undefined): number {
	return offset !== undefined && Number.isFinite(offset) ? Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, offset)) : 0;
}

/** The word's log-odds of being known: frequency-based, plus the reader's own offset. */
function logit(theta: number, rank: number, offset?: number): number {
	const safeRank = Number.isFinite(rank) && rank >= 1 ? rank : 1;
	return SLOPE * (theta - Math.log(safeRank)) + safeOffset(offset);
}

/**
 * Probability that a word of this frequency rank (1 = most common) is known. `offset` is the
 * reader's personal correction for the word in log-odds; positive means better known.
 */
export function wordKnown(theta: number, rank: number, offset?: number): number {
	return Math.exp(logSigmoid(logit(theta, rank, offset)));
}

/** Probability that every word of the sentence is known; a sentence without words is 1. */
export function comprehension(theta: number, ranks: readonly number[], offsets?: readonly number[]): number {
	let logP = 0;
	for (const [i, rank] of ranks.entries()) {
		logP += logSigmoid(logit(theta, rank, offsets?.[i]));
	}
	return Math.exp(logP);
}

/** Per-word chances of not knowing each word, with the sentence's log-probability of being understood. */
function sentenceDoubt(theta: number, ranks: readonly number[], offsets?: readonly number[]) {
	let logP = 0;
	let unknownTotal = 0;
	const unknown = ranks.map((rank, i) => {
		const z = logit(theta, rank, offsets?.[i]);
		logP += logSigmoid(z);
		return Math.exp(logSigmoid(-z));
	});
	for (const value of unknown) unknownTotal += value;
	return { unknown, unknownTotal, logP };
}

/** Σ(1 − p_i) / (1 − p): how strongly θ moves this sentence's probability, 1 for one word. */
export function gradientWeight(theta: number, ranks: readonly number[], offsets?: readonly number[]): number {
	if (!ranks.length) return 1;
	const { unknownTotal: unknown, logP } = sentenceDoubt(theta, ranks, offsets);
	const missing = -Math.expm1(logP);
	// as every word becomes certain the ratio tends to 1; it always lies between 1 and the word count
	if (missing < 1e-12) return 1;
	return Math.min(ranks.length, Math.max(1, unknown / missing));
}

export function stepSize(answers: number): number {
	const done = Number.isFinite(answers) && answers > 0 ? answers : 0;
	return Math.max(STEP_FLOOR, STEP_START / (1 + done / STEP_HALF_LIFE));
}

/** The learner state after answering a sentence with these word ranks. */
export function update(
	state: LearnerState,
	ranks: readonly number[],
	rating: Rating,
	offsets?: readonly number[],
): LearnerState {
	const theta = clampTheta(state.theta);
	const predicted = comprehension(theta, ranks, offsets);
	const raw =
		stepSize(state.answers) *
		STEP_MULTIPLIER[rating] *
		(OUTCOME[rating] - predicted) *
		gradientWeight(theta, ranks, offsets);
	const step = Math.min(MAX_STEP, Math.max(-MAX_STEP, raw));
	return {
		theta: clampTheta(theta + step),
		answers: Math.max(0, Math.floor(state.answers) || 0) + 1,
	};
}

/** What the model remembers about one word for this reader. */
export interface WordStat {
	/** Personal correction in log-odds; positive means better known than its rank suggests. */
	offset: number;
	/** Answers that included the word. */
	seen: number;
}

export function wordStepSize(seen: number): number {
	const done = Number.isFinite(seen) && seen > 0 ? seen : 0;
	return Math.max(WORD_STEP_FLOOR, WORD_STEP_START / (1 + done / WORD_STEP_HALF_LIFE));
}

export function normalizeWordStat(value: unknown): WordStat {
	const stat = value as Partial<WordStat> | null;
	return {
		offset: safeOffset(typeof stat?.offset === "number" ? stat.offset : 0),
		seen: typeof stat?.seen === "number" && Number.isFinite(stat.seen) && stat.seen > 0 ? Math.floor(stat.seen) : 0,
	};
}

/**
 * New statistics for the distinct words of an answered sentence, in the same order.
 *
 * Without marks every word gets its share of the sentence-level gradient,
 * (outcome − p) · (1 − p_i) / (1 − p): on Good each word gains in proportion to how doubtful it
 * was, and on Again the blame goes mostly to the words most likely to be unknown. The share is
 * always between 0 and 1.
 *
 * Marked words are observed directly as unknown and move by −p_i. Unmarked words in a sentence
 * with marks count as known, fully on Good and Easy and at half weight on Again and Hard, and
 * move by c · (1 − p_i).
 */
export function updateWords(
	theta: number,
	ranks: readonly number[],
	stats: readonly WordStat[],
	rating: Rating,
	marked: readonly boolean[] = [],
	/** Something without a word entry (a name) was marked, so unmarked words count as known. */
	otherMarked = false,
): WordStat[] {
	const safeTheta = clampTheta(theta);
	const offsets = stats.map((stat) => safeOffset(stat?.offset));
	const { unknown, unknownTotal, logP } = sentenceDoubt(safeTheta, ranks, offsets);
	const anyMarked = otherMarked || marked.some(Boolean);
	const predicted = Math.exp(logP);
	const missing = -Math.expm1(logP);

	return unknown.map((doubt, i) => {
		const previous = normalizeWordStat(stats[i]);
		let gradient: number;
		if (anyMarked) {
			gradient = marked[i] ? -(1 - doubt) : UNMARKED_CONFIDENCE[rating] * doubt;
		} else {
			// as every word becomes certain, the share tends to each word's part of the total doubt
			const share = missing > 1e-12 ? doubt / missing : unknownTotal > 0 ? doubt / unknownTotal : 0;
			gradient = (OUTCOME[rating] - predicted) * Math.min(1, share);
		}
		const step = Math.max(
			-MAX_WORD_STEP,
			Math.min(MAX_WORD_STEP, wordStepSize(previous.seen) * STEP_MULTIPLIER[rating] * gradient),
		);
		return { offset: safeOffset(previous.offset + step), seen: previous.seen + 1 };
	});
}

export interface Candidate<T> {
	item: T;
	predicted: number;
}

/** Pools larger than this are sampled; scoring every item took up to 200 ms per answer. */
const SAMPLE_FROM = 2000;
/** Random probes before a sampled pick gives up and scores every item. */
const SAMPLE_TRIES = 3000;

/**
 * Probes random items until MIN_CANDIDATES distinct fresh ones are in the band, then picks one
 * of them. Every fresh in-band item is equally likely, as with a full scan. Returns undefined
 * when the probes find too few, so the caller scores every item instead.
 */
function sampleInBand<T>(
	items: readonly T[],
	predict: (item: T) => number,
	isRecent: (item: T) => boolean,
	random: () => number,
): Candidate<T> | undefined {
	const found = new Map<T, number>();
	for (let tries = 0; tries < SAMPLE_TRIES && found.size < MIN_CANDIDATES; tries++) {
		const item = items[randomIndex(items.length, random)];
		if (found.has(item) || isRecent(item)) continue;
		const predicted = predict(item);
		if (predicted >= BAND[0] && predicted <= BAND[1]) found.set(item, predicted);
	}
	if (found.size < MIN_CANDIDATES) return undefined;

	const candidates = [...found].map(([item, predicted]) => ({ item, predicted }));
	return candidates[randomIndex(candidates.length, random)];
}

/** A random index below `length`, also for generators that stray outside [0, 1). */
function randomIndex(length: number, random: () => number): number {
	return Math.max(0, Math.min(length - 1, Math.floor(random() * length)));
}

/**
 * Picks a random fresh item whose predicted comprehension is in the target band. With too few
 * in the band it picks among the MIN_CANDIDATES fresh items closest to the target, and only
 * when every item was seen recently does it reuse one.
 */
export function pick<T>(
	items: readonly T[],
	ranksOf: (item: T) => readonly number[],
	theta: number,
	isRecent: (item: T) => boolean,
	random: () => number = Math.random,
	offsetsOf?: (item: T) => readonly number[] | undefined,
): Candidate<T> | undefined {
	if (!items.length) return undefined;

	const predict = (item: T) => comprehension(theta, ranksOf(item), offsetsOf?.(item));
	if (items.length > SAMPLE_FROM) {
		const sampled = sampleInBand(items, predict, isRecent, random);
		if (sampled) return sampled;
	}

	const scored: Candidate<T>[] = [];
	for (const item of items) {
		if (!isRecent(item)) scored.push({ item, predicted: predict(item) });
	}
	const pool = scored.length ? scored : items.map((item) => ({ item, predicted: predict(item) }));

	let candidates = pool.filter(({ predicted }) => predicted >= BAND[0] && predicted <= BAND[1]);
	if (candidates.length < MIN_CANDIDATES) {
		candidates = [...pool]
			.sort((a, b) => Math.abs(a.predicted - TARGET) - Math.abs(b.predicted - TARGET))
			.slice(0, MIN_CANDIDATES);
	}
	return candidates[randomIndex(candidates.length, random)];
}

/**
 * Rarest-word rank range worth downloading for a learner: sentences outside it are almost
 * always far from the target band, too hard above and too easy below.
 */
export function usefulRankRange(theta: number): [number, number] {
	// rounding first keeps exp(ln 1600) = 1599.999… from shifting the edges
	const vocabulary = Math.round(Math.exp(clampTheta(theta)));
	return [Math.max(1, Math.floor(vocabulary / 16)), vocabulary];
}

/** Buckets whose rarest-word range overlaps the useful range, or the nearest one if none do. */
export function bucketsFor<B extends { minRank: number; maxRank: number }>(buckets: readonly B[], theta: number): B[] {
	const [low, high] = usefulRankRange(theta);
	const overlapping = buckets.filter((bucket) => bucket.maxRank >= low && bucket.minRank <= high);
	if (overlapping.length || !buckets.length) return overlapping;
	const distance = (bucket: B) => (bucket.maxRank < low ? low / bucket.maxRank : bucket.minRank / high);
	return [buckets.reduce((best, bucket) => (distance(bucket) < distance(best) ? bucket : best))];
}

/** The preset closest to the estimate on a log scale, or undefined when the list is empty. */
export function nearestPreset(theta: number, presets: readonly number[]): number | undefined {
	let best: number | undefined;
	let bestDistance = Infinity;
	const target = clampTheta(theta);
	for (const preset of presets) {
		if (!(preset > 0)) continue;
		const distance = Math.abs(Math.log(preset) - target);
		if (distance < bestDistance) {
			best = preset;
			bestDistance = distance;
		}
	}
	return best;
}

/** Turns a score from the old 1–7 level system into a learner state. */
export function migrateLevelScore(score: unknown): LearnerState | undefined {
	if (typeof score !== "number" || !Number.isFinite(score)) return undefined;
	const limits = [500, 1000, 2000, 3500, 6000, 10000, 20000];
	const level = Math.min(7, Math.max(1, Math.floor(score)));
	return initialState(limits[level - 1] * 1.5);
}
