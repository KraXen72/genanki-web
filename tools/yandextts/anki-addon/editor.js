/** Adds a record button to the label row of each recordable field in Anki's note editor. */
globalThis.yandexTts ??= (() => {
	const MICROPHONE =
		"M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V22h2v-3.1a7 7 0 0 0 6-6.9h-2Z";
	const COLORS = { recorded: "var(--fg-subtle)", missing: "#d14d41", busy: "#3aa99f" };
	const TITLES = {
		recorded: "Re-record with Yandex\nShift+click: choose what to read",
		missing: "No audio yet. Record with Yandex\nShift+click: choose what to read",
		busy: "Recording…",
	};

	function createButton(index) {
		const button = document.createElement("button");
		button.type = "button";
		button.tabIndex = -1;
		button.className = "yandex-tts";
		Object.assign(button.style, {
			border: "0",
			background: "none",
			padding: "0 6px",
			cursor: "pointer",
			lineHeight: "0",
		});

		const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		icon.setAttribute("viewBox", "0 0 24 24");
		icon.setAttribute("width", "18");
		icon.setAttribute("height", "18");
		const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
		shape.setAttribute("d", MICROPHONE);
		shape.setAttribute("fill", "currentColor");
		icon.append(shape);
		button.append(icon);

		// keep the text cursor where it is
		button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", (event) => {
			event.stopPropagation();
			if (button.dataset.state !== "busy") bridgeCommand(`yandextts:${index}:${event.shiftKey ? "ask" : "record"}`);
		});
		return button;
	}

	/** Shows one button per entry of `states`, an object from field index to "recorded", "missing" or "busy". */
	function show(states, attemptsLeft = 40) {
		const containers = [...document.querySelectorAll(".field-container")];
		const missing = Object.keys(states).some((index) => !containers.some((field) => field.dataset.index === index));
		// the editor creates its fields shortly after a note is loaded
		if (missing && attemptsLeft > 0) {
			clearTimeout(show.timer);
			show.timer = setTimeout(() => show(states, attemptsLeft - 1), 50);
			return;
		}

		for (const container of containers) {
			const state = states[container.dataset.index];
			let button = container.querySelector(".yandex-tts");
			if (!state) {
				button?.remove();
				continue;
			}
			if (!button) {
				button = createButton(container.dataset.index);
				const label = container.querySelector(".label-container") ?? container;
				label.insertBefore(button, label.querySelector(".field-state"));
			}
			button.dataset.state = state;
			button.title = TITLES[state];
			button.style.color = COLORS[state];
		}
	}

	return { show };
})();
