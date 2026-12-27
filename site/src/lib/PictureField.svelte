<script lang="ts">
	import {
		Cancelled,
		InputError,
		type Chart,
		type Client,
		type PictureChoice,
		type PictureChoices
	} from '@watari/convert';
	import { onDestroy } from 'svelte';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		label: string;
		kind: keyof PictureChoices;
		/** The difficulties that are converted. */
		charts: Chart[];
		/** The game keeps one per song, not one per difficulty. */
		single: boolean;
		client: Client;
		choice: PictureChoice;
		onchange: () => void;
	}

	let { label, kind, charts, single, client, choice = $bindable(), onchange }: Props = $props();

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let image = $state.raw<ImageBitmap | null>(null);
	let shownImage: ImageBitmap | null = null;
	let missing = $state('');
	let dragDepth = 0;
	let dragging = $state(false);
	/** Takes away what was wrong with the last file. */
	let dismiss = () => {};
	let gone = false;

	function setImage(next: ImageBitmap | null) {
		if (shownImage !== next) shownImage?.close();
		shownImage = next;
		image = next;
	}

	onDestroy(() => {
		gone = true;
		shownImage?.close();
		shownImage = null;
	});

	const own = $derived(charts.find((chart) => chart[kind]));
	const several = $derived(!single && new Set(charts.map((chart) => chart[kind])).size > 1);
	const name = $derived(
		choice === null ? '' : choice === 'keep' ? (own?.[kind] ?? '') : choice.path
	);
	/** What to show. A number stays the same when another difficulty is renamed or left out. */
	const shown = $derived(choice === 'keep' ? (several ? undefined : own?.id) : choice);
	const text = $derived(
		choice === 'keep' && several ? 'Each difficulty keeps its own' : missing || name || 'None'
	);

	$effect(() => {
		const source = typeof shown === 'number' ? { chart: shown, kind } : shown;
		setImage(null);
		missing = '';
		if (!source) return;
		let current = true;
		client.picture(source).then(
			(found) => {
				if (current) setImage(found);
				else found?.close();
			},
			(error: unknown) => {
				if (current && error instanceof InputError) missing = error.message;
			}
		);
		return () => {
			current = false;
		};
	});

	async function pick(file: File | undefined) {
		if (!file) return;
		const before = choice;
		const chosen = { path: file.name, file };
		dismiss();
		try {
			(await client.picture(chosen))?.close();
			// Something else can have been chosen or opened since.
			if (!gone && choice === before) set(chosen);
		} catch (error) {
			if (error instanceof Cancelled) return;
			dismiss = toast(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function set(next: PictureChoice) {
		dismiss();
		choice = next;
		onchange();
		// The button that was pressed can be gone.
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

<div class="field" role="group" aria-label={label}>
	<span>{label}</span>
	<button
		type="button"
		class={['media-box', !image && 'is-empty', dragging && 'is-over']}
		data-dropzone
		aria-label="Choose or drop {label.toLowerCase()}"
		onclick={() => picker?.click()}
		ondragenter={dragEnter}
		ondragover={(event) => event.preventDefault()}
		ondragleave={dragLeave}
		ondrop={handleDrop}
	>
		{#if image}
			<canvas
				class="pointer-events-none max-h-full max-w-full rounded-[calc(var(--radius-control)-2px)]"
				aria-hidden="true"
				width={image.width}
				height={image.height}
				{@attach (canvas) => {
					if (image) canvas.getContext('2d')?.drawImage(image, 0, 0);
				}}
			></canvas>
		{:else}
			<span class="pointer-events-none px-3 text-center font-semibold text-soft">{text}</span>
		{/if}
		<div class="media-box-overlay" aria-hidden={!dragging}>Drop PNG or JPEG</div>
	</button>
	<div class="media-footer">
		<span class="media-caption">{image ? text : ''}</span>
		<div class="media-icon-actions">
			<button
				bind:this={chooser}
				type="button"
				class="btn-icon-subtle"
				aria-label="Choose {label.toLowerCase()}"
				title="Choose file"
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
					aria-label="Undo {label.toLowerCase()}"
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
					aria-label="Remove {label.toLowerCase()}"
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
		accept="image/png,image/jpeg"
		tabindex="-1"
		aria-label="{label} file"
		oninput={(event) => event.stopPropagation()}
		onchange={(event) => {
			const [file] = event.currentTarget.files ?? [];
			event.currentTarget.value = '';
			void pick(file);
		}}
	/>
</div>
