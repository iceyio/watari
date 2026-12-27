<script lang="ts">
	import {
		Cancelled,
		InputError,
		type Chart,
		type Client,
		type MediaChoice
	} from '@watari/convert';
	import { onDestroy, untrack } from 'svelte';
	import MediaIcon from './MediaIcon.svelte';
	import { DropZone } from './dropzone.svelte.ts';
	import { formatPreviewTime } from './edits.svelte.ts';
	import { Player } from './player.svelte.ts';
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
	/** While it is decoded, a song takes up to 50 MB per minute. A file above this size is only read to be played. */
	const LARGE = 10_000_000;

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	/** What can be played, null until it is known. */
	let file = $state.raw<Blob | null>(null);
	let bars = $state.raw<number[]>([]);
	let duration = $state<number | null>(null);
	let reading = $state(false);
	/** Takes away what was wrong with the last file. */
	let dismiss = () => {};
	let gone = false;
	let pausedAt = 0;
	let playRun = 0;

	function warn(text: string) {
		dismiss();
		if (!gone) dismiss = toast(text);
	}
	const player = new Player<'audio'>();
	const playing = $derived(player.playing !== null);
	const zone = new DropZone(([file]) => void pick(file));

	const own = $derived(charts.find((chart) => chart.audio));
	const several = $derived(new Set(charts.map((chart) => chart.audio)).size > 1);
	const name = $derived(
		choice === null ? '' : choice === 'keep' ? (own?.audio ?? '') : choice.path
	);
	const shown = $derived(choice === 'keep' ? (several ? undefined : own?.id) : choice);
	const text = $derived(
		choice === 'keep' && several ? 'Each difficulty keeps its own' : name || 'None'
	);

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

	/** At this low rate a decoded song is a sixth as large, and it is not kept. To be played it is decoded again. */
	async function measure(blob: Blob): Promise<AudioBuffer> {
		return new OfflineAudioContext(1, 1, 8000).decodeAudioData(await blob.arrayBuffer());
	}

	function show(decoded: AudioBuffer) {
		duration = decoded.duration;
		bars = buildWaveform(decoded);
	}

	function stop() {
		playRun++;
		reading = false;
		player.stop();
		pausedAt = 0;
	}

	onDestroy(() => {
		gone = true;
		playRun++;
		dismiss();
		player.close();
	});

	$effect(() => {
		const source = typeof shown === 'number' ? { chart: shown } : shown;
		untrack(stop);
		file = null;
		bars = [];
		duration = null;
		if (!source) return;
		let current = true;
		client
			.audio(source)
			.then(async (blob) => {
				if (!current || !blob) return;
				if (blob.size <= LARGE) {
					const decoded = await measure(blob);
					if (!current) return;
					show(decoded);
				}
				file = blob;
			})
			.catch(() => {
				// What this browser cannot decode only has its name.
			});
		return () => {
			current = false;
		};
	});

	async function togglePlay() {
		if (playing || reading) {
			playRun++;
			reading = false;
			pausedAt = player.stop();
			return;
		}
		const blob = file;
		if (!blob) return;
		const from = pausedAt;
		pausedAt = 0;
		const mine = ++playRun;
		reading = true;
		try {
			await player.play('audio', blob, from);
			if (mine === playRun && file === blob && duration === null) {
				const decoded = await player.decode(blob);
				if (mine === playRun && file === blob && duration === null) show(decoded);
			}
		} catch {
			if (gone || mine !== playRun || file !== blob) return;
			file = null;
			warn(`This browser cannot play ${name}.`);
			chooser?.focus();
		} finally {
			if (mine === playRun) reading = false;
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
			warn(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function set(next: MediaChoice) {
		dismiss();
		stop();
		choice = next;
		onchange();
		chooser?.focus();
	}
</script>

<div class="field" role="group" aria-label="Audio">
	<span>Audio</span>
	<div
		class={[
			'media-box',
			!name && 'is-empty',
			name && 'is-audio',
			name && !file && 'is-static',
			zone.over && 'is-over'
		]}
		data-dropzone
		role="presentation"
		{...zone.handlers}
	>
		{#if name && file}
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
				aria-busy={reading}
				onclick={togglePlay}
			>
				<svg
					class={[
						'size-12 rounded-full p-3 transition-colors',
						reading && 'animate-pulse',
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
		<div class="media-box-overlay" aria-hidden={!zone.over}>Drop MP3, OGG or WAV</div>
	</div>
	<div class="media-footer">
		<span class="media-caption">
			{name && !(choice === 'keep' && several)
				? duration !== null
					? `${text} · ${formatPreviewTime(duration * 1000)}`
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
				<MediaIcon name="folder" />
			</button>
			{#if choice !== 'keep' && own}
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
			{#if name}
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
