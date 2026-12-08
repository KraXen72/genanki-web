import { execFileSync } from "node:child_process";
import mdx from "@mdx-js/rollup";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";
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

/** Evaluated by Vite once per build; the browser receives only these literal strings. */
export const buildInfo = {
	commit: buildCommit(),
	genanki: genankiVersion(),
	timestamp: buildTimestamp(),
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
	],
	define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
	base: process.env.VITE_BASE || "/",
	server: { port: 3000 },
	build: {
		target: "esnext",
		rollupOptions: { input: { app: "index.html", docs: "docs.html", reader: "reader.html" } },
	},
});
