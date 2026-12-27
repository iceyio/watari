<script lang="ts">
	import {
		Cancelled,
		InputError,
		type Chart,
		type Client,
		type MediaChoice
	} from '@watari/convert';
	import { onDestroy, untrack } from 'svelte';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		/** The difficulties that are converted. */
		charts: Chart[];
		client: Client;
		choice: MediaChoice;
		onchange: () => void;
	}

	let { charts, client, choice = $bindable(), onchange }: Props = $props();

	const BAR_COUNT = 35;

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let buffer = $state.raw<AudioBuffer | null>(null);
	let bars = $state.raw<number[]>([]);
	let duration = $state<number | null>(null);
	let playing = $state(false);
	let dragDepth = 0;
	let dragging = $state(false);
	/** Takes away what was wrong with the last file. */
	let dismiss = () => {};
	let gone = false;
	let audioContext: AudioContext | undefined;
	let activeSource: AudioBufferSourceNode | undefined;
	let startedAt = 0;
	let pausedAt = 0;

	const own = $derived(charts.find((chart) => chart.audio));
	const several = $derived(new Set(charts.map((chart) => chart.audio)).size > 1);
	const name = $derived(
		choice === null ? '' : choice === 'keep' ? (own?.audio ?? '') : choice.path
	);
	const shown = $derived(choice === 'keep' ? (several ? undefined : own?.id) : choice);
	const text = $derived(
		choice === 'keep' && several ? 'Each difficulty keeps its own' : name || 'None'
	);

	function context(): AudioContext | undefined {
		if (typeof AudioContext === 'undefined') return undefined;
		audioContext ??= new AudioContext();
		return audioContext;
	}

	function stopPlayback(resetOffset = true) {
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
		if (playing && !resetOffset && audioContext) pausedAt += audioContext.currentTime - startedAt;
		else if (resetOffset) pausedAt = 0;
		playing = false;
	}

	function buildWaveform(decoded: AudioBuffer): number[] {
		const samples = decoded.getChannelData(0);
		if (samples.length === 0) return [];
		const bucket = Math.max(1, Math.floor(samples.length / BAR_COUNT));
		const peaks: number[] = [];
		let maxPeak = 0;
		for (let i = 0; i < BAR_COUNT; i++) {
			const from = i * bucket;
			const to = i === BAR_COUNT - 1 ? samples.length : Math.min(samples.length, from + bucket);
			let peak = 0;
			for (let j = from; j < to; j++) {
				const value = Math.abs(samples[j] ?? 0);
				if (value > peak) peak = value;
			}
			peaks.push(peak);
			if (peak > maxPeak) maxPeak = peak;
		}
		if (maxPeak === 0) return peaks.map(() => 10);
		return peaks.map((peak) => Math.max(10, Math.round((peak / maxPeak) * 48)));
	}

	function formatDuration(seconds: number): string {
		const total = Math.max(0, Math.floor(seconds));
		return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
	}

	onDestroy(() => {
		gone = true;
		stopPlayback();
		if (audioContext) {
			void audioContext.close().catch(() => {});
			audioContext = undefined;
		}
	});

	$effect(() => {
		const source = typeof shown === 'number' ? { chart: shown } : shown;
		untrack(() => stopPlayback());
		buffer = null;
		bars = [];
		duration = null;
		if (!source) return;
		let current = true;
		client
			.audio(source)
			.then(async (blob) => {
				if (!current || !blob) return;
				const ctx = context();
				if (!ctx) return;
				const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
				if (!current) return;
				buffer = decoded;
				duration = decoded.duration;
				bars = buildWaveform(decoded);
			})
			.catch(() => {
				// Tiny synthetic fixtures or codecs this browser cannot decode keep the caption only.
			});
		return () => {
			current = false;
		};
	});

	async function togglePlay() {
		if (playing) {
			stopPlayback(false);
			return;
		}
		if (!buffer) return;
		const ctx = context();
		if (!ctx) return;
		try {
			if (ctx.state === 'suspended') await ctx.resume();
			const node = ctx.createBufferSource();
			node.buffer = buffer;
			node.connect(ctx.destination);
			const offset = pausedAt >= buffer.duration ? 0 : pausedAt;
			pausedAt = offset;
			startedAt = ctx.currentTime;
			activeSource = node;
			playing = true;
			node.onended = () => {
				if (activeSource === node) {
					activeSource = undefined;
					playing = false;
					pausedAt = 0;
				}
			};
			node.start(0, offset);
		} catch {
			playing = false;
		}
	}

	async function pick(file: File | undefined) {
		if (!file) return;
		const before = choice;
		const chosen = { path: file.name, file };
		dismiss();
		try {
			await client.audio(chosen);
			if (!gone && choice === before) set(chosen);
		} catch (error) {
			if (error instanceof Cancelled) return;
			dismiss = toast(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function set(next: MediaChoice) {
		dismiss();
		stopPlayback();
		choice = next;
		onchange();
		chooser?.focus();
	}

	function dragEnter(event: DragEvent) {
		event.preventDefault();
		dragDepth++;
		dragging = true;
	}

	function dragLeave() {
		if (--dragDepth <= 0) {
			dragDepth = 0;
			dragging = false;
		}
	}

	function handleDrop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		dragDepth = 0;
		dragging = false;
		const [file] = event.dataTransfer?.files ?? [];
		void pick(file);
	}
</script>

<div class="field" role="group" aria-label="Audio">
	<span>Audio</span>
	<div
		class={[
			'media-box',
			!name && 'is-empty',
			name && 'is-audio',
			name && !buffer && 'is-static',
			dragging && 'is-over'
		]}
		data-dropzone
		role="presentation"
		ondragenter={dragEnter}
		ondragover={(event) => event.preventDefault()}
		ondragleave={dragLeave}
		ondrop={handleDrop}
	>
		{#if name && buffer}
			{#if bars.length > 0}
				<div class="waveform pointer-events-none" aria-hidden="true">
					{#each bars as height, index (index)}
						<span style:height="{height}px"></span>
					{/each}
				</div>
			{/if}
			<button
				type="button"
				class="group/audio absolute inset-0 grid w-full cursor-pointer place-items-center rounded-[calc(var(--radius-control)-2px)]"
				aria-label={playing ? 'Pause audio preview' : 'Play audio preview'}
				aria-pressed={playing}
				onclick={togglePlay}
			>
				<svg
					class={[
						'size-12 rounded-full p-3 transition-colors',
						playing
							? 'bg-accent text-page group-hover/audio:bg-accent-light'
							: 'bg-[hsl(333_10%_30%/0.9)] text-ink group-hover/audio:bg-hover'
					]}
					viewBox="0 0 24 24"
					fill="currentColor"
					aria-hidden="true"
				>
					<path d={playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4.5v15L20 12z'} />
				</svg>
			</button>
		{:else if name}
			{#if choice === 'keep' && several}
				<span class="pointer-events-none px-3 text-center font-semibold text-soft">{text}</span>
			{:else}
				<svg
					class="pointer-events-none size-8 text-soft"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M9 18V5l12-2v13" />
					<circle cx="6" cy="18" r="3" />
					<circle cx="18" cy="16" r="3" />
				</svg>
			{/if}
		{:else}
			<button
				type="button"
				class="absolute inset-0 cursor-pointer rounded-control"
				aria-label="Choose or drop audio"
				onclick={() => picker?.click()}
			></button>
			<span class="pointer-events-none px-3 text-center font-semibold text-soft">{text}</span>
		{/if}
		<div class="media-box-overlay" aria-hidden={!dragging}>Drop MP3, OGG or WAV</div>
	</div>
	<div class="media-footer">
		<span class="media-caption">
			{name && !(choice === 'keep' && several)
				? duration !== null
					? `${text} · ${formatDuration(duration)}`
					: text
				: ''}
		</span>
		<div class="media-icon-actions">
			<button
				bind:this={chooser}
				type="button"
				class="btn-icon-subtle"
				aria-label="Choose audio"
				title={name ? 'Replace file' : 'Choose file'}
				onclick={() => picker?.click()}
			>
				<svg
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2.1"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path
						d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
					/>
				</svg>
			</button>
			{#if choice !== 'keep' && own}
				<button
					type="button"
					class="btn-icon-subtle"
					aria-label="Undo audio"
					title="Undo"
					onclick={() => set('keep')}
				>
					<svg
						width="16"
						height="16"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2.2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M3 7v6h6" />
						<path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
					</svg>
				</button>
			{/if}
			{#if name}
				<button
					type="button"
					class="btn-icon-subtle"
					aria-label="Remove audio"
					title="Remove"
					onclick={() => set(null)}
				>
					<svg
						width="16"
						height="16"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2.1"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M3 6h18" />
						<path d="M8 6V4h8v2" />
						<path d="M19 6l-1 14H6L5 6" />
					</svg>
				</button>
			{/if}
		</div>
	</div>
	<input
		bind:this={picker}
		class="sr-only"
		type="file"
		accept=".mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav"
		tabindex="-1"
		aria-label="Audio file"
		oninput={(event) => event.stopPropagation()}
		onchange={(event) => {
			const [file] = event.currentTarget.files ?? [];
			event.currentTarget.value = '';
			void pick(file);
		}}
	/>
</div>
