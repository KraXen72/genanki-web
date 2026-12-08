import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { playSentence, stopAudio } from './audio';
import { MANIFEST, loadShard, loadWords, pruneCache } from './data';
import type {
  LearnerState,
  WordStat,
} from './model';
import {
  OUTCOME,
  pick,
  update,
  updateWords,
  vocabularyOf,
} from './model';
import { SentencePool } from './pool';
import type { SentenceRecord } from './progress';
import { Progress, } from './progress';
import type {
  Rating,
  Sentence,
} from './session';
import {
  AGAIN_DELAY,
  HAS_AUDIO,
  MACHINE_TRANSLATED,
  UNCERTAIN_STRESS,
  sentenceWords,
  sourceOf,
  tatoebaId,
} from './session';
import {
  estimateVersion,
  learner,
  readTodayCount,
  setLearner,
  settings,
  writeTodayCount,
} from './settings';
import { SettingsDialog } from './Settings';
import type { Swipe } from './swipe';
import { listenForSwipes, } from './swipe';
import { removeStress, transliterate } from './text';
import { linesWithTokens, menuPosition, segments } from './tokens';

/** Marking key for a name (a word without a word-table entry) at a token position. */
const nameKey = (token: number) => -1 - token;

/** Smallest front text size, as a fraction of the chosen size, and the step towards it. */
const MIN_FIT = 0.7;
const FIT_STEP = 0.05;

/** AnkiDroid-style feedback after answering: dot count and colour per answer. */
const FEEDBACK: Record<Rating, { dots: number; class: string }> = {
  again: { dots: 1, class: 'bg-error' },
  hard: { dots: 2, class: 'bg-warning' },
  good: { dots: 3, class: 'bg-success' },
  easy: { dots: 4, class: 'bg-info' },
};
const FEEDBACK_MS = 2000;

const ratings: { rating: Rating; label: string; key: string; class: string }[] = [
  { rating: 'again', label: 'Again', key: '1', class: 'btn-error' },
  { rating: 'hard', label: 'Hard', key: '2', class: 'btn-warning' },
  { rating: 'good', label: 'Good', key: '3', class: 'btn-success' },
  { rating: 'easy', label: 'Easy', key: '4', class: 'btn-info' },
];

