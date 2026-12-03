import { fetchDictionaryAsset } from '../validators/asset-cache';
import type { Sentence } from './session';

const levelUrls = import.meta.glob<string>('./data/level-*.json', {
  query: '?url',
  import: 'default',
  eager: true,
});

const loaded = new Map<number, Promise<Sentence[]>>();

/** Downloads one level's sentences once; production builds also keep them in the asset cache. */
export function loadLevel(level: number): Promise<Sentence[]> {
  let sentences = loaded.get(level);
  if (!sentences) {
    sentences = download(level).catch((error: unknown) => {
      // let the next attempt try again instead of keeping the failure
      loaded.delete(level);
      throw error;
    });
    loaded.set(level, sentences);
  }
  return sentences;
}

async function download(level: number): Promise<Sentence[]> {
  const path = levelUrls[`./data/level-${level}.json`];
  if (!path) throw new Error(`Level ${level} has no sentences.`);

  const response = await fetchDictionaryAsset(new URL(path, location.href));
  if (!response.ok) throw new Error(`Could not load level ${level}: ${response.status}`);
  return (await response.json()) as Sentence[];
}
