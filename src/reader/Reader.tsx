import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { playSentence, stopAudio } from './audio';
import { loadLevel } from './data';
import {
  AGAIN_DELAY,
  HAS_AUDIO,
  UNCERTAIN_STRESS,
  levelOf,
  pickSentence,
  rate,
  remember,
  type Rating,
  type Sentence,
} from './session';
import {
  readRecent,
  readTodayCount,
  score,
  setScore,
  settings,
  writeRecent,
  writeTodayCount,
} from './settings';
import { SettingsDialog } from './Settings';
import { listenForSwipes, type Swipe } from './swipe';
import { removeStress, transliterate } from './text';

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

/** Splits a sentence into lines at sentence ends so long sentences pair with their Latin lines. */
function lines(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+(?=\S)/u);
}

export function Reader() {
  const [sentence, setSentence] = createSignal<Sentence>();
  const [revealed, setRevealed] = createSignal(false);
  const [error, setError] = createSignal('');
  const [today, setToday] = createSignal(readTodayCount());
  let recent = readRecent();
  let shown = 0;
  let againQueue: { sentence: Sentence; due: number }[] = [];
  let settingsDialog: HTMLDialogElement | undefined;
  let card!: HTMLElement;
  const [feedback, setFeedback] = createSignal<{ rating: Rating; id: number }>();
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
  /** Answers of this visit, newest last; undo restores the state from before an answer. */
  interface Answered {
    sentence: Sentence;
    score: number;
    today: number;
    recent: number[];
    againQueue: { sentence: Sentence; due: number }[];
    shown: number;
  }
  const [history, setHistory] = createSignal<Answered[]>([]);
  // bumped by undo so a sentence that is still downloading does not replace the undone one
  let generation = 0;
  let restoring = false;

  async function next() {
    stopAudio();
    setRevealed(false);
    shown++;
    const started = ++generation;

    const due = againQueue.findIndex((entry) => entry.due <= shown);
    if (due >= 0) {
      setSentence(againQueue.splice(due, 1)[0].sentence);
      return;
    }

    try {
      const level = levelOf(score());
      const sentences = await loadLevel(level);
      // the level may have changed while downloading; the newer call shows its own sentence
      if (levelOf(score()) !== level || started !== generation) return;
      setSentence(pickSentence(sentences, new Set(recent)));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function play() {
    const current = sentence();
    if (!current) return;
    playSentence(current[0], current[1], {
      recording: settings().nativeAudio && (current[3] & HAS_AUDIO) !== 0,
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
    if (!current || !revealed()) return;

    setHistory([
      ...history(),
      {
        sentence: current,
        score: score(),
        today: today(),
        recent,
        againQueue: [...againQueue],
        shown,
      },
    ]);
    recent = remember(recent, current[0]);
    writeRecent(recent);
    if (rating === 'again') againQueue.push({ sentence: current, due: shown + AGAIN_DELAY });
    setScore(rate(score(), rating));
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

    restoring = true;
    setScore(last.score);
    restoring = false;
    setToday(last.today);
    writeTodayCount(last.today);
    recent = last.recent;
    writeRecent(recent);
    againQueue = last.againQueue;
    shown = last.shown;
    setSentence(last.sentence);
    setRevealed(true);
    setError('');
  }

  function showFeedback(rating: Rating) {
    clearTimeout(feedbackTimer);
    // a new id restarts the fade even when the same answer is given twice in a row
    setFeedback({ rating, id: (feedback()?.id ?? 0) + 1 });
    feedbackTimer = setTimeout(() => setFeedback(undefined), FEEDBACK_MS);
  }

  // a level picked in the settings replaces the sentence that belongs to the old level
  createEffect(
    on(
      () => levelOf(score()),
      () => {
        if (restoring) return;
        againQueue = [];
        if (!revealed()) void next();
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
    if (swipe === 'up') reveal();
    else if (revealed()) answer(swipe === 'left' ? 'good' : 'again');
  }

  onMount(() => {
    void next();
    window.addEventListener('keydown', onKey);
    const stopSwipes = listenForSwipes(
      onSwipe,
      (target) => target instanceof Element && !!target.closest('dialog, input'),
      () => card.scrollTop,
    );
    // only a card taller than its box may be scrolled by touch; otherwise swipes own the page
    const observer = new ResizeObserver(() => {
      card.classList.toggle('reader-card-scrolls', card.scrollHeight > card.clientHeight + 1);
    });
    observer.observe(card);
    const content = new MutationObserver(() => {
      card.classList.toggle('reader-card-scrolls', card.scrollHeight > card.clientHeight + 1);
      card.scrollTop = 0;
    });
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
          <button
            class="btn btn-square btn-ghost justify-center disabled:bg-transparent"
            aria-label="Undo last answer"
            aria-keyshortcuts="U Control+Z"
            title="Undo (U)"
            disabled={!history().length}
            onClick={undo}
          >
            <span class="iconify lucide--undo-2 size-6" aria-hidden="true" />
          </button>
          <button
            class="btn btn-square btn-ghost justify-center"
            aria-label="Settings"
            onClick={() => settingsDialog?.showModal()}
          >
            <span class="iconify lucide--settings size-6" aria-hidden="true" />
          </button>
        </div>
      </header>
      <div class="relative mb-3 mt-1 flex h-6 shrink-0 items-center gap-3 text-sm text-base-content/70">
        <span>Level {levelOf(score())}</span>
        <span aria-label={`${today()} sentences today`}>{today()} today</span>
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

      <section
        ref={card}
        class="reader-card min-h-0 flex-1 overflow-y-auto rounded-box border border-base-content/10 bg-base-200/40 px-5 py-6 sm:px-7"
        onClick={reveal}
      >
        <Show when={error()}>
          <p class="text-error" role="alert">
            {error()}{' '}
            <button class="btn btn-sm btn-outline" onClick={() => void next()}>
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
                <For each={lines(current()[1])}>
                  {(line) => (
                    <div class="reader-pair">
                      <div>{line}</div>
                      <Show when={settings().transliteration}>
                        <div class="reader-latin">{transliterate(line)}</div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
              <p class="reader-translation">{current()[2]}</p>
              <button
                class="btn btn-ghost btn-sm mt-1 px-2 text-base-content/70"
                onClick={(event) => {
                  event.stopPropagation();
                  play();
                }}
              >
                <span class="iconify lucide--volume-2 size-5" aria-hidden="true" />
                {current()[3] & HAS_AUDIO && settings().nativeAudio ? 'Recording' : 'Play'}
              </button>
              <Show when={current()[3] & UNCERTAIN_STRESS}>
                <p class="mt-2 text-sm text-warning">Some stress marks may be wrong.</p>
              </Show>
            </Show>
          )}
        </Show>
      </section>

      <div class="shrink-0 pt-4">
        <Show
          when={revealed()}
          fallback={
            <button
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
                <button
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

      <SettingsDialog ref={(dialog) => (settingsDialog = dialog)} />
    </main>
  );
}
