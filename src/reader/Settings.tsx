import { For, onMount, type JSX } from 'solid-js';
import { ThemePicker } from '../components/ThemePicker';
import levels from './data/levels.json';
import { DEFAULT_LEVEL, MAX_LEVEL, MIN_LEVEL, levelOf, scoreForLevel } from './session';
import {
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
    <label class="flex cursor-pointer items-start justify-between gap-4 py-2">
      <span>
        <span class="block">{props.label}</span>
        <span class="block text-sm text-base-content/65">{props.hint}</span>
      </span>
      <input
        type="checkbox"
        class="toggle toggle-primary mt-1 shrink-0"
        checked={settings()[props.key] as boolean}
        onChange={(event) => updateSettings({ [props.key]: event.currentTarget.checked })}
      />
    </label>
  );
}

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="border-t border-base-content/10 pt-4">
      <h3 class="mb-2 text-sm font-medium uppercase tracking-wide text-base-content/60">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/** Level choice and reading preferences, all stored in this browser's localStorage. */
export function SettingsDialog(props: { ref: (dialog: HTMLDialogElement) => void }) {
  let dialog!: HTMLDialogElement;

  onMount(() => {
    props.ref(dialog);
    // a new device starts by choosing a level instead of silently using the default
    if (!hadSavedLevel) dialog.showModal();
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
      <div class="modal-box max-h-[90dvh] space-y-4 bg-base-100">
        <div class="flex items-center justify-between gap-4">
          <h2 class="text-xl font-medium">Reader settings</h2>
          <button class="btn btn-square btn-ghost" aria-label="Close settings" onClick={close}>
            <span class="iconify lucide--x size-5" aria-hidden="true" />
          </button>
        </div>

        <Section title="Level">
          <div class="join w-full" role="radiogroup" aria-label="Level">
            <For each={levelNumbers}>
              {(level) => (
                <button
                  class="btn join-item flex-1 px-0"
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
          <p class="mt-2 text-sm text-base-content/70">
            Every word is among the {wordLimits[levelOf(score())]?.maxRank.toLocaleString('en')}{' '}
            most common Russian words. Answers move the level: {progress()}% of the way to the next
            one.
          </p>
          <progress class="progress progress-primary mt-2 w-full" value={progress()} max="100" />
          <button class="btn btn-sm btn-ghost mt-2 px-2" onClick={resetLevel}>
            <span class="iconify lucide--rotate-ccw size-4" aria-hidden="true" />
            Reset to level {DEFAULT_LEVEL}
          </button>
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
          <label class="block py-2">
            <span class="flex justify-between">
              <span>Browser voice speed</span>
              <span class="text-base-content/65">{settings().speechRate.toFixed(2)}×</span>
            </span>
            <input
              type="range"
              class="range range-primary range-sm mt-2 w-full"
              min="0.5"
              max="1.2"
              step="0.05"
              value={settings().speechRate}
              onInput={(event) => updateSettings({ speechRate: Number(event.currentTarget.value) })}
            />
          </label>
        </Section>

        <Section title="Controls">
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[15px]">
            <dt class="text-base-content/65">Swipe up</dt>
            <dd>Show the answer</dd>
            <dt class="text-base-content/65">Swipe left</dt>
            <dd>Good</dd>
            <dt class="text-base-content/65">Swipe right</dt>
            <dd>Again</dd>
            <dt class="text-base-content/65">Keyboard</dt>
            <dd>Space shows · 1–4 answer · P plays audio</dd>
          </dl>
          <p class="mt-2 text-sm text-base-content/65">
            Swipes work anywhere on the page. Hold a moment before dragging to select text.
          </p>
        </Section>

        <Section title="Appearance">
          <div class="flex items-center justify-between gap-4">
            <ThemePicker />
            <button class="btn btn-sm btn-ghost" onClick={resetSettings}>
              Reset reading settings
            </button>
          </div>
        </Section>
      </div>
      <form method="dialog" class="modal-backdrop">
        <button aria-label="Close settings">close</button>
      </form>
    </dialog>
  );
}