export function Reader() {
  const [sentence, setSentence] = createSignal<Sentence>();
  const [revealed, setRevealed] = createSignal(false);
  const [error, setError] = createSignal('');
  const [today, setToday] = createSignal(readTodayCount());
  const progress = new Progress();
  let pool: SentencePool | undefined;
  /** Word indices (into words.json) the reader marked as unknown in the shown sentence. */
  const [marked, setMarked] = createSignal<ReadonlySet<number>>(new Set());
  const [menu, setMenu] = createSignal<{ word: number; left: number; top: number }>();
  let shown = 0;
  let againQueue: { sentence: Sentence; due: number }[] = [];
  let settingsDialog: HTMLDialogElement | undefined;
  let card!: HTMLElement;
  const [feedback, setFeedback] = createSignal<{ rating: Rating; id: number }>();
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
  /** Answers of this visit, newest last; undo restores the state from before an answer. */
  interface Answered {
    sentence: Sentence;
    learner: LearnerState;
    today: number;
    record: SentenceRecord;
    words: [string, WordStat][];
    marked: ReadonlySet<number>;
    againQueue: { sentence: Sentence; due: number }[];
    shown: number;
  }
  const [history, setHistory] = createSignal<Answered[]>([]);
  // bumped by every new pick and by undo, so an older download never replaces a newer sentence
  let generation = 0;

  async function getPool(): Promise<SentencePool> {
    if (!pool) {
      const words = await loadWords();
      pool ??= new SentencePool(MANIFEST.buckets, words, loadShard);
      // old data versions are deleted once the current ones are in use
      void pruneCache();
    }
    return pool;
  }

  /** The reader's offsets for a sentence's distinct words, in sentenceWords order. */
  function offsetsOf(sentence: Sentence): number[] {
    return pool ? pool.lemmas(sentence).map((lemma) => progress.word(lemma).offset) : [];
  }

  function wanted(sentence: Sentence): boolean {
    return settings().sources[sourceOf(sentence)];
  }

  async function next() {
    stopAudio();
    setRevealed(false);
    setMarked(new Set<number>());
    setMenu(undefined);
    shown++;
    const started = ++generation;

    const due = againQueue.findIndex((entry) => entry.due <= shown);
    if (due >= 0) {
      setSentence(againQueue.splice(due, 1)[0].sentence);
      return;
    }

    try {
      const sentences = await getPool();
      const theta = learner().theta;
      const day = Math.floor(Date.now() / 86_400_000);
      const usable = (item: Sentence) => wanted(item) && progress.available(item[0]);
      await sentences.ensure(theta, usable, offsetsOf);
      if (started !== generation) return;
      const picked = pick(
        sentences.candidates(theta).filter(wanted),
        (item) => sentences.ranks(item),
        learner().theta,
        (item) => !progress.available(item[0], day),
        Math.random,
        offsetsOf,
      );
      setSentence(picked?.item);
      setError(
        picked
          ? ''
          : settings().sources.t || settings().sources.s || settings().sources.w
            ? 'No sentences are available.'
            : 'Turn on at least one sentence source in the settings.',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function play() {
    const current = sentence();
    if (!current) return;
    const recording = tatoebaId(current);
    playSentence(recording ?? 0, current[1], {
      recording:
        settings().nativeAudio && recording !== undefined && (current[3] & HAS_AUDIO) !== 0,
      rate: settings().speechRate,
    });
  }

  function reveal() {
    if (revealed() || !sentence()) return;
    setRevealed(true);
    if (settings().autoplay) play();
  }

  function answer(rating: Rating) {
    const current = sentence();
    if (!current || !revealed() || !pool) return;

    const words = sentenceWords(current);
    const lemmas = pool.lemmas(current);
    const ranks = pool.ranks(current);
    const stats = lemmas.map((lemma) => progress.word(lemma));
    const marks = words.map((index) => marked().has(index));
    const namesMarked = [...marked()].some((key) => key < 0);
    const before = learner();

    setHistory([
      ...history(),
      {
        sentence: current,
        learner: before,
        today: today(),
        record: progress.recordOf(current[0]),
        words: lemmas.map((lemma, i) => [lemma, stats[i]]),
        marked: marked(),
        againQueue: [...againQueue],
        shown,
      },
    ]);
    const nextStats = updateWords(before.theta, ranks, stats, rating, marks, namesMarked);
    // a miss blamed only on a name says nothing about the reader's vocabulary
    const blamedOnNames = namesMarked && !marks.some(Boolean) && OUTCOME[rating] < 1;
    if (!blamedOnNames) {
      setLearner(
        update(
          before,
          ranks,
          rating,
          stats.map((stat) => stat.offset),
        ),
      );
    }
    progress.setWords(lemmas.map((lemma, i) => [lemma, nextStats[i]]));
    progress.record(current[0], rating);
    if (rating === 'again') againQueue.push({ sentence: current, due: shown + AGAIN_DELAY });
    setToday(today() + 1);
    writeTodayCount(today());
    showFeedback(rating);
    void next();
  }

  /** Puts the last answered sentence back, revealed, as if it had not been answered. */
  function undo() {
    const last = history().at(-1);
    if (!last) return;

    setHistory(history().slice(0, -1));
    generation++;
    stopAudio();
    clearTimeout(feedbackTimer);
    setFeedback(undefined);

    setLearner(last.learner);
    setToday(last.today);
    writeTodayCount(last.today);
    progress.restore(last.sentence[0], last.record);
    progress.setWords(last.words);
    againQueue = last.againQueue;
    shown = last.shown;
    setSentence(last.sentence);
    setRevealed(true);
    setMarked(last.marked);
    setMenu(undefined);
    setError('');
  }

  /** Opens the one-button word menu under the tapped word. */
  function openMenu(word: number, element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    const position = menuPosition(
      rect,
      { width: 148, height: 50 },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setMenu({ word, ...position });
  }

  function toggleMark(word: number) {
    const next = new Set(marked());
    if (next.has(word)) next.delete(word);
    else next.add(word);
    setMarked(next);
    setMenu(undefined);
  }

  function showFeedback(rating: Rating) {
    clearTimeout(feedbackTimer);
    // a new id restarts the fade even when the same answer is given twice in a row
    setFeedback({ rating, id: (feedback()?.id ?? 0) + 1 });
    feedbackTimer = setTimeout(() => setFeedback(undefined), FEEDBACK_MS);
  }

  // an estimate set by hand in the settings replaces the sentence picked for the old one
  createEffect(
    on(
      estimateVersion,
      () => {
        againQueue = [];
        setHistory([]);
        if (!revealed()) void next();
      },
      { defer: true },
    ),
  );

  // turning a source on or off replaces a sentence that has not been revealed yet
  createEffect(
    on(
      () => JSON.stringify(settings().sources),
      () => {
        againQueue = againQueue.filter((entry) => wanted(entry.sentence));
        const current = sentence();
        if (!revealed() || (current && !wanted(current))) void next();
      },
      { defer: true },
    ),
  );

  function onKey(event: KeyboardEvent) {
    if (settingsDialog?.open) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.toLowerCase() === 'u') {
      undo();
      return;
    }
    if (!revealed() && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
      reveal();
    } else if (revealed()) {
      const choice = ratings.find((entry) => entry.key === event.key);
      if (choice) answer(choice.rating);
      else if (event.key.toLowerCase() === 'p') play();
    }
  }

  function onSwipe(swipe: Swipe) {
    if (settingsDialog?.open) return;
    setMenu(undefined);
    if (swipe === 'up') reveal();
    else if (revealed()) answer(swipe === 'left' ? 'good' : 'again');
  }

  // a tap outside the word menu closes it without blocking the tap itself
  function onPointerDown(event: PointerEvent) {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('.reader-word-menu, .reader-word')) {
      setMenu(undefined);
    }
  }

  /** The front shrinks its text in steps (down to MIN_FIT) until it fits and never scrolls; the
   *  back keeps that size and scrolls vertically when it is taller than the card. */
  function layoutCard(changed: boolean) {
    const overflows = () => card.scrollHeight > card.clientHeight + 1;
    if (!revealed()) {
      let fit = 1;
      card.style.setProperty('--reader-fit', '1');
      while (overflows() && fit > MIN_FIT + 0.001) {
        fit = Math.max(MIN_FIT, fit - FIT_STEP);
        card.style.setProperty('--reader-fit', fit.toFixed(2));
      }
    }
    card.classList.toggle('reader-card-scrolls', overflows());
    if (changed) card.scrollTop = 0;
  }

  // a new text size changes what fits
  createEffect(
    on(
      () => [settings().textSize, settings().latinSize, settings().transliteration],
      () => card && queueMicrotask(() => layoutCard(false)),
      { defer: true },
    ),
  );

  onMount(() => {
    void next();
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown, true);
    const stopSwipes = listenForSwipes(
      onSwipe,
      (target) => target instanceof Element && !!target.closest('dialog, input, .reader-word-menu'),
      () => card.scrollTop,
    );
    // only a card taller than its box may be scrolled by touch; otherwise swipes own the page
    const observer = new ResizeObserver(() => layoutCard(false));
    observer.observe(card);
    const content = new MutationObserver(() => layoutCard(true));
    content.observe(card, { childList: true, subtree: true, characterData: true });
    onCleanup(() => {
      stopSwipes();
      observer.disconnect();
      content.disconnect();
    });
  });
  onCleanup(() => {
    clearTimeout(feedbackTimer);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pointerdown', onPointerDown, true);
    stopAudio();
  });

  return (
    <main
      class="reader-page mx-auto flex h-dvh max-w-2xl flex-col overflow-hidden px-4 pb-4 pt-5 sm:px-6 sm:pt-10"
      style={{
        '--reader-text-size': `${settings().textSize}px`,
        '--reader-latin-size': `${settings().latinSize}px`,
      }}
    >
      <header class="flex shrink-0 items-start justify-between gap-4">
        <h1 class="text-4xl font-medium tracking-[-0.055em] sm:text-5xl">
          <a href={import.meta.env.BASE_URL}>
            <span class="text-primary">genanki</span>{' '}
            <span class="text-base-content dark:text-[#fffcf0]">read</span>
          </a>
        </h1>
        <div class="flex shrink-0 items-center">
          <button type="button"
            class="btn btn-square btn-ghost justify-center disabled:bg-transparent"
            aria-label="Undo last answer"
            aria-keyshortcuts="U Control+Z"
            title="Undo (U)"
            disabled={!history().length}
            onClick={undo}
          >
            <span class="iconify lucide--undo-2 size-6" aria-hidden="true" />
          </button>
          <button type="button"
            class="btn btn-square btn-ghost justify-center"
            aria-label="Settings"
            onClick={() => settingsDialog?.showModal()}
          >
            <span class="iconify lucide--settings size-6" aria-hidden="true" />
          </button>
        </div>
      </header>
      <div class="relative mb-3 mt-1 flex h-6 shrink-0 items-center gap-3 text-sm text-base-content/70">
        <span title="Estimated vocabulary size">
          ≈ {vocabularyOf(learner().theta).toLocaleString('en')} words
        </span>
        <span title={`${today()} sentences today`}>{today()} today</span>
        <Show when={feedback()} keyed>
          {(shown) => (
            <div
              class="reader-feedback pointer-events-none absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 gap-1"
              role="status"
              aria-label={`Answered ${shown.rating}`}
              data-rating={shown.rating}
            >
              <For each={Array.from({ length: FEEDBACK[shown.rating].dots })}>
                {() => <span class={`size-1 rounded-full ${FEEDBACK[shown.rating].class}`} />}
              </For>
            </div>
          )}
        </Show>
      </div>

      <div class="relative flex min-h-0 flex-1 flex-col">
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users reveal the card with the window shortcuts */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the click reveals the card for touch and mouse users */}
        <section
          ref={card}
          data-sentence={sentence()?.[0]}
          class="reader-card min-h-0 flex-1 overflow-y-auto rounded-box border border-base-content/10 bg-base-200/40 px-5 py-6 sm:px-7"
          onClick={reveal}
        >
          <Show when={error()}>
            <p class="text-error" role="alert">
              {error()}{' '}
              <button type="button" class="btn btn-sm btn-outline" onClick={() => void next()}>
                Retry
              </button>
            </p>
          </Show>
          <Show when={sentence()} fallback={<Show when={!error()}>Loading…</Show>}>
            {(current) => (
              <Show
                when={revealed()}
                fallback={<p class="reader-sentence">{removeStress(current()[1])}</p>}
              >
                <div class="reader-sentence">
                  <For each={linesWithTokens(current()[1])}>
                    {(entry) => (
                      <div class="reader-pair">
                        <div>
                          <For each={segments(entry.line, entry.first)}>
                            {(segment) => {
                              // names have no word entry; they get a negative key so they can
                              // still be marked as the reason a sentence was hard
                              const entry = current()[4][segment.token] ?? -1;
                              const word =
                                entry >= 0
                                  ? entry
                                  : segment.token >= 0 && /\p{L}/u.test(segment.text)
                                    ? nameKey(segment.token)
                                    : undefined;
                              return word === undefined ? (
                                segment.text
                              ) : (
                                // biome-ignore lint/a11y/useKeyWithClickEvents: marking a word is a touch and mouse feature; it has no keyboard path yet
                                // biome-ignore lint/a11y/noStaticElementInteractions: words stay inline text so selection keeps working
                                <span
                                  class="reader-word"
                                  classList={{ 'reader-word-marked': marked().has(word) }}
                                  data-word={word}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openMenu(word, event.currentTarget);
                                  }}
                                >
                                  {segment.text}
                                </span>
                              );
                            }}
                          </For>
                        </div>
                        <Show when={settings().transliteration}>
                          <div class="reader-latin">{transliterate(entry.line)}</div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
                <p class="reader-translation">{current()[2]}</p>
                <button type="button"
                  class="btn btn-ghost btn-sm mt-1 px-2 text-base-content/70"
                  onClick={(event) => {
                    event.stopPropagation();
                    play();
                  }}
                >
                  <span class="iconify lucide--volume-2 size-5" aria-hidden="true" />
                  {current()[3] & HAS_AUDIO && tatoebaId(current()) && settings().nativeAudio
                    ? 'Recording'
                    : 'Play'}
                </button>
                <Show when={current()[3] & UNCERTAIN_STRESS}>
                  <p class="mt-2 text-sm text-warning">Some stress marks may be wrong.</p>
                </Show>
              </Show>
            )}
          </Show>
        </section>
        {/* machine-translated cards get a faint watermark that stays put while the card scrolls */}
        <Show when={revealed() && (sentence()?.[3] ?? 0) & MACHINE_TRANSLATED}>
          <span
            class="reader-machine pointer-events-none absolute bottom-1.5 right-2.5 text-xs opacity-30"
            title="Translated automatically by OPUS-MT"
          >
            MTL
          </span>
        </Show>
      </div>

      <div class="shrink-0 pt-4">
        <Show
          when={revealed()}
          fallback={
            <button type="button"
              class="btn btn-primary btn-lg w-full justify-center"
              disabled={!sentence()}
              onClick={reveal}
            >
              Show answer
            </button>
          }
        >
          <div class="grid grid-cols-4 gap-2">
            <For each={ratings}>
              {(entry) => (
                <button type="button"
                  class={`btn btn-lg btn-soft justify-center px-1 ${entry.class}`}
                  aria-keyshortcuts={entry.key}
                  onClick={() => answer(entry.rating)}
                >
                  {entry.label}
                </button>
              )}
            </For>
          </div>
        </Show>
        <p class="touch-only mt-3 text-center text-xs text-base-content/60">
          Swipe up to show · left for Good · right for Again
        </p>
        <p class="mouse-only mt-3 text-center text-xs text-base-content/50">
          Space shows the answer · 1–4 answer · P plays audio · U undoes
        </p>
      </div>

      <Show when={menu()} keyed>
        {(open) => (
          <div
            class="reader-word-menu"
            style={{ left: `${open.left}px`, top: `${open.top}px` }}
            role="menu"
          >
            <button type="button"
              class="btn btn-ghost h-10 min-h-10 justify-start px-3 text-base"
              role="menuitem"
              onClick={() => toggleMark(open.word)}
            >
              {marked().has(open.word) ? 'Clear' : "Didn't know"}
            </button>
          </div>
        )}
      </Show>

      <SettingsDialog ref={(dialog) => (settingsDialog = dialog)} />
    </main>
  );
}
