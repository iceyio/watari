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
</script>

<div class="field" role="group" aria-label={label}>
	{label}
	<div class="grid h-32 place-items-center overflow-hidden rounded-control bg-page">
		{#if image}
			<canvas
				class="max-h-32 max-w-full"
				aria-hidden="true"
				width={image.width}
				height={image.height}
				{@attach (canvas) => {
					if (image) canvas.getContext('2d')?.drawImage(image, 0, 0);
				}}
			></canvas>
		{:else}
			<p class="px-3 text-center font-medium text-soft">{text}</p>
		{/if}
	</div>
	{#if image}<p class="truncate font-medium text-soft">{text}</p>{/if}
	<div class="flex flex-wrap gap-2">
		<button bind:this={chooser} type="button" class="btn" onclick={() => picker?.click()}>
			{name ? 'Replace' : 'Choose'}<span class="sr-only"> {label.toLowerCase()}</span>
		</button>
		{#if name}
			<button type="button" class="btn" onclick={() => set(null)}>
				Remove<span class="sr-only"> {label.toLowerCase()}</span>
			</button>
		{/if}
		{#if choice !== 'keep' && own}
			<button type="button" class="btn" onclick={() => set('keep')}>
				Undo<span class="sr-only"> {label.toLowerCase()}</span>
			</button>
		{/if}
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
			pick(file);
		}}
	/>
</div>
