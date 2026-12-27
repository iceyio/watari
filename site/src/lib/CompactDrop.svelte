<script lang="ts">
	import { Cancelled, InputError, type Client, type InputFile } from '@watari/convert';
	import { onDestroy } from 'svelte';
	import MediaIcon from './MediaIcon.svelte';
	import { DropZone } from './dropzone.svelte.ts';
	import { toast } from './toasts.svelte.ts';

	interface Props {
		kind: 'audio' | 'background' | 'banner';
		label: string;
		fallback: string;
		value: InputFile | null;
		client: Client;
		onchange: () => void;
	}

	let { kind, label, fallback, value = $bindable(), client, onchange }: Props = $props();

	let picker = $state<HTMLInputElement>();
	let chooser = $state<HTMLButtonElement>();
	let dismiss = () => {};
	let gone = false;

	function warn(text: string) {
		dismiss();
		if (!gone) dismiss = toast(text);
	}

	const isAudio = $derived(kind === 'audio');
	const accept = $derived(
		isAudio ? '.mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav' : 'image/png,image/jpeg'
	);
	const dropHint = $derived(isAudio ? 'Drop MP3, OGG or WAV' : 'Drop PNG or JPEG');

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
			if (isAudio) await client.audio(chosen);
			else (await client.picture(chosen))?.close();
			if (!gone && value === before) {
				dismiss();
				value = chosen;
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
	aria-label="{label} override"
	{...zone.handlers}
>
	<button
		bind:this={chooser}
		type="button"
		class="absolute inset-0 cursor-pointer rounded-control"
		aria-label="Choose {label.toLowerCase()} override"
		onclick={() => picker?.click()}
	></button>
	<span class="compact-drop-label pointer-events-none">{label}</span>
	<span class="compact-drop-name pointer-events-none">
		{zone.over ? dropHint : value ? value.path : `Song default (${fallback})`}
	</span>
	<div class="compact-drop-actions">
		<span class="compact-drop-icon pointer-events-none" aria-hidden="true">
			<MediaIcon name="folder" />
		</span>
		{#if value}
			<button
				type="button"
				class="btn-icon-subtle relative z-1"
				aria-label="Use song default {label.toLowerCase()}"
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
		{accept}
		tabindex="-1"
		aria-label="{label} override file"
		oninput={(event) => event.stopPropagation()}
		onchange={(event) => {
			const [file] = event.currentTarget.files ?? [];
			event.currentTarget.value = '';
			void pick(file);
		}}
	/>
</div>
