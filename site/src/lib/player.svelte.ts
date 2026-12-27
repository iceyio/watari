/** Plays one sound at a time with the Web Audio API, which needs no `blob:` addresses. */
export class Player<Key> {
	/** Which sound plays. */
	playing = $state.raw<Key | null>(null);
	#context: AudioContext | undefined;
	#node: AudioBufferSourceNode | undefined;
	/** Where the sound would have been at the time 0 of the context, in seconds. */
	#origin = 0;
	/** Counts up whenever a sound that is still being read is not wanted any more. */
	#run = 0;
	#decoded = new WeakMap<Blob, Promise<AudioBuffer>>();

	/** Fails if the browser cannot play the file. */
	decode(file: Blob): Promise<AudioBuffer> {
		let decoded = this.#decoded.get(file);
		if (!decoded) {
			this.#context ??= new AudioContext();
			const context = this.#context;
			decoded = file.arrayBuffer().then((data) => context.decodeAudioData(data));
			this.#decoded.set(file, decoded);
		}
		return decoded;
	}

	async play(key: Key, file: Blob, from = 0): Promise<void> {
		this.stop();
		const run = this.#run;
		const decoded = this.decode(file);
		const context = this.#context;
		// Safari only allows this during the click, so it does not wait for the file. The sound does not
		// wait for this either: in Firefox it never ends without a sound device.
		context?.resume().catch(() => {});
		const buffer = await decoded;
		if (run !== this.#run || !context) return;
		const node = context.createBufferSource();
		node.buffer = buffer;
		node.connect(context.destination);
		node.onended = () => this.stop();
		node.start(0, from);
		this.#node = node;
		this.#origin = from - context.currentTime;
		this.playing = key;
	}

	/** Returns where the sound was, in seconds. */
	stop(): number {
		this.#run++;
		const node = this.#node;
		if (!node || !this.#context) return 0;
		this.#node = undefined;
		this.playing = null;
		node.onended = null;
		node.stop();
		node.disconnect();
		return this.#origin + this.#context.currentTime;
	}

	close() {
		this.stop();
		this.#context?.close().catch(() => {});
		this.#context = undefined;
	}
}
