import { compileFromFile } from "json-schema-to-typescript";
import { writeFile } from "node:fs/promises";

for (const name of ["manifest", "export"]) {
	// json-schema-to-typescript formats its output with its own Prettier settings
	const source = await compileFromFile(`schemas/${name}.schema.json`, {
		ignoreMinAndMaxItems: true,
		bannerComment: "/* Generated from schemas/. Run pnpm types:generate; do not edit. */",
	});
	await writeFile(`src/core/${name}.generated.ts`, source);
}
