<script lang="ts">
	import { Cancelled, InputError, type Client, type InputFile } from '@watari/convert';
	import { onDestroy } from 'svelte';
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
	let dragDepth = 0;
	let dragging = $state(false);
	let dismiss = () => {};
	let gone = false;

	const isAudio = $derived(kind === 'audio');
	const accept = $derived(
		isAudio ? '.mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav' : 'image/png,image/jpeg'
	);
	const dropHint = $derived(isAudio ? 'Drop MP3, OGG or WAV' : 'Drop PNG or JPEG');

	onDestroy(() => {
		gone = true;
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
			dismiss = toast(error instanceof InputError ? error.message : `${file.name} cannot be read.`);
		}
	}

	function clear() {
		dismiss();
		value = null;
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

<div
	class={['compact-drop', dragging && 'is-over']}
	data-dropzone
	role="group"
	aria-label="{label} override"
	ondragenter={dragEnter}
	ondragover={(event) => event.preventDefault()}
	ondragleave={dragLeave}
	ondrop={handleDrop}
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
		{dragging ? dropHint : value ? value.path : `Song default (${fallback})`}
	</span>
	<div class="compact-drop-actions">
		<span class="compact-drop-icon pointer-events-none" aria-hidden="true">
			<svg
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2.1"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<path
					d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
				/>
			</svg>
		</span>
		{#if value}
			<button
				type="button"
				class="btn-icon-subtle relative z-1"
				aria-label="Use song default {label.toLowerCase()}"
				title="Use song default"
				onclick={clear}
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
