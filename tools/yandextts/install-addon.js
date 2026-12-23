#!/usr/bin/env node
/** Copies the Anki add-on, with the browser script it needs, into Anki's add-on folder on Windows. */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, "anki-addon");

function findAddonsFolder() {
	if (process.argv[2]) return process.argv[2];
	if (process.env.APPDATA) return path.join(process.env.APPDATA, "Anki2", "addons21");
	// under WSL, ask Windows
	const { stdout } = spawnSync("cmd.exe", ["/c", "echo %APPDATA%"], { encoding: "utf8", cwd: "/mnt/c" });
	const appData = spawnSync("wslpath", ["-u", stdout.trim()], { encoding: "utf8" }).stdout.trim();
	return path.join(appData, "Anki2", "addons21");
}

const target = path.join(findAddonsFolder(), "yandextts");
mkdirSync(target, { recursive: true });
// meta.json holds the user's settings, so only the files below are replaced
for (const file of readdirSync(SOURCE, { withFileTypes: true })) {
	if (file.isFile()) copyFileSync(path.join(SOURCE, file.name), path.join(target, file.name));
}
copyFileSync(path.join(HERE, "browser.js"), path.join(target, "browser.js"));
console.log(`Installed to ${target}\nRestart Anki to load it.`);
