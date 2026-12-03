import { decompress } from 'fzstd';
import manifestJson from './data/manifest.json';
import type { Sentence, Word } from './session';

export interface Shard {
  file: string;
  sentences: number;
}

export interface Bucket {
  bucket: number;
  minRank: number;
  maxRank: number;
  sentences: number;
  shards: Shard[];
}

export interface Manifest {
  words: number;
  buckets: Bucket[];
  sources: Record<string, number>;
}

export const MANIFEST: Manifest = manifestJson;

/** Every data file with its content-hashed URL; unchanged files keep their URL across deploys. */
const fileUrls = import.meta.glob<string>('./data/*.json.zst', {
  query: '?url',
  import: 'default',
  eager: true,
});

const CACHE_NAME = 'genanki-web:reader-data:v1';

function urlOf(file: string): URL {
  const path = fileUrls[`./data/${file}`];
  if (!path) throw new Error(`Missing sentence data: ${file}`);
  return new URL(path, location.href);
}

/**
 * Downloads a file once per content hash and keeps it in Cache Storage. GitHub Pages lets
 * browsers reuse files for only ten minutes, so without this a phone would download the data
 * again on most visits; with it, data is fetched again only after it really changed.
 */
async function fetchCached(url: URL): Promise<ArrayBuffer> {
  let cache: Cache | undefined;
  if (import.meta.env.PROD) {
    try {
      cache = await globalThis.caches?.open(CACHE_NAME);
      const cached = await cache?.match(url.href);
      if (cached) return await cached.arrayBuffer();
    } catch {
      // storage restrictions must still allow a normal download
    }
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load sentences: ${response.status}`);
  if (cache) {
    try {
      await cache.put(url.href, response.clone());
    } catch {
      // a full cache only means the file is downloaded again next time
    }
  }
  return response.arrayBuffer();
}

async function loadJson<T>(file: string): Promise<T> {
  const bytes = new Uint8Array(await fetchCached(urlOf(file)));
  return JSON.parse(new TextDecoder().decode(decompress(bytes))) as T;
}

const pending = new Map<string, Promise<unknown>>();

function once<T>(file: string): Promise<T> {
  let promise = pending.get(file) as Promise<T> | undefined;
  if (!promise) {
    promise = loadJson<T>(file).catch((error: unknown) => {
      // the next attempt tries again instead of keeping the failure
      pending.delete(file);
      throw error;
    });
    pending.set(file, promise);
  }
  return promise;
}

export function loadWords(): Promise<Word[]> {
  return once<Word[]>('words.json.zst');
}

export function loadShard(file: string): Promise<Sentence[]> {
  return once<Sentence[]>(file);
}

/** Removes cached files that the current deploy no longer uses, such as older data versions. */
export async function pruneCache(): Promise<void> {
  if (!import.meta.env.PROD) return;
  try {
    const cache = await globalThis.caches?.open(CACHE_NAME);
    if (!cache) return;
    const current = new Set(
      Object.values(fileUrls).map((path) => new URL(path, location.href).href),
    );
    for (const request of await cache.keys()) {
      if (!current.has(request.url)) await cache.delete(request);
    }
  } catch {
    // pruning is housekeeping; failures leave old files until the next visit
  }
}
