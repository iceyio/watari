<script lang="ts">
	import type { Game } from '@watari/convert';
	import { onMount, type Snippet } from 'svelte';
	import Check from './Check.svelte';
	import { bytes } from './text.ts';

	interface Props {
		target: Game;
		heading: string;
		file: { fileName: string; file: Blob };
		url: string;
		/** What could not be converted. */
		children?: Snippet;
		element?: HTMLElement | undefined;
	}

	let { target, heading, file, url, children, element = $bindable() }: Props = $props();

	let link: HTMLAnchorElement;
	// The link stays for a browser that does not start the download by itself.
	onMount(() => link.click());
</script>

<!-- It takes the place of the button to convert until something is changed. -->
<section
	class="scroll-mt-4 rounded-panel border-2 border-(--own) bg-[color-mix(in_oklab,var(--own)_12%,var(--color-panel))] outline-none"
	style:--own="var(--color-{target})"
	bind:this={element}
	tabindex="-1"
	aria-labelledby="outcome"
>
	<div class="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
		<Check />
		<div class="min-w-0 flex-[1_1_14rem]">
			<h2 id="outcome">{heading}</h2>
			<p>{file.fileName} ({bytes(file.file.size)})</p>
		</div>
		<a
			bind:this={link}
			class="btn inline-flex items-center bg-(--own) font-extrabold text-page no-underline hover:bg-[color-mix(in_oklab,var(--own)_80%,white)] hover:text-page"
			href={url}
			download={file.fileName}
		>
			Download again
		</a>
	</div>
	{#if children}<div class="border-t border-line p-5">{@render children()}</div>{/if}
</section>
