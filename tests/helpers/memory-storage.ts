/** An in-memory localStorage for tests; `failWrites` makes every write throw like a full storage. */
export class MemoryStorage {
	values = new Map<string, string>();
	failWrites = false;
	getItem(key: string) {
		return this.values.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		if (this.failWrites) throw new Error("QuotaExceededError");
		this.values.set(key, value);
	}
	removeItem(key: string) {
		this.values.delete(key);
	}
}
