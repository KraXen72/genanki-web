import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import mdx from "@mdx-js/rollup";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";
import { VitePWA } from "vite-plugin-pwa";
import remarkGfm from "remark-gfm";
import runtimeLock from "./runtime.lock.json";

function buildCommit(): string {
	if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);

	try {
		const commit = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
			encoding: "utf8",
		}).trim();
		const changes = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" });
		return changes.trim() ? `${commit}-dirty` : commit;
	} catch {
		return "unknown";
	}
}

function genankiVersion(): string {
	const genanki = runtimeLock.wheels.find((wheel) => wheel.name === "genanki");
	if (!genanki) throw new Error("runtime.lock.json pins no genanki wheel.");
	return genanki.version;
}

function buildTimestamp(): string {
	const format = new Intl.DateTimeFormat("en-GB", {
		day: "2-digit",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
		timeZone: "UTC",
	});
	return `${format.format(new Date())} UTC`;
}

/** Approximate offline download: runtime, sentence data and dictionaries, plus about 1 MB of pages and scripts. */
function offlineMegabytes(): number {
	let bytes = 1024 * 1024;
	for (const root of ["public", "src/reader/data", "src/validators"]) {
		for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
			if (!entry.isFile() || (root !== "public" && !entry.name.endsWith(".zst"))) continue;
			bytes += statSync(join(entry.parentPath, entry.name)).size;
		}
	}
	return Math.round(bytes / 1024 ** 2);
}

/** Evaluated by Vite once per build; the browser receives only these literal strings. */
export const buildInfo = {
	commit: buildCommit(),
	genanki: genankiVersion(),
	timestamp: buildTimestamp(),
	offlineMegabytes: offlineMegabytes(),
};

export default defineConfig({
	plugins: [
		mdx({
			include: "**/src/docs/*.mdx",
			jsxImportSource: "solid-js/h",
			remarkPlugins: [remarkGfm],
		}),
		solidPlugin(),
		tailwindcss(),
		VitePWA({
			// manifests are static files in public/, one per installable page (app and reader)
			manifest: false,
			injectRegister: false,
			workbox: {
				// the whole site, including the Pyodide runtime and every reader shard, is about 25 MB
				globPatterns: ["**/*.{html,js,mjs,css,wasm,zip,whl,json,zst,svg,png,webmanifest,md}"],
				maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
				// pages are separate HTML files; unknown URLs should fail instead of opening the generator
				navigateFallback: null,
				clientsClaim: true,
				cleanupOutdatedCaches: true,
			},
		}),
	],
	define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
	base: process.env.VITE_BASE || "/",
	server: { port: 3000 },
	build: {
		target: "esnext",
		rollupOptions: { input: { app: "index.html", docs: "docs.html", reader: "reader.html" } },
	},
});
