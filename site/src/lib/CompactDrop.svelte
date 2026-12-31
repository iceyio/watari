<script lang="ts">
	import { audioLength, Cancelled, InputError, type Client } from '@watari/convert';
	import { onDestroy, type Snippet } from 'svelte';
	import MediaIcon from './MediaIcon.svelte';
	import { DropZone } from './dropzone.svelte.ts';
	import type { OwnAudio } from './edits.svelte.ts';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		/** The name of what the song has. */
		fallback: string;
		value: OwnAudio | null;
		client: Client;
		onchange: () => void;
		/** Before the buttons. */
		children?: Snippet | undefined;
	}

	let { fallback, value = $bindable(), client, onchange, children }: Props = $props();

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let dismiss = () => {};
	let gone = false;

	function warn(text: string) {
		dismiss();
		if (!gone) dismiss = toast(text);
	}

	onDestroy(() => {
		gone = true;
		dismiss();
	});

	async function pick(file: File | undefined) {
		if (!file) return;
		const before = value;
		const chosen = { path: file.name, file };
		dismiss();
		try {
			const blob = await client.audio(chosen);
			const length = blob ? await audioLength(blob) : NaN;
			if (!gone && value === before) {
				dismiss();
				value = { ...chosen, length };
				onchange();
			}
		} catch (error) {
			if (error instanceof Cancelled) return;
			warn(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function clear() {
		dismiss();
		value = null;
		onchange();
		chooser?.focus();
	}

	const zone = new DropZone(([file]) => void pick(file));
</script>

<div
	class={['compact-drop', zone.over && 'is-over']}
	data-dropzone
	role="group"
	aria-label="Audio override"
	{...zone.handlers}
>
	<button
		bind:this={chooser}
		type="button"
		class="absolute inset-0 cursor-pointer rounded-control"
		aria-label="Choose audio override"
		onclick={() => picker?.click()}
	></button>
	<span class="compact-drop-label pointer-events-none">Audio</span>
	<span class="compact-drop-name pointer-events-none">
		{zone.over ? 'Drop MP3, OGG or WAV' : value ? value.path : `Song default (${fallback})`}
	</span>
	<div class="compact-drop-actions">
		<div class="relative z-1 empty:hidden">{@render children?.()}</div>
		<span class="compact-drop-icon pointer-events-none" aria-hidden="true">
			<MediaIcon name="folder" />
		</span>
		{#if value}
			<button
				type="button"
				class="btn-icon-subtle relative z-1"
				aria-label="Use song default audio"
				title="Use song default"
				onclick={clear}
			>
				<MediaIcon name="undo" />
			</button>
		{/if}
	</div>
	<input
		bind:this={picker}
		class="sr-only"
		type="file"
		accept=".mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav"
		tabindex="-1"
		aria-label="Audio override file"
		oninput={(event) => event.stopPropagation()}
		onchange={(event) => {
			const [file] = event.currentTarget.files ?? [];
			event.currentTarget.value = '';
			void pick(file);
		}}
	/>
</div>
