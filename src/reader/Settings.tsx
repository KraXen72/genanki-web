import { For, onCleanup, onMount, type JSX } from 'solid-js';
import { ThemePicker } from '../components/ThemePicker';
import levels from './data/levels.json';
import { attachSheetDrag } from './sheetDrag';
import { DEFAULT_LEVEL, MAX_LEVEL, MIN_LEVEL, levelOf, scoreForLevel } from './session';
import {
  DEFAULT_SETTINGS,
  FONT_SIZE_LIMITS,
  hadSavedLevel,
  resetLevel,
  resetSettings,
  score,
  setScore,
  settings,
  updateSettings,
  type ReaderSettings,
} from './settings';

const levelNumbers = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i);
const wordLimits = levels as Record<string, { maxRank: number; sentences: number }>;

function Toggle(props: { label: string; hint: string; key: keyof ReaderSettings }) {
  return (
    <label class="flex cursor-pointer items-center justify-between gap-4 py-1" title={props.hint}>
      <span>{props.label}</span>
      <input
        type="checkbox"
        class="toggle toggle-primary toggle-sm shrink-0"
        checked={settings()[props.key] as boolean}
        onChange={(event) => updateSettings({ [props.key]: event.currentTarget.checked })}
      />
    </label>
  );
}

function FontSize(props: { label: string; key: keyof typeof FONT_SIZE_LIMITS }) {
  const limits = FONT_SIZE_LIMITS[props.key];
  const set = (value: number) => {
    if (Number.isFinite(value)) {
      updateSettings({
        [props.key]: Math.min(limits.max, Math.max(limits.min, Math.round(value))),
      });
    }
  };
  const step = 'btn btn-square btn-ghost btn-xs size-6 min-h-6 justify-center p-0';

  return (
    <div class="flex shrink-0 items-center">
      <span class="mr-1 shrink-0 text-sm text-base-content/70">{props.label}</span>
      <button
        class={step}
        aria-label={`Smaller ${props.label}`}
        onClick={() => set(settings()[props.key] - 1)}
      >
        <span class="iconify lucide--minus size-4" aria-hidden="true" />
      </button>
      <input
        type="number"
        inputmode="numeric"
        class="reader-number input input-xs h-7 w-9 px-0.5 text-center"
        aria-label={`${props.label} size in pixels`}
        min={limits.min}
        max={limits.max}
        value={settings()[props.key]}
        onChange={(event) => {
          set(Number(event.currentTarget.value));
          event.currentTarget.value = String(settings()[props.key]);
        }}
      />
      <button
        class={step}
        aria-label={`Larger ${props.label}`}
        onClick={() => set(settings()[props.key] + 1)}
      >
        <span class="iconify lucide--plus size-4" aria-hidden="true" />
      </button>
      <button
        class={step}
        aria-label={`Reset ${props.label} size`}
        title={`Reset to ${DEFAULT_SETTINGS[props.key]}`}
        onClick={() => set(DEFAULT_SETTINGS[props.key])}
      >
        <span class="iconify lucide--rotate-ccw size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="border-t border-base-content/10 pt-3">
      <h3 class="mb-1.5 text-xs font-medium uppercase tracking-wide text-base-content/60">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/** Level choice and reading preferences, all stored in this browser's localStorage. */
export function SettingsDialog(props: { ref: (dialog: HTMLDialogElement) => void }) {
  let dialog!: HTMLDialogElement;
  let box!: HTMLDivElement;
  let backdrop!: HTMLFormElement;

  onMount(() => {
    props.ref(dialog);
    // a new device starts by choosing a level instead of silently using the default
    if (!hadSavedLevel) dialog.showModal();

    // On phones the dialog is a bottom sheet: swiping down on it or on the dimmed area drags
    // it and dismisses it past 30% of its height or on a fast flick.
    const bottomSheet = () => matchMedia('(max-width: 639.98px)').matches;
    let dim = '';
    const fade = (progress: number) => {
      if (progress && !dim) dim = getComputedStyle(dialog).backgroundColor;
      dialog.style.backgroundColor = progress
        ? `color-mix(in srgb, ${dim} ${Math.round((1 - progress) * 100)}%, transparent)`
        : '';
      if (!progress) dim = '';
    };
    const options = { onDismiss: close, onProgress: fade, enabled: bottomSheet, sheet: () => box };
    const detach = [attachSheetDrag(box, options), attachSheetDrag(backdrop, options)];

    // the next opening starts from the resting position, after the closing animation
    let reset: ReturnType<typeof setTimeout> | undefined;
    const onClosed = () => {
      clearTimeout(reset);
      reset = setTimeout(() => {
        box.style.transform = '';
        box.style.transition = '';
        dialog.style.backgroundColor = '';
        dim = '';
      }, 300);
    };
    dialog.addEventListener('close', onClosed);
    onCleanup(() => {
      clearTimeout(reset);
      detach.forEach((stop) => stop());
      dialog.removeEventListener('close', onClosed);
    });
  });

  // closing the first-visit dialog keeps the shown level so it does not open again
  const close = () => {
    setScore(score());
    dialog.close();
  };

  const progress = () => Math.round((score() - levelOf(score())) * 100);

  return (
    <dialog
      ref={dialog}
      class="modal modal-bottom sm:modal-middle"
      onClose={() => setScore(score())}
    >
      <div
        ref={box}
        class="modal-box max-h-[95dvh] space-y-3 bg-base-100 px-5 py-4 text-[15px] outline-none"
        tabindex="-1"
        autofocus
      >
        <div
          class="mx-auto -mt-1 h-1 w-10 rounded-full bg-base-content/20 sm:hidden"
          aria-hidden="true"
        />
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-lg font-medium whitespace-nowrap">Settings</h2>
          <div class="flex items-center gap-2">
            <ThemePicker />
            <button class="btn btn-square btn-ghost" aria-label="Close settings" onClick={close}>
              <span class="iconify lucide--x size-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <Section title="Level">
          <div class="join w-full" role="radiogroup" aria-label="Level">
            <For each={levelNumbers}>
              {(level) => (
                <button
                  class="btn join-item min-h-10 flex-1 justify-center px-0 py-1"
                  classList={{ 'btn-primary': levelOf(score()) === level }}
                  role="radio"
                  aria-checked={levelOf(score()) === level}
                  onClick={() => setScore(scoreForLevel(level))}
                >
                  {level}
                </button>
              )}
            </For>
          </div>
          <p class="mt-1.5 text-sm text-base-content/70">
            Top {wordLimits[levelOf(score())]?.maxRank.toLocaleString('en')} words · {progress()}%
            to the next level
          </p>
          <div class="mt-1 flex items-center gap-3">
            <progress class="progress progress-primary flex-1" value={progress()} max="100" />
            <button class="btn btn-ghost btn-xs min-h-8 px-1.5" onClick={resetLevel}>
              <span class="iconify lucide--rotate-ccw size-3.5" aria-hidden="true" />
              Reset to {DEFAULT_LEVEL}
            </button>
          </div>
        </Section>

        <Section title="Reading">
          <Toggle
            label="Play audio on reveal"
            hint="Plays the sentence as soon as you show the answer."
            key="autoplay"
          />
          <Toggle
            label="Native recordings"
            hint="Uses Tatoeba recordings when a sentence has one; otherwise the browser voice."
            key="nativeAudio"
          />
          <Toggle
            label="Transliteration"
            hint="Shows Latin letters under the stressed sentence."
            key="transliteration"
          />
          <label class="flex items-center gap-3 py-1">
            <span class="shrink-0">Voice speed</span>
            <input
              type="range"
              data-sheet-no-drag
              class="range range-primary range-xs flex-1"
              min="0.5"
              max="1.2"
              step="0.05"
              value={settings().speechRate}
              onInput={(event) => updateSettings({ speechRate: Number(event.currentTarget.value) })}
            />
            <span class="w-11 text-right text-base-content/65">
              {settings().speechRate.toFixed(2)}×
            </span>
          </label>
          <div class="flex flex-wrap justify-between gap-x-2 gap-y-1 py-1">
            <FontSize label="Text" key="textSize" />
            <FontSize label="Latin" key="latinSize" />
          </div>
          <button class="btn btn-ghost btn-xs min-h-8 px-1.5" onClick={resetSettings}>
            Reset reading settings
          </button>
        </Section>

        <Section title="Controls">
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
            <dt class="text-base-content/65">Swipe</dt>
            <dd>up shows · left Good · right Again</dd>
            <dt class="text-base-content/65">Keyboard</dt>
            <dd>Space shows · 1–4 answer · P plays · U undo</dd>
          </dl>
          <p class="mt-1 text-xs text-base-content/60">
            Swipes work anywhere. Hold before dragging to select text.
          </p>
        </Section>
      </div>
      <form ref={backdrop} method="dialog" class="modal-backdrop">
        <button aria-label="Close settings">close</button>
      </form>
    </dialog>
  );
}
