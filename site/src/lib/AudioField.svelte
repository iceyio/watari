<script lang="ts">
	import {
		Cancelled,
		InputError,
		type AudioTrack,
		type Chart,
		type Client,
		type MediaChoice
	} from '@watari/convert';
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import MediaIcon from './MediaIcon.svelte';
	import { DropZone } from './dropzone.svelte.ts';
	import { formatPreviewTime, plainFile, type OwnAudio } from './edits.svelte.ts';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		/** The difficulties that are converted, which all have the same audio. */
		charts: Chart[];
		client: Client;
		/** Where the song is played from, in milliseconds: the preview time. */
		start: number;
		choice: MediaChoice;
		/** Seconds of the song, NaN until they are known. What the browser says is only a guess. */
		length?: number;
		/** One difficulty can have another file, but not none. */
		removable?: boolean;
		onchange: () => void;
		/** Next to the heading. */
		children?: Snippet | undefined;
	}

	let {
		charts,
		client,
		start,
		choice = $bindable(),
		length = $bindable(NaN),
		removable = true,
		onchange,
		children
	}: Props = $props();

	const BAR_COUNT = 35;
	/** The waveform needs the whole song decoded, 2 MB per minute. A file above this size has none. */
	const LARGE = 10_000_000;

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let audio = $state<HTMLAudioElement>();
	/** The address of what can be played, empty until it is known. */
	let url = $state('');
	let bars = $state.raw<number[]>([]);
	let duration = $state(NaN);
	let time = $state(0);
	let paused = $state(true);
	/** It was told to play and has not begun. */
	let waiting = $state(false);
	/** It was moved to the preview time, which has to wait for the duration. */
	let placed = false;
	/** Takes away what was wrong with the last file. */
	let dismiss = () => {};
	/** The audio just checked by `pick`, so the effect does not read it again. */
	let ready: { file: File; track: AudioTrack } | null = null;
	let gone = false;

	function warn(text: string) {
		dismiss();
		if (!gone) dismiss = toast(text);
	}
	const playing = $derived(!paused && !waiting);
	const known = $derived(Number.isFinite(duration) && duration > 0);
	const progress = $derived(known ? Math.min(1, time / duration) : 0);
	const zone = new DropZone(([file]) => void pick(file));

	const own = $derived(charts.find((chart) => chart.audio));
	const name = $derived(
		choice === null ? '' : choice === 'keep' ? (own?.audio ?? '') : choice.path
	);
	const shown = $derived(choice === 'keep' ? own?.id : choice);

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

	/** At this low rate a decoded song is a sixth as large, and it is not kept. */
	async function measure(blob: Blob): Promise<AudioBuffer> {
		return new OfflineAudioContext(1, 1, 8000).decodeAudioData(await blob.arrayBuffer());
	}

	function toStart() {
		const from = start / 1000;
		if (known) time = from < duration ? from : 0;
	}

	onDestroy(() => {
		gone = true;
		audio?.pause();
		dismiss();
	});

	$effect(() => {
		// That of a difficulty is a proxy, which cannot be sent to the worker.
		const source = typeof shown === 'number' ? { chart: shown } : shown && plainFile(shown);
		untrack(() => audio?.pause());
		// Its event is lost with the element, and the next one would play.
		paused = true;
		placed = false;
		url = '';
		bars = [];
		duration = NaN;
		length = NaN;
		time = 0;
		waiting = false;
		if (!source) {
			ready = null;
			return;
		}
		const cached = ready && 'file' in source && ready.file === source.file ? ready.track : null;
		ready = null;
		let current = true;
		let made = '';
		(cached ? Promise.resolve(cached) : client.audio(source))
			.then(async (track) => {
				if (!current || !track) return;
				const blob = track.file;
				url = made = URL.createObjectURL(blob);
				length = track.length;
				if (blob.size > LARGE) return;
				const decoded = await measure(blob);
				if (!current) return;
				bars = buildWaveform(decoded);
			})
			.catch(() => {
				// What this browser cannot decode has no waveform.
			});
		return () => {
			current = false;
			if (made) URL.revokeObjectURL(made);
		};
	});

	// Another preview time is heard with the next press on play.
	$effect(() => {
		void [start, known];
		untrack(() => {
			if (paused || !placed) toStart();
			placed = known;
		});
	});

	async function togglePlay() {
		if (!audio) return;
		if (!paused || waiting) {
			audio.pause();
			// The event for it comes later.
			paused = true;
			waiting = false;
			return;
		}
		const mine = url;
		waiting = true;
		try {
			await audio.play();
		} catch (error) {
			// Paused, or another file was chosen.
			if (gone || mine !== url || (error instanceof DOMException && error.name === 'AbortError'))
				return;
			broken();
		} finally {
			if (mine === url) waiting = false;
		}
	}

	/** Firefox also reports a computer without a sound device, and plays on in silence. */
	function failed() {
		if (!audio?.error?.message.includes('OnMediaSinkAudioError')) broken();
	}

	/** What this browser cannot play only has its name. */
	function broken() {
		if (!url) return;
		if (waiting || !paused) {
			warn(`This browser cannot play ${name}.`);
			chooser?.focus();
		}
		waiting = false;
		paused = true;
		url = '';
	}

	async function pick(file: File | undefined) {
		if (!file) return;
		const before = choice;
		const chosen = { path: file.name, file };
		dismiss();
		try {
			const track = await client.audio(chosen);
			if (!gone && choice === before) {
				ready = track ? { file, track } : null;
				set({ ...chosen, length: track?.length ?? NaN });
			}
		} catch (error) {
			if (error instanceof Cancelled) return;
			warn(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function set(next: MediaChoice | OwnAudio) {
		dismiss();
		choice = next;
		onchange();
		chooser?.focus();
	}
</script>

<div class="field" role="group" aria-label="Audio">
	<div class="media-heading">
		<span>Audio</span>
		{@render children?.()}
	</div>
	<div
		class={[
			'media-box',
			!name && 'is-empty',
			name && 'is-audio',
			name && !url && 'is-static',
			zone.over && 'is-over'
		]}
		data-dropzone
		role="presentation"
		{...zone.handlers}
	>
		{#if name && url}
			<audio
				bind:this={audio}
				bind:duration
				bind:currentTime={time}
				bind:paused
				src={url}
				preload="metadata"
				onended={toStart}
				onerror={failed}
			></audio>
			{#if bars.length > 0}
				<div class="waveform pointer-events-none" aria-hidden="true">
					{#each bars as height, index (index)}
						<span class={[index < progress * bars.length && 'is-played']} style:height="{height}px"
						></span>
					{/each}
				</div>
			{/if}
			<button
				type="button"
				class="group/audio absolute inset-x-0 top-0 bottom-9 grid w-full cursor-pointer place-items-center rounded-[calc(var(--radius-control)-2px)]"
				aria-label={playing ? 'Pause audio preview' : 'Play audio preview'}
				aria-pressed={playing}
				aria-busy={waiting}
				onclick={togglePlay}
			>
				<svg
					class={[
						'size-12 rounded-full p-3 transition-colors',
						waiting && 'animate-pulse',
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
			<div class="absolute inset-x-3 bottom-0 flex items-center gap-2 text-sm tabular-nums">
				<span aria-hidden="true">{formatPreviewTime(time * 1000)}</span>
				<input
					class="min-w-0 flex-1"
					type="range"
					min="0"
					max={known ? duration : 1}
					step="any"
					disabled={!known}
					style:--fill={progress}
					value={time}
					aria-label="Position in the song"
					aria-valuetext={known
						? `${formatPreviewTime(time * 1000)} of ${formatPreviewTime(duration * 1000)}`
						: undefined}
					oninput={(event) => {
						// It changes nothing in the map.
						event.stopPropagation();
						time = event.currentTarget.valueAsNumber;
					}}
				/>
				<span aria-hidden="true">{known ? formatPreviewTime(duration * 1000) : ''}</span>
			</div>
		{:else if name}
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
		{:else}
			<button
				type="button"
				class="absolute inset-0 cursor-pointer rounded-control"
				aria-label="Choose or drop audio"
				onclick={() => picker?.click()}
			></button>
			<span class="pointer-events-none px-3 text-center font-semibold text-soft">None</span>
		{/if}
		<div class="media-box-overlay" aria-hidden={!zone.over}>Drop MP3, OGG or WAV</div>
	</div>
	<div class="media-footer">
		<span class="media-caption">
			{name}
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
				<MediaIcon name="folder" />
			</button>
			{#if choice !== 'keep' && (own || !removable)}
				<button
					type="button"
					class="btn-icon-subtle"
					aria-label="Undo audio"
					title="Undo"
					onclick={() => set('keep')}
				>
					<MediaIcon name="undo" />
				</button>
			{/if}
			{#if name && removable}
				<button
					type="button"
					class="btn-icon-subtle"
					aria-label="Remove audio"
					title="Remove"
					onclick={() => set(null)}
				>
					<MediaIcon name="remove" />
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
