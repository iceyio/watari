<script lang="ts">
	import {
		Cancelled,
		InputError,
		type Chart,
		type Client,
		type PictureChoice,
		type PictureChoices
	} from '@watari/convert';
	import { onDestroy, type Snippet } from 'svelte';
	import MediaIcon from './MediaIcon.svelte';
	import { DropZone } from './dropzone.svelte.ts';
	import { plainFile } from './edits.svelte.ts';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		label: string;
		kind: keyof PictureChoices;
		/** One difficulty, or all that are converted if the game takes the first picture of them. */
		charts: Chart[];
		client: Client;
		choice: PictureChoice;
		/** What a difficulty without a picture gets: the choice for the background, for banners. */
		instead?: PictureChoice;
		onchange: () => void;
		/** Shown once something is chosen. */
		children?: Snippet | undefined;
	}

	let {
		label,
		kind,
		charts,
		client,
		choice = $bindable(),
		instead = null,
		onchange,
		children
	}: Props = $props();

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let image = $state.raw<ImageBitmap | null>(null);
	let shownImage: ImageBitmap | null = null;
	let missing = $state('');
	/** Takes away what was wrong with the last file. */
	let dismiss = () => {};
	let gone = false;
	let ready: { file: Blob; image: ImageBitmap | null } | null = null;

	function clearReady() {
		ready?.image?.close();
		ready = null;
	}

	function warn(text: string) {
		dismiss();
		if (!gone) dismiss = toast(text);
	}

	function setImage(next: ImageBitmap | null) {
		if (shownImage !== next) shownImage?.close();
		shownImage = next;
		image = next;
	}

	onDestroy(() => {
		gone = true;
		dismiss();
		clearReady();
		shownImage?.close();
		shownImage = null;
	});

	function nameIn(chart: Chart): string | null {
		if (chart[kind] || instead === null) return chart[kind];
		return instead === 'keep' ? chart.background : instead.path;
	}
	const own = $derived(charts.find((chart) => chart[kind]) ?? charts.find(nameIn));
	const name = $derived(
		choice === null ? '' : choice === 'keep' ? ((own && nameIn(own)) ?? '') : choice.path
	);
	/** What to show. A number stays the same when another difficulty is renamed or left out. */
	const shown = $derived.by(() => {
		if (choice !== 'keep') return choice;
		if (!own) return undefined;
		return own[kind] || !instead || instead === 'keep' ? own.id : instead;
	});
	const shownKind = $derived(own?.[kind] ? kind : 'background');
	const text = $derived(missing || name || 'None');

	$effect(() => {
		// That of a difficulty is a proxy, which cannot be sent to the worker.
		const source =
			typeof shown === 'number' ? { chart: shown, kind: shownKind } : shown && plainFile(shown);
		missing = '';
		if (ready && source && 'file' in source && source.file === ready.file) {
			const found = ready.image;
			ready = null;
			setImage(found);
			return;
		}
		clearReady();
		setImage(null);
		if (!source) return;
		let current = true;
		client.picture(source).then(
			(found) => {
				if (current) setImage(found);
				else found?.close();
			},
			(error: unknown) => {
				if (current && error instanceof InputError && !(error instanceof Cancelled))
					// The box of the background says what is wrong with it.
					missing = 'file' in source || source.kind === kind ? error.message : 'None';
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
			const found = await client.picture(chosen);
			// Something else can have been chosen or opened since.
			if (!gone && choice === before) {
				clearReady();
				ready = { file, image: found };
				set(chosen);
			} else {
				found?.close();
			}
		} catch (error) {
			if (error instanceof Cancelled) return;
			warn(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function set(next: PictureChoice) {
		dismiss();
		choice = next;
		onchange();
		// The button that was pressed can be gone.
		chooser?.focus();
	}

	const zone = new DropZone(([file]) => void pick(file));
</script>

<div class="field" role="group" aria-label={label}>
	<span>{label}</span>
	<button
		type="button"
		class={['media-box', !image && 'is-empty', zone.over && 'is-over']}
		data-dropzone
		aria-label="Choose or drop {label.toLowerCase()}"
		onclick={() => picker?.click()}
		{...zone.handlers}
	>
		{#if image}
			<canvas
				class="pointer-events-none max-h-full max-w-full rounded-[calc(var(--radius-control)-2px)]"
				aria-hidden="true"
				width={image.width}
				height={image.height}
				{@attach (canvas) => {
					const context = canvas.getContext('2d');
					if (context && image) {
						context.clearRect(0, 0, canvas.width, canvas.height);
						context.drawImage(image, 0, 0);
					}
				}}
			></canvas>
		{:else}
			<span class="pointer-events-none px-3 text-center font-semibold text-soft">{text}</span>
		{/if}
		<div class="media-box-overlay" aria-hidden={!zone.over}>Drop PNG or JPEG</div>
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
				<MediaIcon name="folder" />
			</button>
			{#if choice !== 'keep' && own}
				<button
					type="button"
					class="btn-icon-subtle"
					aria-label="Undo {label.toLowerCase()}"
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
					aria-label="Remove {label.toLowerCase()}"
					title="Remove"
					onclick={() => set(null)}
				>
					<MediaIcon name="remove" />
				</button>
			{/if}
		</div>
		{#if choice !== 'keep'}{@render children?.()}{/if}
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
