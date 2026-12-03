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

const ratings: { rating: Rating; label: string; key: string; class: string; swipe?: string }[] = [
  { rating: 'again', label: 'Again', key: '1', class: 'btn-error', swipe: 'lucide--arrow-right' },
  { rating: 'hard', label: 'Hard', key: '2', class: 'btn-warning' },
  { rating: 'good', label: 'Good', key: '3', class: 'btn-success', swipe: 'lucide--arrow-left' },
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

  async function next() {
    stopAudio();
    setRevealed(false);
    shown++;

    const due = againQueue.findIndex((entry) => entry.due <= shown);
    if (due >= 0) {
      setSentence(againQueue.splice(due, 1)[0].sentence);
      return;
    }

    try {
      const level = levelOf(score());
      const sentences = await loadLevel(level);
      // the level may have changed while downloading; the newer call shows its own sentence
      if (levelOf(score()) !== level) return;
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

    recent = remember(recent, current[0]);
    writeRecent(recent);
    if (rating === 'again') againQueue.push({ sentence: current, due: shown + AGAIN_DELAY });
    setScore(rate(score(), rating));
    setToday(today() + 1);
    writeTodayCount(today());
    void next();
  }

  // a level picked in the settings replaces the sentence that belongs to the old level
  createEffect(
    on(
      () => levelOf(score()),
      () => {
        againQueue = [];
        if (!revealed()) void next();
      },
      { defer: true },
    ),
  );

  function onKey(event: KeyboardEvent) {
    if (settingsDialog?.open || event.ctrlKey || event.metaKey || event.altKey) return;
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
    const stopSwipes = listenForSwipes(onSwipe, (target) => {
      return target instanceof Element && !!target.closest('dialog, input');
    });
    onCleanup(stopSwipes);
  });
  onCleanup(() => {
    window.removeEventListener('keydown', onKey);
    stopAudio();
  });

  return (
    <main class="reader-page mx-auto flex h-dvh max-w-2xl flex-col overflow-hidden px-4 pb-4 pt-5 sm:px-6 sm:pt-10">
      <header class="mb-5 flex shrink-0 items-center justify-between gap-3 text-sm text-base-content/70">
        <a class="hover:text-primary" href={import.meta.env.BASE_URL}>
          <span class="text-primary">genanki</span> reader
        </a>
        <div class="flex items-center gap-3">
          <span>Level {levelOf(score())}</span>
          <span aria-label={`${today()} sentences today`}>{today()} today</span>
          <button
            class="btn btn-square btn-ghost btn-sm"
            aria-label="Settings"
            onClick={() => settingsDialog?.showModal()}
          >
            <span class="iconify lucide--settings size-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <section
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
              <span class="touch-only iconify lucide--arrow-up size-5" aria-hidden="true" />
              Show answer
            </button>
          }
        >
          <div class="grid grid-cols-4 gap-2">
            <For each={ratings}>
              {(entry) => (
                <button
                  class={`btn btn-lg btn-soft flex-col justify-center gap-0 px-1 ${entry.class}`}
                  aria-keyshortcuts={entry.key}
                  onClick={() => answer(entry.rating)}
                >
                  {entry.label}
                  <Show when={entry.swipe}>
                    <span class="touch-only text-xs font-normal opacity-75" aria-hidden="true">
                      swipe <span class={`iconify ${entry.swipe} size-3 align-middle`} />
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
        <p class="touch-only mt-3 text-center text-xs text-base-content/60">
          Swipe up to show · swipe left for Good · swipe right for Again
        </p>
        <p class="mouse-only mt-3 text-center text-xs text-base-content/50">
          Space shows the answer · 1–4 answer · P plays audio
        </p>
      </div>

      <SettingsDialog ref={(dialog) => (settingsDialog = dialog)} />
    </main>
  );
}
