/**
 * Writes sorted lists in the front-coded format read by `src/validators/front-coded.ts`.
 *
 * Each line is stored as one base-36 character, the length of the prefix it shares with the
 * previous line, plus the rest of the line. Lines can be `key` or `key\tpayload`.
 */
import { writeFile } from "node:fs/promises";
import { constants, zstdCompressSync } from "node:zlib";

const MAX_SHARED_LENGTH = 35;

/** Sorts and deduplicates the lines and front-codes them; an empty line is an error, because the reader cannot load one. */
export function frontCode(lines) {
	const sorted = [...new Set(lines)].sort();
	if (sorted[0] === "") throw new Error("Front-coded lists cannot hold an empty line.");
	let previous = "";

	const coded = sorted.map((line) => {
		let sharedLength = 0;
		while (
			sharedLength < MAX_SHARED_LENGTH &&
			sharedLength < previous.length &&
			previous[sharedLength] === line[sharedLength]
		) {
			sharedLength++;
		}
		previous = line;

		return sharedLength.toString(36) + line.slice(sharedLength);
	});

	return coded.length ? `${coded.join("\n")}\n` : "";
}

/** Front-codes the lines and writes them compressed with zstd. Returns the compressed size. */
export async function writeFrontCoded(path, lines) {
	const compressed = zstdCompressSync(Buffer.from(frontCode(lines)), {
		params: { [constants.ZSTD_c_compressionLevel]: 19, [constants.ZSTD_c_checksumFlag]: 1 },
	});
	await writeFile(path, compressed);
	return compressed.length;
}
