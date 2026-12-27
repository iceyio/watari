/** A place that takes dropped files itself. The page opens those that land anywhere else. */
export class DropZone {
	over = $state(false);
	/** The parts inside send these events too, so entering and leaving is counted. */
	#depth = 0;
	readonly handlers;

	constructor(take: (files: File[]) => void) {
		this.handlers = {
			ondragenter: (event: DragEvent) => {
				event.preventDefault();
				this.#depth++;
				this.over = true;
			},
			ondragover: (event: DragEvent) => event.preventDefault(),
			ondragleave: () => {
				if (--this.#depth <= 0) this.reset();
			},
			ondrop: (event: DragEvent) => {
				event.preventDefault();
				event.stopPropagation();
				this.reset();
				take([...(event.dataTransfer?.files ?? [])]);
			}
		};
	}

	reset() {
		this.#depth = 0;
		this.over = false;
	}
}
