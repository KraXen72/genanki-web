import { fetchDictionaryAsset } from '../validators/asset-cache';
import bucketList from './data/buckets.json';
import type { Sentence } from './session';

export interface Bucket {
  bucket: number;
  minRank: number;
  maxRank: number;
  sentences: number;
}

/** Sentence files grouped by the rank of their rarest word, in ascending order. */
export const BUCKETS: readonly Bucket[] = bucketList;

const bucketUrls = import.meta.glob<string>('./data/bucket-*.json', {
  query: '?url',
  import: 'default',
  eager: true,
});

const loaded = new Map<number, Promise<Sentence[]>>();

/** Downloads one bucket's sentences once; production builds also keep them in the asset cache. */
export function loadBucket(bucket: number): Promise<Sentence[]> {
  let sentences = loaded.get(bucket);
  if (!sentences) {
    sentences = download(bucket).catch((error: unknown) => {
      // let the next attempt try again instead of keeping the failure
      loaded.delete(bucket);
      throw error;
    });
    loaded.set(bucket, sentences);
  }
  return sentences;
}

async function download(bucket: number): Promise<Sentence[]> {
  const path = bucketUrls[`./data/bucket-${bucket}.json`];
  if (!path) throw new Error(`Sentence group ${bucket} does not exist.`);

  const response = await fetchDictionaryAsset(new URL(path, location.href));
  if (!response.ok) throw new Error(`Could not load sentences: ${response.status}`);
  return (await response.json()) as Sentence[];
}
