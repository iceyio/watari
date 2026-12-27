<script lang="ts">
	import {
		Cancelled,
		InputError,
		type Client,
		type HitSound,
		type InputFile
	} from '@watari/convert';
	import { onDestroy } from 'svelte';
	import { DropZone } from './dropzone.svelte.ts';
	import { Player } from './player.svelte.ts';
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
		// The sounds of sliders, which skins for osu! have next to the others.
		if (lower.includes('slider')) return null;
		if (lower.includes('whistle')) return 'whistle';
		if (lower.includes('finish')) return 'finish';
		if (lower.includes('clap')) return 'clap';
		if (lower.includes('normal') || lower.includes('hit')) return 'hit';
		return null;
	}

	let pickers = $state<Partial<Record<HitSound, HTMLInputElement>>>({});
	let rowButtons = $state<Partial<Record<HitSound, HTMLButtonElement>>>({});
	let dismiss = () => {};
	let gone = false;

	function warn(text: string) {
		dismiss();
		if (!gone) dismiss = toast(text);
	}
	const player = new Player<HitSound>();
	const rows = SLOTS.map(({ key, label }) => ({
		key,
		label,
		zone: new DropZone((files) => {
			list.reset();
			pick(key, files);
		})
	}));
	const list = new DropZone((files) => void pickMultiple(files));

	onDestroy(() => {
		gone = true;
		dismiss();
		player.close();
	});

	async function togglePlay(slot: HitSound) {
		const file = sounds[slot]?.file;
		if (player.playing === slot || !file) player.stop();
		else
			await player.play(slot, file).catch(() => {
				warn(`This browser cannot play ${sounds[slot]?.path ?? 'it'}.`);
			});
	}

	function set(slot: HitSound, file: InputFile | null) {
		// Without one that plays, it can be this one that is still being read.
		if (player.playing === null || player.playing === slot) player.stop();
		sounds[slot] = file;
	}

	function pick(slot: HitSound, files: File[]) {
		if (files.length > 1) void pickMultiple(files);
		else if (files[0]) void pickSlot(slot, files[0]);
	}

	async function pickSlot(slot: HitSound, file: File) {
		const chosen: InputFile = { path: file.name, file };
		dismiss();
		try {
			await client.audio(chosen);
			if (gone) return;
			set(slot, chosen);
			onchange();
		} catch (error) {
			if (error instanceof Cancelled) return;
			warn(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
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
			warn('No file name matched Normal, Whistle, Finish or Clap.');
			return;
		}
		const errors: string[] = [];
		// A skin for osu! has three of each. The first one counts, and `normal` comes before `soft` and `drum`.
		const normal = ({ file }: { file: File }) => Number(/^normal-/i.test(file.name));
		matched.sort((a, b) => normal(b) - normal(a));
		const filled: HitSound[] = [];
		for (const { slot, file } of matched) {
			if (filled.includes(slot)) continue;
			const chosen: InputFile = { path: file.name, file };
			try {
				await client.audio(chosen);
				if (gone) return;
				set(slot, chosen);
				filled.push(slot);
			} catch (error) {
				if (error instanceof Cancelled) return;
				errors.push(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
			}
		}
		if (filled.length > 0) onchange();
		if (errors.length > 0) warn(errors.join(' '));
	}

	function clearSlot(slot: HitSound) {
		dismiss();
		set(slot, null);
		onchange();
		rowButtons[slot]?.focus();
	}
</script>

<div class="field col-span-full" role="group" aria-label="Custom hit sounds">
	<span>Custom hit sounds</span>
	<div
		class={['hs-list', list.over && 'is-over']}
		data-dropzone
		role="presentation"
		{...list.handlers}
	>
		{#each rows as { key, label, zone } (key)}
			{const file = $derived(sounds[key])}
			{const isPlaying = $derived(player.playing === key)}
			<div class={['hs-row', zone.over && 'is-over']} role="presentation" {...zone.handlers}>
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
						{zone.over ? `Drop to set ${label}` : (file?.path ?? 'Drop MP3, OGG or WAV')}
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
						pick(key, files);
					}}
				/>
			</div>
		{/each}
	</div>
</div>
