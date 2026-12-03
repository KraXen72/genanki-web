import { removeStress } from './text';

let current: HTMLAudioElement | undefined;

export function stopAudio(): void {
  current?.pause();
  current = undefined;
  globalThis.speechSynthesis?.cancel();
}

function speak(text: string, rate: number): void {
  const synthesis = globalThis.speechSynthesis;
  if (!synthesis) return;

  const utterance = new SpeechSynthesisUtterance(removeStress(text));
  utterance.lang = 'ru-RU';
  utterance.rate = rate;
  const voice = synthesis.getVoices().find((candidate) => candidate.lang.startsWith('ru'));
  if (voice) utterance.voice = voice;
  synthesis.speak(utterance);
}

/**
 * Plays the native Tatoeba recording when there is one and falls back to the browser's Russian
 * voice when there is none or it cannot be loaded. Recordings are streamed, never bundled.
 */
export function playSentence(
  id: number,
  text: string,
  options: { recording: boolean; rate: number },
): void {
  stopAudio();
  if (!options.recording) {
    speak(text, options.rate);
    return;
  }

  const audio = new Audio(`https://audio.tatoeba.org/sentences/rus/${id}.mp3`);
  current = audio;
  let fellBack = false;
  const fallBack = () => {
    if (fellBack || current !== audio) return;
    fellBack = true;
    current = undefined;
    speak(text, options.rate);
  };
  audio.addEventListener('error', fallBack, { once: true });
  // autoplay rules or a network failure reject the promise without firing "error"
  audio.play().catch(fallBack);
}
