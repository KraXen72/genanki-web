// Loads validate.ts through Vite, which resolves the app's TypeScript and bundled template imports.
// Usage (from the repository root): node tools/anki-fixups/deck-check/run.mjs <notes.json> <findings.json> [comma-separated fields]
import { readFile } from "node:fs/promises";
import { runnerImport } from "vite";

// the validators fetch their dictionaries by URL; under Node those URLs are local files
const networkFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	if (!url.startsWith("file:")) return networkFetch(input, init);
	return new Response(await readFile(new URL(url)));
};

const { module } = await runnerImport(new URL("./validate.ts", import.meta.url).pathname);
await module.main(process.argv[2], process.argv[3], process.argv[4]);
