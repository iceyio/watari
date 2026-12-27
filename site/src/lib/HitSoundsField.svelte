<script lang="ts">
	import {
		Cancelled,
		InputError,
		type Client,
		type HitSound,
		type InputFile
	} from '@watari/convert';
	import { onDestroy } from 'svelte';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		sounds: Record<HitSound, InputFile | null>;
		client: Client;
		onchange: () => void;
	}

	let { sounds = $bindable(), client, onchange }: Props = $props();

	const SLOTS: readonly { readonly key: HitSound; readonly label: string }[] = [
		{ key: 'hit', label: 'Normal' },
		{ key: 'whistle', label: 'Whistle' },
		{ key: 'finish', label: 'Finish' },
		{ key: 'clap', label: 'Clap' }
	];

	function matchSlot(fileName: string): HitSound | null {
		const lower = fileName.toLowerCase();
		if (lower.includes('whistle')) return 'whistle';
		if (lower.includes('finish')) return 'finish';
		if (lower.includes('clap')) return 'clap';
		if (lower.includes('normal') || lower.includes('hit')) return 'hit';
		return null;
	}

	let pickers = $state<Partial<Record<HitSound, HTMLInputElement>>>({});
	let rowButtons = $state<Partial<Record<HitSound, HTMLButtonElement>>>({});
	let listDragDepth = 0;
	let listDragging = $state(false);
	let slotDragDepth: Record<HitSound, number> = { hit: 0, whistle: 0, finish: 0, clap: 0 };
	let slotDragging = $state<Record<HitSound, boolean>>({
		hit: false,
		whistle: false,
		finish: false,
		clap: false
	});
	let playingSlot = $state<HitSound | null>(null);
	let dismiss = () => {};
	let gone = false;
	let audioContext: AudioContext | undefined;
	let activeSource: AudioBufferSourceNode | undefined;
	let playRun = 0;
	const decodedCache = new WeakMap<Blob, AudioBuffer>();

	function context(): AudioContext | undefined {
		if (typeof AudioContext === 'undefined') return undefined;
		audioContext ??= new AudioContext();
		return audioContext;
	}

	function stopPlayback() {
		playRun++;
		if (activeSource) {
			const node = activeSource;
			activeSource = undefined;
			node.onended = null;
			try {
				node.stop();
			} catch {
				// Already stopped.
			}
			node.disconnect();
		}
		playingSlot = null;
	}

	onDestroy(() => {
		gone = true;
		stopPlayback();
		if (audioContext) {
			void audioContext.close().catch(() => {});
			audioContext = undefined;
		}
	});

	async function togglePlay(slot: HitSound) {
		if (playingSlot === slot) {
			stopPlayback();
			return;
		}
		const entry = sounds[slot];
		if (!entry) return;
		stopPlayback();
		const run = playRun;
		const ctx = context();
		if (!ctx) return;
		try {
			let decoded = decodedCache.get(entry.file);
			if (!decoded) {
				decoded = await ctx.decodeAudioData(await entry.file.arrayBuffer());
				decodedCache.set(entry.file, decoded);
			}
			if (gone || run !== playRun || sounds[slot]?.file !== entry.file) return;
			if (ctx.state === 'suspended') await ctx.resume();
			if (gone || run !== playRun || sounds[slot]?.file !== entry.file) return;
			const node = ctx.createBufferSource();
			node.buffer = decoded;
			node.connect(ctx.destination);
			activeSource = node;
			playingSlot = slot;
			node.onended = () => {
				if (activeSource === node) {
					activeSource = undefined;
					playingSlot = null;
				}
			};
			node.start(0);
		} catch {
			if (run === playRun) playingSlot = null;
		}
	}

	async function pickSlot(slot: HitSound, file: File) {
		const chosen: InputFile = { path: file.name, file };
		dismiss();
		try {
			await client.audio(chosen);
			if (gone) return;
			const prev = sounds[slot];
			if (prev) decodedCache.delete(prev.file);
			if (playingSlot === slot) stopPlayback();
			sounds[slot] = chosen;
			onchange();
		} catch (error) {
			if (error instanceof Cancelled) return;
			dismiss = toast(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	async function pickMultiple(files: File[]) {
		if (files.length === 0) return;
		dismiss();
		const matched = files.flatMap((file) => {
			const slot = matchSlot(file.name);
			return slot ? [{ slot, file }] : [];
		});
		if (matched.length === 0) {
			dismiss = toast('No file name matched Normal, Whistle, Finish or Clap.');
			return;
		}
		const errors: string[] = [];
		let changed = false;
		for (const { slot, file } of matched) {
			const chosen: InputFile = { path: file.name, file };
			try {
				await client.audio(chosen);
				if (gone) return;
				const prev = sounds[slot];
				if (prev) decodedCache.delete(prev.file);
				if (playingSlot === slot) stopPlayback();
				sounds[slot] = chosen;
				changed = true;
			} catch (error) {
				if (error instanceof Cancelled) return;
				errors.push(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
			}
		}
		if (changed) onchange();
		if (errors.length > 0 && !gone) dismiss = toast(errors.join(' '));
	}

	function clearSlot(slot: HitSound) {
		dismiss();
		const prev = sounds[slot];
		if (prev) decodedCache.delete(prev.file);
		if (playingSlot === slot) stopPlayback();
		sounds[slot] = null;
		onchange();
		rowButtons[slot]?.focus();
	}

	function resetDrags() {
		listDragDepth = 0;
		listDragging = false;
		for (const { key } of SLOTS) {
			slotDragDepth[key] = 0;
			slotDragging[key] = false;
		}
	}

	function listDragEnter(event: DragEvent) {
		event.preventDefault();
		listDragDepth++;
		listDragging = true;
	}

	function listDragLeave() {
		if (--listDragDepth <= 0) {
			listDragDepth = 0;
			listDragging = false;
		}
	}

	function handleListDrop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		resetDrags();
		const files = [...(event.dataTransfer?.files ?? [])];
		void pickMultiple(files);
	}

	function rowDragEnter(slot: HitSound, event: DragEvent) {
		event.preventDefault();
		slotDragDepth[slot]++;
		slotDragging[slot] = true;
	}

	function rowDragLeave(slot: HitSound) {
		if (--slotDragDepth[slot] <= 0) {
			slotDragDepth[slot] = 0;
			slotDragging[slot] = false;
		}
	}

	function handleRowDrop(slot: HitSound, event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		resetDrags();
		const files = [...(event.dataTransfer?.files ?? [])];
		if (files.length > 1) void pickMultiple(files);
		else if (files[0]) void pickSlot(slot, files[0]);
	}
</script>

<div class="field col-span-full" role="group" aria-label="Custom hit sounds">
	<span>Custom hit sounds</span>
	<div
		class={['hs-list', listDragging && 'is-over']}
		data-dropzone
		role="presentation"
		ondragenter={listDragEnter}
		ondragover={(event) => event.preventDefault()}
		ondragleave={listDragLeave}
		ondrop={handleListDrop}
	>
		{#each SLOTS as { key, label } (key)}
			{const file = $derived(sounds[key])}
			{const isPlaying = $derived(playingSlot === key)}
			{const isOver = $derived(slotDragging[key])}
			<div
				class={['hs-row', isOver && 'is-over']}
				role="presentation"
				ondragenter={(event) => rowDragEnter(key, event)}
				ondragover={(event) => event.preventDefault()}
				ondragleave={() => rowDragLeave(key)}
				ondrop={(event) => handleRowDrop(key, event)}
			>
				<button
					bind:this={rowButtons[key]}
					type="button"
					class="absolute inset-0 cursor-pointer focus-visible:-outline-offset-3"
					aria-label={file
						? `${label}: ${file.path}. Choose or drop to replace`
						: `Choose or drop ${label} hit sound`}
					onclick={() => pickers[key]?.click()}
				></button>

				{#if file}
					<button
						type="button"
						class="btn btn-icon relative z-1"
						aria-label="{isPlaying ? 'Pause' : 'Play'} {label}"
						aria-pressed={isPlaying}
						title={isPlaying ? 'Pause' : 'Play'}
						onclick={() => void togglePlay(key)}
					>
						{#if isPlaying}
							<svg
								width="14"
								height="14"
								viewBox="0 0 24 24"
								fill="currentColor"
								aria-hidden="true"
							>
								<rect x="6" y="5" width="4" height="14" />
								<rect x="14" y="5" width="4" height="14" />
							</svg>
						{:else}
							<svg
								width="14"
								height="14"
								viewBox="0 0 24 24"
								fill="currentColor"
								aria-hidden="true"
							>
								<path d="M8 5v14l11-7z" />
							</svg>
						{/if}
					</button>
				{:else}
					<span class="hs-row-empty-icon pointer-events-none" aria-hidden="true">
						<svg
							width="15"
							height="15"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2.3"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<path d="M12 5v14" />
							<path d="M5 12h14" />
						</svg>
					</span>
				{/if}

				<div class="hs-info pointer-events-none">
					<span class="hs-slot-name">{label}</span>
					<span class={['hs-slot-file', !file && 'is-empty']}>
						{isOver ? `Drop to set ${label}` : (file?.path ?? 'Drop MP3, OGG or WAV')}
					</span>
				</div>

				{#if file}
					<button
						type="button"
						class="btn-icon-subtle relative z-1"
						aria-label="Clear {label}"
						title="Clear"
						onclick={() => clearSlot(key)}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2.4"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M18 6 6 18" />
							<path d="m6 6 12 12" />
						</svg>
					</button>
				{:else}
					<span class="hs-spacer pointer-events-none" aria-hidden="true"></span>
				{/if}

				<input
					bind:this={pickers[key]}
					class="sr-only"
					type="file"
					multiple
					accept=".mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav"
					tabindex="-1"
					aria-label="{label} hit sound file"
					oninput={(event) => event.stopPropagation()}
					onchange={(event) => {
						const files = [...(event.currentTarget.files ?? [])];
						event.currentTarget.value = '';
						if (files.length > 1) void pickMultiple(files);
						else if (files[0]) void pickSlot(key, files[0]);
					}}
				/>
			</div>
		{/each}
	</div>
</div>
